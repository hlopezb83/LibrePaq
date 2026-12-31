import { truncXml } from './anexo24-solicitud';
import type { AccountWithBalance, CfdiDocument, Poliza, ThirdPartyRecord } from './types';
import type { Anexo24CfdiMetadata } from './sat-anexo24-payments';

export function anexoSources(type: string, period: number) {
  const accounts = type === 'auxiliar_cuentas' || type === 'xc';
  const needsCfdiLookup = type === 'polizas' || type === 'auxiliar_folios' || type === 'xf';
  return { needsCfdiLookup, needsPolizas: needsCfdiLookup || accounts, useDecember: accounts && period === 13 };
}

// Al unir diciembre y cierre, el último registro de cada ID conserva su primera posición.
export function uniqueAnexoPolizas(rows: Poliza[]) {
  return Array.from(new Map(rows.map(p => [p.id, p])).values());
}

export function decemberOpening(closing: AccountWithBalance[], december: AccountWithBalance[]) {
  const byId = new Map(december.map(a => [a.id, a]));
  return closing.map(account => {
    const prior = byId.get(account.id);
    return prior ? { ...account, initialBalanceComputed: prior.initialBalanceComputed } : account;
  });
}

export function anexoCfdiLookup(cfdis: readonly CfdiDocument[], details: 'full' | 'basic' = 'full') {
  const lookup = new Map<string, Anexo24CfdiMetadata>();
  for (const cf of cfdis) {
    if (!cf.uuid) continue;
    lookup.set(cf.uuid.toUpperCase(), {
      total: cf.total,
      rfcContraparte: cf.direction === 'EMITIDO' ? cf.receptorRfc : cf.emisorRfc,
      moneda: cf.moneda,
      tipoCambio: cf.tipoCambio,
      ...(details === 'full' ? { formaPago: cf.formaPago, emisorNombre: cf.emisorNombre } : {})
    });
  }
  return lookup;
}

const VALID_MET_PAGOS = new Set<string>([
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10',
  '11', '12', '13', '14', '15', '16', '17', '98', '99'
]);

/** Mapeo estricto al catálogo `c_MetPagos` del Anexo 24 (01..17, 98, 99); cualquier otro valor (p. ej. 28 de c_FormaPago) -> 99. */
export function normalizeMetPago(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim();
  return VALID_MET_PAGOS.has(clean) ? clean : '99';
}

/** Formatea importes a 2 decimales evitando `-0.00` y valores no finitos. */
export function fmtAnexoAmount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0.00';
  const s = n.toFixed(2);
  return s === '-0.00' ? '0.00' : s;
}

export function isForeignCurrency(moneda: string | null | undefined): boolean {
  const m = (moneda ?? '').trim().toUpperCase();
  return m !== '' && m !== 'MXN' && m !== 'XXX';
}

/**
 * `MontoTotal` en MXN: el total del CFDI (en su moneda original) se multiplica por el TipoCambio.
 * El importe de respaldo contable (cargo/abono) ya está en MXN y no se convierte.
 */
export function resolveMontoTotalMxn(params: {
  cfdiTotal?: number | null;
  movCfdiTotal?: number | null;
  fallback: number;
  moneda?: string | null;
  tipoCambio?: number | null;
}): string {
  const source =
    params.cfdiTotal && params.cfdiTotal > 0
      ? params.cfdiTotal
      : params.movCfdiTotal && params.movCfdiTotal > 0
        ? params.movCfdiTotal
        : null;
  if (source === null) return fmtAnexoAmount(params.fallback);
  const tc = params.tipoCambio && params.tipoCambio > 0 ? params.tipoCambio : 1;
  return fmtAnexoAmount(isForeignCurrency(params.moneda) ? source * tc : source);
}

/** Des-escapa entidades XML básicas para validar atributos como RFC con `&amp;`. */
export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/** Valida que una cadena sea un número de cuenta o CLABE bancaria (6..20 dígitos), excluyendo cuentas contables XXX-XX-XXX. */
export function resolveValidBankAccountNumber(raw: string | null | undefined): string {
  const clean = (raw ?? '').replace(/\s+/g, '').trim();
  if (!clean || /^\d{3}-\d{2}-\d{3}$/.test(clean)) return '';
  return /^\d{6,20}$/.test(clean) ? clean : '';
}

const MEX_RFC_REGEX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

/** Detecta si un RFC tiene formato fiscal mexicano (excluyendo genéricos XAXX/XEXX). */
export function isDomesticMexicanRfc(rfc: string | null | undefined): boolean {
  const clean = (rfc ?? '').trim().toUpperCase();
  if (!clean || clean === 'XAXX010101000' || clean === 'XEXX010101000') return false;
  return MEX_RFC_REGEX.test(clean);
}

/** Detecta comprobantes nacionales sin CFDI (`GASTO_SIN_CFDI`) para evitar emitir `<PLZ:CompExt>` / `<RepAux:ComprExt>`. */
export function isGastoSinCfdiComprobante(rawUuid: string, rawRfc: string): boolean {
  const upperUuid = rawUuid.trim().toUpperCase();
  const upperRfc = rawRfc.trim().toUpperCase();
  if (upperUuid.startsWith('NOCFDI-')) return true;
  return upperRfc === 'XAXX010101000' && !upperUuid.startsWith('EXT-');
}

const normVendorName = (s: string) =>
  s.trim().toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

/** Resuelve el `TaxID` real para `CompExt` / `ComprExt`, priorizando `thirdParty.idFiscal` sobre `XEXX010101000`. */
export function resolveForeignTaxId(params: {
  rawRfc: string;
  thirdPartyRfc: string;
  cfdiIdFiscal?: string | null;
  cfdiEmisorNombre?: string | null;
  movBeneficiaryName?: string | null;
  movRfc?: string | null;
  polizaConcepto?: string | null;
  thirdParties?: readonly ThirdPartyRecord[];
}): string {
  if (params.cfdiIdFiscal?.trim()) return params.cfdiIdFiscal.trim();

  const cleanMovRfc = (params.movRfc ?? '').trim().toUpperCase();
  if (cleanMovRfc && cleanMovRfc !== 'XEXX010101000' && cleanMovRfc !== 'XAXX010101000') {
    return cleanMovRfc;
  }

  const tps = params.thirdParties ?? [];
  if (tps.length > 0) {
    const cleanRaw = params.rawRfc.trim().toUpperCase();
    const isGeneric = !cleanRaw || cleanRaw === 'XEXX010101000' || cleanRaw === 'XAXX010101000';
    if (!isGeneric) {
      const byRfc = tps.find((tp) => tp.rfc?.trim().toUpperCase() === cleanRaw && tp.idFiscal?.trim());
      if (byRfc?.idFiscal?.trim()) return byRfc.idFiscal.trim();
    }
    const candidateNames = [params.cfdiEmisorNombre, params.movBeneficiaryName, params.polizaConcepto]
      .map((n) => (n ? normVendorName(n) : ''))
      .filter(Boolean);
    const foreignTps = tps.filter(
      (tp) => tp.idFiscal?.trim() && (tp.tipoTerceroDiot === '05' || tp.rfc?.trim().toUpperCase().startsWith('XEXX'))
    );
    for (const cand of candidateNames) {
      const match = foreignTps.find((tp) => {
        const tpName = normVendorName(tp.nombre);
        return tpName && (tpName === cand || (tpName.length >= 4 && (cand.includes(tpName) || tpName.includes(cand))));
      });
      if (match?.idFiscal?.trim()) return match.idFiscal.trim();
    }
  }

  return params.thirdPartyRfc;
}

/** Genera `NumUnIdenPol` único en XML Anexo 24, evitando colisiones entre Periodo 12 y Periodo 13. */
export function createUniqueSatPolizaIdResolver(): (p: Pick<Poliza, 'tipo' | 'folio' | 'periodo'>) => string {
  const seen = new Set<string>();
  return (p) => {
    const base = `${p.tipo}-${p.folio}${p.periodo === 13 ? '-P13' : ''}`;
    let candidate = truncXml(base, 50);
    if (!seen.has(candidate)) {
      seen.add(candidate);
      return candidate;
    }
    let idx = 2;
    while (seen.has(truncXml(`${base}-${idx}`, 50))) idx += 1;
    candidate = truncXml(`${base}-${idx}`, 50);
    seen.add(candidate);
    return candidate;
  };
}
