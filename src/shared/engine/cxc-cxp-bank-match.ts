import type { BankStatementLine, CxcCxpDocumentRow } from '../types';
import { parseCalendarDate } from '../date-utils';
import { toCents } from './invariants-and-math';

export interface CxcCxpBankMatchInfo {
  bankLineId: string;
  fecha: string;
  referencia: string;
  descripcion: string;
  amount: number;
  currency: 'MXN' | 'USD';
  matchReason: 'MONTO_EXACTO' | 'RFC_O_NOMBRE';
}

const GENERIC_RFCS = new Set(['XAXX010101000', 'XEXX010101000']);

const STOP_WORDS = new Set([
  'SA', 'DE', 'CV', 'SAPI', 'SRL', 'SC', 'AC', 'SAS', 'SOCIEDAD', 'ANONIMA', 'EMPRESA',
  'SERVICIOS', 'SERVICIO', 'COMERCIAL', 'COMERCIALIZADORA', 'MEXICO', 'MEXICANA', 'MEXICANO',
  'GRUPO', 'INDUSTRIAL', 'CONSULTORIA', 'CONSTRUCTORA', 'DISTRIBUIDORA', 'SOLUCIONES',
  'TECNOLOGIA', 'TECNOLOGIAS', 'SISTEMAS', 'CORPORATIVO', 'CORPORACION', 'INMOBILIARIA',
  'TRANSPORTES', 'LOGISTICA', 'INTERNACIONAL', 'NACIONAL', 'ASOCIADOS', 'CAPITAL', 'VARIABLE',
  'RESPONSABILIDAD', 'LIMITADA', 'CIVIL', 'PROMOTORA', 'INVERSION', 'INVERSIONES', 'DESARROLLO',
  'PRODUCTOS', 'VENTAS', 'COMPRAS', 'GENERAL', 'NORTE', 'CENTRO', 'BANCO', 'PAGOS', 'COBRO'
]);

function normalizeTextTokens(raw: string): string {
  return raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

export function findPossibleBankPaymentsForCxcCxp(
  items: readonly CxcCxpDocumentRow[],
  bankLines: readonly BankStatementLine[],
  mode: 'CXC' | 'CXP'
): Map<string, CxcCxpBankMatchInfo[]> {
  const result = new Map<string, CxcCxpBankMatchInfo[]>();
  const pendingLines = bankLines.filter((l) => !l.matchedMovementId);
  if (items.length === 0 || pendingLines.length === 0) return result;

  for (const doc of items) {
    const targetCents = toCents(doc.saldoInsolutoMxn);
    if (targetCents <= 0) continue;
    const rfcUpper = doc.rfc.trim().toUpperCase();
    const docDateIso = parseCalendarDate(doc.fecha).isoDate;
    const nameTokens = normalizeTextTokens(doc.nombre)
      .replace(/[^A-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 5 && !STOP_WORDS.has(t));

    const matches: CxcCxpBankMatchInfo[] = [];
    for (const line of pendingLines) {
      if (!line.currency || line.currency !== doc.moneda || (line.abonoBanco > 0 && line.cargoBanco > 0)) continue;
      const lineDateIso = parseCalendarDate(line.fecha).isoDate;
      if (lineDateIso < docDateIso) continue;
      const bankAmt = mode === 'CXC' ? line.abonoBanco : line.cargoBanco;
      const bankCents = toCents(bankAmt);
      if (bankCents <= 0) continue;

      // La cartera sólo acredita saldos en pesos. No reconstruir nominales USD con un tipo de cambio supuesto.
      const exactAmt = line.currency === 'MXN' && bankCents === targetCents;
      const text = normalizeTextTokens(`${line.referencia} ${line.descripcion}`);
      const textHit =
        (!GENERIC_RFCS.has(rfcUpper) && rfcUpper.length >= 12 && text.includes(rfcUpper)) ||
        nameTokens.some((tok) => text.includes(tok));

      if (exactAmt || textHit) {
        matches.push({
          bankLineId: line.id,
          fecha: line.fecha,
          referencia: line.referencia,
          descripcion: line.descripcion,
          amount: bankAmt,
          currency: line.currency,
          matchReason: exactAmt ? 'MONTO_EXACTO' : 'RFC_O_NOMBRE'
        });
      }
    }
    if (matches.length > 0) {
      matches.sort((a, b) => {
        if (a.matchReason !== b.matchReason) return a.matchReason === 'MONTO_EXACTO' ? -1 : 1;
        return a.fecha.localeCompare(b.fecha);
      });
      result.set(doc.cfdiId, matches);
    }
  }
  return result;
}
