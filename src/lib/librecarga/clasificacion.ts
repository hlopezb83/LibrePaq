import type { Account } from '../../shared/types';
/** Sugerencias para la revisión. Sólo una equivalencia del contador puede elegir una cuenta. */
export type ClassificationRule = {
  sourceEvent?: string; satCode?: string;
  id: string;
  companyId: string;
  version: number;
  kind: 'purchase' | 'purchase_credit';
  concept: string | null;
  rfc: string | null;
  category: string;
  segmentId: string | null;
  targetId: string;
  validFrom: string;
  validTo: string | null;
  active: boolean;
};
export type ClassificationLine = {
  description: string;
  satCode?: string | null;
  amount: number;
  discount?: number;
};
export type ClassificationInput = {
  companyId: string;
  kind: string;
  date: string;
  rfc?: string | null;
  concept?: string | null;
  satCode?: string | null;
  segmentId?: string | null;
  accountId?: string | null;
  accountCode?: string | null;
  issue?: string | null;
  mixed?: boolean;
  lines?: readonly ClassificationLine[];
};
export type ClassificationSuggestion = {
  status: 'suggested' | 'keep' | 'review';
  category: string | null;
  reason: string;
  accountId: string | null;
  ruleId: string | null;
  ruleVersion: number | null;
};
export const classificationLabels: Record<string, string> = {
  flete_maritimo: 'Flete marítimo',
  flete_aereo: 'Flete aéreo',
  flete_terrestre: 'Flete terrestre',
  flete: 'Flete sin modalidad acreditada',
  maniobras: 'Maniobras y manejo de carga',
  almacenaje: 'Almacenaje',
  demoras: 'Demoras',
  liberacion: 'Liberación o revalidación',
  limpieza: 'Limpieza de equipo o contenedor',
  seguridad: 'Seguridad',
  documentacion: 'Documentación de embarque',
  seguro: 'Seguros',
  comision: 'Comisiones',
  publicidad: 'Publicidad',
  software: 'Programas y licencias',
  arrendamiento: 'Arrendamiento de inmuebles',
  gastos_terceros: 'Gastos por cuenta de terceros',
  honorarios: 'Honorarios profesionales',
  gasto_propio: 'Gasto propio',
  agente_extranjero: 'Servicios de agente extranjero',
};
export function eligibleTargets(company: string, accounts: Account[]) {
  return accounts.filter(a => a.companyId === company && a.isAffectable && a.currency === 'MXN'
    && (a.type === 'COSTOS' || a.type === 'GASTOS') && /^[56]/.test(a.code) && a.code !== '601-01-003');
}
const review = (reason: string, category: string | null = null): ClassificationSuggestion => ({
  status: 'review', category, reason, accountId: null, ruleId: null, ruleVersion: null,
});
const upper = (s?: string | null) => s?.trim().toUpperCase() ?? '';

// La RPC devuelve la última versión, incluso al desactivar. Nunca resucitar una versión anterior.
export function currentClassificationRules(input: ClassificationInput, rules: readonly ClassificationRule[]) {
  const latest = new Map<string, ClassificationRule>();
  for (const rule of rules) {
    if (rule.companyId !== input.companyId || (latest.get(rule.id)?.version ?? 0) >= rule.version) continue;
    latest.set(rule.id, rule);
  }
  return [...latest.values()].filter((r) => r.active && r.kind === input.kind &&
    r.validFrom <= input.date && (!r.validTo || input.date <= r.validTo) &&
    (!r.rfc || upper(r.rfc) === upper(input.rfc)) &&
    (!r.segmentId || r.segmentId === input.segmentId) &&
    (!!upper(r.concept) || !!upper(r.rfc) || !!r.segmentId));
}

// Mismo criterio de coincidencia literal que lc_reclass. La heurística sólo explica y alerta.
export function matchesConcept(rule: ClassificationRule, concept?: string | null, satCode?: string | null) {
  if (rule.sourceEvent || rule.satCode) {
    return !!(rule.sourceEvent && rule.rfc && rule.concept && rule.satCode) && rule.kind === 'purchase' &&
      upper(concept) === upper(rule.concept) && rule.satCode === satCode;
  }
  return !rule.concept || upper(concept).includes(upper(rule.concept));
}
function classifyOne(input: ClassificationInput, rules: readonly ClassificationRule[]): ClassificationSuggestion {
  const text = upper(input.concept);
  if (upper(input.satCode) === '84121603' &&
    /COMPRA|VENTA/.test(text) && text.includes('USD') && text.includes('MXN')) {
    return review('Coteja la compra o venta de divisas con los movimientos bancarios.');
  }
  const categories = evidence(input.concept, input.satCode);
  if (categories.includes('gastos_terceros')) {
    return review('Verifica la cuenta de balance y el soporte de terceros.', 'gastos_terceros');
  }
  if (categories.length > 1) return review('Hay conceptos distintos en la misma partida. Revisa el desglose.');
  const category = categories[0] ?? null;
  if (/\b(?:HONORARIOS?|SERVICIOS PROFESIONALES)\b/.test(text) && /^(7814|8114)/.test(upper(input.satCode))) {
    return review('El texto de honorarios y la clave del comprobante requieren cotejo.');
  }
  const matches = rules.filter((rule) => matchesConcept(rule, input.concept, input.satCode));
  if (matches.length > 1) return review('Coinciden varias reglas. Delimita sus condiciones.', category);
  const rule = matches[0];
  if (rule) {
    if (!rule.concept && category !== rule.category) return review('El proveedor o segmento no basta para confirmar este concepto.');
    if (rule.category === 'gastos_terceros' || !rule.targetId ||
      (category && category !== rule.category && !(category === 'flete' && rule.category.startsWith('flete_')))) {
      return review('La regla y el concepto requieren cotejo antes de elegir la cuenta.', category);
    }
    return {
      status: rule.targetId === input.accountId ? 'keep' : 'suggested',
      category: rule.category,
      reason: 'Coincide la regla vigente del contador, versión ' + rule.version + '.',
      accountId: rule.targetId, ruleId: rule.id, ruleVersion: rule.version,
    };
  }
  if (!category) return review('Falta evidencia para identificar el concepto. Revisa el comprobante.');
  const keep = category === 'honorarios' && input.accountCode === '601-01-003';
  return {
    ...review('', category),
    status: keep ? 'keep' : 'suggested',
    reason: keep ? 'El concepto describe honorarios acordes con la cuenta actual.' :
      'El concepto sugiere ' + classificationLabels[category] + '. Confirma la cuenta con el soporte.',
  };
}

export function suggestClassification(
  input: ClassificationInput, rules: readonly ClassificationRule[] = [],
): ClassificationSuggestion {
  if (input.issue) return review(input.issue);
  if (!input.companyId || !['purchase', 'purchase_credit'].includes(input.kind) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !Number.isFinite(Date.parse(input.date)) ||
    new Date(input.date).toISOString().slice(0, 10) !== input.date) {
    return review('Revisa la empresa, el tipo de compra y la fecha fiscal.');
  }
  const active = currentClassificationRules(input, rules);
  if (input.mixed) return review('El comprobante combina conceptos. Revisa cada partida por separado.');
  if (!input.lines) return classifyOne(input, active);
  const results: ClassificationSuggestion[] = [];
  for (const line of input.lines) {
    const net = line.amount - (line.discount ?? 0);
    if (!Number.isFinite(net) || net < 0 || (line.discount ?? 0) < 0) return review('Revisa importes y descuentos.');
    if (net > 0) results.push(classifyOne({ ...input, concept: line.description, satCode: line.satCode }, active));
  }
  const first = results[0];
  if (!first) return review('Faltan partidas con importe neto positivo.');
  if (results.some((r) => r.category !== first.category || r.ruleId !== first.ruleId || r.status !== first.status)) {
    return review('El comprobante combina conceptos. Revisa cada partida por separado.');
  }
  return first;
}

function evidence(concept?: string | null, satCode?: string | null): string[] {
  const text = upper(concept).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  const categories: string[] = [];
  if (/\b(?:FLETES?|FREIGHT|TRANSPORTE DE (?:CARGA|MERCANCIAS?))\b/.test(text)) {
    if (/\b(?:MARITIM[OA]S?|OCEAN|SEA)\b/.test(text)) categories.push('flete_maritimo');
    if (/\b(?:AERE[OA]S?|AIR)\b/.test(text)) categories.push('flete_aereo');
    if (/\b(?:TERRESTRES?|TRUCKING|INLAND)\b/.test(text)) categories.push('flete_terrestre');
    if (!categories.length) categories.push('flete');
  }
  if (/\b(?:MANIOBRAS?|HANDLING|MANEJO DE (?:CARGA|CONTENEDORES?))\b/.test(text)) categories.push('maniobras');
  if (/\b(?:ALMACENAJES?|ALMACENAMIENTO|STORAGE)\b/.test(text)) categories.push('almacenaje');
  if (/\b(?:DEMORAS?|DEMURRAGE|DETENTION)\b/.test(text)) categories.push('demoras');
  const logistics = /^(?:81141600|78141700|78141500)$/.test(upper(satCode));
  if (/\b(?:CONTAINER RELEASE|BL RELEASE|LIBERACION DE CONTENEDOR(?:ES)?|REVALIDACION)\b/.test(text) ||
    logistics && /\bRELEASE FEE\b/.test(text)) categories.push('liberacion');
  if (/\b(?:CONTAINER CLEANING|EQUIPMENT CLEANING|LIMPIEZA DE CONTENEDOR(?:ES)?)\b/.test(text) ||
    logistics && /\bCLEANING FEE\b/.test(text)) categories.push('limpieza');
  if (/\b(?:SECURITY|SEGURIDAD)\b/.test(text)) categories.push('seguridad');
  if (/\bBILL OF LADING\b/.test(text) && !categories.length) categories.push('documentacion');
  if (/\b(?:SEGUROS?|INSURANCE)\b/.test(text)) categories.push('seguro');
  if (/\b(?:COMISION(?:ES)?|COMMISSION)\b/.test(text)) categories.push('comision');
  if (/\b(?:POR CUENTA Y ORDEN DE|POR CUENTA (?:DE |DEL |DE SU )?(?:TERCEROS?|CLIENTE)|COMITENTE|IGI|DTA|IVA DE IMPORTACION)\b/.test(text)) {
    categories.push('gastos_terceros');
  }
  if (/\b(?:HONORARIOS (?:CONTABLES|LEGALES|PROFESIONALES|DE AUDITORIA)|SERVICIOS (?:CONTABLES|JURIDICOS))\b/.test(text)) {
    categories.push('honorarios');
  }
  if (/\bPUBLICIDAD\b/.test(text)) categories.push('publicidad');
  if (/\b(?:LICENCIAS? DE SOFTWARE|CONTPAQI)\b/.test(text)) categories.push('software');
  if (/\b(?:RENTA|ARRENDAMIENTO) DE (?:OFICINAS?|INMUEBLES?)\b/.test(text)) categories.push('arrendamiento');
  if (/\b(?:PAPELERIA|GASTOS? DE OFICINA)\b/.test(text)) categories.push('gasto_propio');
  if (/\b(?:AGENTE EXTRANJERO|FOREIGN AGENT)\b/.test(text)) categories.push('agente_extranjero');
  return categories;
}
