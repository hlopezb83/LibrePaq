import { escapeXmlAttr } from './cfdi-xml';
import type { Poliza, ThirdPartyRecord } from './types';

function truncXmlAttr(value: string | null | undefined, maxChars: number): string {
  const clean = (value ?? '').trim();
  const sliced = clean.length > maxChars ? clean.slice(0, maxChars) : clean;
  return escapeXmlAttr(sliced);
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
    let candidate = truncXmlAttr(base, 50);
    if (!seen.has(candidate)) {
      seen.add(candidate);
      return candidate;
    }
    let idx = 2;
    while (seen.has(truncXmlAttr(`${base}-${idx}`, 50))) idx += 1;
    candidate = truncXmlAttr(`${base}-${idx}`, 50);
    seen.add(candidate);
    return candidate;
  };
}
