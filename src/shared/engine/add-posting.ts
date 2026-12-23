import { leerEncabezadoCfdi } from '../cfdi-xml-encabezado';
import { findNodes, getAttr } from '../cfdi-xml-nodes';
import type { Account, CfdiDocument } from '../types';
import { buildAutoPolizaPlan, type AutoPolizaOverrides, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { toCents, fromCents } from './invariants-and-math';

export const isBankCode = (code: string) => /^102([.-]|$)/.test(code);
export function ambiguousBank(accounts: readonly Account[]) {
  return accounts.filter(a => a.isAffectable && isBankCode(a.code)).length > 1;
}

interface Payment {
  day: string;
  currency: string;
  amount: number;
  rate: number;
  mxn: number;
}

function decimal(raw: string, digits: number): number {
  const amount = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(amount) || amount <= 0 ||
      (raw.split('.')[1]?.replace(/0+$/, '').length ?? 0) > digits) {
    throw Error('Revisa el monto y la paridad de cada pago del REP.');
  }
  return amount;
}

/** El encabezado fiscal de un REP puede expresar el total en MXN aunque MonedaP sea USD. */
export function readAddPayments(cfdi: CfdiDocument): Payment[] {
  if (!cfdi.xmlRaw) throw Error('Falta el XML del REP para comprobar los pagos.');
  const { comprobante } = leerEncabezadoCfdi(cfdi.xmlRaw);
  const nodes = findNodes(comprobante, 'Pago');
  if (!nodes.length) throw Error('El XML del REP no contiene pagos. Revisa el comprobante original.');
  const payments = nodes.map((node, i) => {
    const date = getAttr(node, 'FechaPago');
    const day = date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?$/.test(date) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day || day !== cfdi.fechaPago) {
      throw Error(`Revisa FechaPago en el pago ${i+1} del REP. Falta el día, difiere de la ficha o hay pagos en fechas distintas.`);
    }
    const currency = getAttr(node, 'MonedaP').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency) || currency === 'XXX') throw Error(`Falta la moneda del pago ${i+1} del REP.`);
    const amount = decimal(getAttr(node, 'Monto'), 2);
    const rate = decimal(getAttr(node, 'TipoCambioP') || (currency === 'MXN' ? '1' : ''), 6);
    if (currency === 'MXN' && rate !== 1) throw Error('La paridad de un pago en pesos debe ser 1.');
    return { day, currency, amount, rate, mxn: Math.round(toCents(amount) * rate) };
  });
  if (new Set(payments.map(p => p.currency)).size > 1) {
    throw Error('El REP contiene varias monedas de pago. Separa las cuentas bancarias antes de contabilizar.');
  }
  const expected = Math.round(toCents(cfdi.total) * (cfdi.moneda === 'MXN' ? 1 : cfdi.tipoCambio));
  if (payments.reduce((sum,p) => sum + p.mxn, 0) !== expected) {
    throw Error('La suma de los pagos del REP difiere del total en pesos. Revisa importes y paridades.');
  }
  return payments;
}

function bankPart(m: AutoPolizaMovementDraft, p: Payment, i: number, size: number) {
  const foreign = p.currency !== 'MXN';
  return {
    ...m, cargo: m.cargo ? fromCents(p.mxn) : 0, abono: m.abono ? fromCents(p.mxn) : 0,
    cargoMe: foreign ? (m.cargo ? p.amount : 0) : null,
    abonoMe: foreign ? (m.abono ? p.amount : 0) : null,
    tipoCambio: foreign ? p.rate : null,
    concepto: size > 1 ? `${m.concepto} · Pago ${i+1}/${size}` : m.concepto,
  };
}

/** ADD individual y concentrado comparten las mismas restricciones. El puente prepara su propia contrapartida. */
export function buildAddPosting(
  cfdi: CfdiDocument, accounts: readonly Account[],
  options: AutoPolizaOverrides & { businessSegmentId?: string | null },
  pilot = true
) {
  if (!pilot) return buildAutoPolizaPlan(cfdi, accounts, options);
  const chosen = (options.counterAccountCode || options.bankOrCounterpartyAccountId)?.trim();
  if (chosen && !accounts.some(a => a.isAffectable && (a.id === chosen || a.code === chosen))) {
    throw Error('La contracuenta seleccionada no está disponible. Selecciona una cuenta afectable.');
  }
  const plan = buildAutoPolizaPlan(cfdi, accounts, options);
  const payments = cfdi.tipoComprobante === 'P' ? readAddPayments(cfdi) : [];
  const banks = plan.movements.filter(m => isBankCode(m.accountCode));
  if (!banks.length) return plan;
  const m = banks[0]!;
  const bank = accounts.find(a => a.id === m.accountId);
  if (banks.length !== 1 || !bank || bank.companyId !== cfdi.companyId || bank.type !== 'ACTIVO' ||
      (ambiguousBank(accounts) && !chosen) || (chosen && chosen !== bank.code && chosen !== bank.id)) {
    throw Error('Abre el comprobante individual y selecciona el banco que aparece en el estado de cuenta.');
  }
  const currency = payments[0]?.currency ?? cfdi.moneda;
  if ((bank.currency || 'MXN') !== currency) {
    throw Error(`El pago está en ${currency} y el auxiliar en ${bank.currency || 'MXN'}. Verifica el banco o registra por separado la conversión.`);
  }
  if (!payments.length) {
    if (currency === 'MXN') return plan;
    payments.push({ day: cfdi.fecha, amount: cfdi.total, currency, rate: cfdi.tipoCambio,
      mxn: Math.round(toCents(cfdi.total) * cfdi.tipoCambio) });
  }
  if (payments.reduce((sum,p) => sum + p.mxn, 0) !== toCents(m.cargo || m.abono)) {
    throw Error('El importe bancario difiere del documento. Revisa el pago antes de preparar la póliza.');
  }
  return { ...plan, movements: plan.movements.flatMap(row =>
    row === m ? payments.map((p,i) => bankPart(m,p,i,payments.length)) : [row]) };
}
