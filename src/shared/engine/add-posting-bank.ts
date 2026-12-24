import { isBankAccount } from '../bank-registry';
import { selectableBank } from './add-posting-bank-choice';
import type { Account, CfdiDocument } from '../types';
import { getCfdiAccountingDate } from './auto-poliza-batch';
import { isNonCashCreditNote } from './auto-poliza-helpers';

type Settlement = 'bank' | 'cash' | 'other' | 'credit';
type Payment = { form: string; currency: string; rate: number };
const bankForms = new Set(['02', '03', '28']);
const cashCode = /^101(?:[.-]|$)/;

function formKind(form: string): Settlement {
  return bankForms.has(form) ? 'bank' : form === '01' ? 'cash' : 'other';
}

export function settlementKind(cfdi: CfdiDocument, relatedIsPpd?: boolean, payments: Payment[] = []): Settlement {
  if (cfdi.tipoComprobante === 'P') {
    if (!payments.length || payments.some(p => !p.form || p.form === '99')) {
      throw Error('Revisa FormaDePagoP en cada pago del REP antes de contabilizar.');
    }
    const forms = new Set(payments.map(p => formKind(p.form)));
    if (forms.size !== 1) throw Error('Separa los medios de pago del REP antes de elegir una contracuenta.');
    return formKind(payments[0]!.form);
  }
  if (cfdi.metodoPago === 'PPD' || isNonCashCreditNote(cfdi, { relatedIsPpd })) return 'credit';
  const form = cfdi.formaPago?.trim();
  if (cfdi.tipoComprobante === 'N' && (!form || form === '99')) return 'bank';
  return formKind(form);
}

export function acceptsCounter(kind: Settlement, a: Account, cfdi: CfdiDocument, currency: string) {
  if (!a.isAffectable || a.companyId !== cfdi.companyId) return false;
  if (kind === 'bank') {
    return Boolean(selectableBank(a, getCfdiAccountingDate(cfdi).slice(0, 10)) && a.currency === currency);
  }
  if (isBankAccount(a)) return false;
  const cash = cashCode.test(a.code) || cashCode.test(a.satGroupCode);
  return kind === 'cash' ? cash && a.currency === currency : !cash;
}

export function validateSettlement(
  cfdi: CfdiDocument, counter: Account | undefined, payments: Payment[], relatedIsPpd?: boolean
) {
  const kind = settlementKind(cfdi, relatedIsPpd, payments);
  const currency = payments[0]?.currency ?? cfdi.moneda;
  const rates = payments.length ? payments.map(p => p.rate) : [cfdi.tipoCambio];
  if (currency === 'USD' && rates.some(rate => !Number.isFinite(rate) || rate <= 1)) {
    throw Error('Revisa el tipo de cambio documentado en USD antes de contabilizar.');
  }
  if (kind === 'credit' && !counter) return;
  if (counter && acceptsCounter(kind, counter, cfdi, currency)) return;
  if (kind === 'bank') throw Error(`Selecciona un banco habilitado en ${currency} para la fecha del pago.`);
  if (kind === 'cash') throw Error(`Selecciona una cuenta de caja en ${currency} para el pago en efectivo.`);
  if (kind === 'credit') throw Error('La operación a crédito requiere cartera sin afectar caja ni bancos.');
  throw Error('Selecciona la contracuenta del medio de pago sin afectar caja ni bancos.');
}
