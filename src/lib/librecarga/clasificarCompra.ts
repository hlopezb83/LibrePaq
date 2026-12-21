import { leerEncabezadoCfdi } from '../../shared/cfdi-xml-encabezado';
import { getAttr } from '../../shared/cfdi-xml-nodes';
import { resolvePostingOverrides } from '../../shared/engine/auto-poliza-overrides';
import type { CfdiDocument } from '../../shared/types';
import {
  currentClassificationRules, eligibleTargets, matchesConcept, suggestClassification,
  type ClassificationLine,
} from './clasificacion';
import { amountCents, fail } from './cuentas';
import { splitMovement } from './reparto';
import type { Movement, PlanContext, Proposal } from './types';

// No usar la vista previa de la bóveda: puede resumir todo el documento en el primer concepto.
function linesFromXml(doc: CfdiDocument): ClassificationLine[] {
  const { uuid, conceptos } = leerEncabezadoCfdi(doc.xmlRaw, { requireStamp: true });
  if (uuid !== doc.uuid.toUpperCase()) fail('El XML no identifica el comprobante que se va a clasificar.');
  const lines: ClassificationLine[] = [];
  let gross = 0, discount = 0;
  for (const line of conceptos) {
    const description = getAttr(line, 'Descripcion').trim(), satCode = getAttr(line, 'ClaveProdServ');
    const amount = Number(getAttr(line, 'Importe') || NaN), rebate = Number(getAttr(line, 'Descuento') || 0);
    if (!description || !satCode || !Number.isFinite(amount) || !Number.isFinite(rebate) ||
      amount < rebate || rebate < 0) fail('Faltan datos o hay importes inconsistentes en el desglose del XML.');
    gross += amount;
    discount += rebate;
    if (amount > rebate) lines.push({ description, satCode, amount, discount: rebate });
  }
  if (!lines.length || amountCents(gross) !== amountCents(doc.subtotal) ||
    amountCents(discount) !== amountCents(doc.descuento)) {
    fail('Los conceptos y descuentos del XML no concuerdan con la base del comprobante.');
  }
  return lines;
}

function identity(line: ClassificationLine) {
  return JSON.stringify([line.satCode, line.description.trim().toUpperCase()]);
}

function checkCredit(ctx: PlanContext, row: Movement, lines: ClassificationLine[]) {
  const original = ctx.documents[0], credit = ctx.cfdi;
  if (!credit || !original?.polizaId || !original.xmlRaw || ctx.documents.length !== 1 ||
    original.emisorRfc.toUpperCase() !== credit.emisorRfc.toUpperCase() ||
    original.moneda !== credit.moneda) {
    fail('Coteja la nota con la factura y la póliza originales antes de clasificarla.');
  }
  const source = new Set(linesFromXml(original).map(identity));
  const accounts = new Set(ctx.originalCosts?.filter((cost) =>
    cost.segmentId === (row.businessSegmentId ?? null) && cost.shipmentId === row.shipmentId
  ).map((cost) => cost.accountId));
  if (source.size !== 1 || lines.some((line) => !source.has(identity(line))) ||
    accounts.size !== 1 || !accounts.has(row.accountId)) {
    fail('La nota requiere acreditar el concepto, la cuenta y el embarque de la factura original.');
  }
}

/** Aplica reglas sólo a la base económica; la cartera, el banco y los impuestos siguen en el motor nativo. */
export function purchaseClassifier(p: Proposal, ctx: PlanContext): (row: Movement) => Movement[] {
  const unchanged = (row: Movement) => [row];
  const rules = ctx.classificationRules;
  // El PDF extranjero no trae conceptos estructurados. Conservar las equivalencias verificadas en origen.
  if (!rules?.length || p.data.foreign || !['purchase', 'purchase_credit'].includes(p.kind)) return unchanged;
  const explicit = p.data.category && ctx.mappings.some(m =>
    m.company_id === ctx.companyId && m.key === 'category:' + p.kind + ':' + p.data.category);
  if (explicit) return unchanged;
  const doc = ctx.cfdi;
  const common = {
    companyId: ctx.companyId, date: p.data.date, kind: p.kind, rfc: p.data.rfc,
  };
  let lines: ClassificationLine[] | undefined;
  return (row) => {
    const input = { ...common, segmentId: row.businessSegmentId, accountId: row.accountId };
    const active = currentClassificationRules(input, rules);
    if (!active.length) return [row];
    if (!doc?.xmlRaw) fail('Recupera el XML original para verificar el desglose de la compra.');
    lines ??= linesFromXml(doc);
    const matching = active.filter(r => lines!.some(line => matchesConcept(r, line.description, line.satCode)));
    if (!matching.length) return [row];
    const mixed = new Set(lines.map(identity)).size > 1;
    if (matching.some(r => r.sourceEvent) && (mixed || doc.statusSat !== 'VIGENTE' ||
      p.data.allocations?.some(a => a.thirdParty))) {
      fail('La regla recordada requiere una compra propia vigente con un solo concepto fiscal.');
    }
    if (mixed && (p.data.allocations?.length ?? 0) > 1) {
      fail('Identifica el importe de cada concepto por embarque antes de aplicar reglas a esta compra mixta.');
    }
    const native = doc && resolvePostingOverrides(doc, ctx.overrides).effectiveOverrides?.operationAccountCode;
    const targets = eligibleTargets(ctx.companyId, ctx.accounts);
    const parts = mixed ? splitMovement(row, lines.map((line) =>
      Math.round(line.amount * 1e6) - Math.round((line.discount ?? 0) * 1e6))) : [row];
    return parts.map((part, i) => {
      const line = lines![i]!;
      if (!part.cargo && !part.abono) fail('Una partida quedaría sin importe en pesos. Revisa el desglose.');
      const match = suggestClassification({ ...input, concept: line.description, satCode: line.satCode }, active);
      if (!match.ruleId || !match.ruleVersion || !match.accountId) {
        fail('Revisa las reglas de la compra. ' + match.reason);
      }
      const target = targets.find(a => a.id === match.accountId) ??
        fail('La cuenta de la regla no es un costo o gasto afectable en pesos de esta empresa.');
      if (native && native !== target.id && native !== target.code) {
        fail('La regla de LibreCarga difiere de la cuenta elegida en LibrePaq. Revisa las equivalencias.');
      }
      const result = {
        ...part, accountId: target.id, accountCode: target.code, accountName: target.name,
        concepto: mixed ? line.description : part.concepto,
        reclassRule: { id: match.ruleId, version: match.ruleVersion, targetId: target.id },
      };
      if (p.kind === 'purchase_credit') checkCredit(ctx, result, lines!);
      return result;
    });
  };
}
