import { z } from 'zod';
import { cents, mxnCents, validRate } from './rebuild-fx';

const money=z.string().regex(/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/);
export const feeChoice=z.strictObject({
  amount:money.refine(s=>/[1-9]/.test(s)),vat:money,vatRate:z.literal('8').optional(),document:z.guid()
});
export const feeDetail=feeChoice.extend({
  digest:z.string().regex(/^sha256:[0-9a-f]{64}$/),currency:z.enum(['MXN','USD']),
  amountMxn:money,vatMxn:money,principal:money,principalMxn:money,
  expense:z.guid(),vatAccount:z.guid().nullable(),status:z.literal('pending')
});
export type FeeChoice=z.infer<typeof feeChoice>;
export type FeeDetail=z.infer<typeof feeDetail>;
export type FeeProof={id:string;kind:string;label:string;month:number;digest:string};
type Bank={currency:'MXN'|'USD';amount:string;rate:string};
type Line={account:string;debit:string;credit:string};
type Account={id:string;currency?:string;code:string};

export function reservedFeeAccount(a:{code:string;group?:string|null}) {
  return a.code==='601-01-005' || a.group==='701.10';
}

export function validFeeRate(fee:FeeChoice) {
  if(!money.safeParse(fee.amount).success || !money.safeParse(fee.vat).success) return false;
  const tax=cents(fee.vat);
  return tax===0n ? !fee.vatRate : tax===(cents(fee.amount)*(fee.vatRate==='8'?8n:16n)+50n)/100n;
}
export function feeNet(amount:string,fee?:FeeChoice) {
  if(!money.safeParse(amount).success) return null;
  const gross=cents(amount);
  if(!fee) return gross>0n?gross:null;
  if(!validFeeRate(fee)) return null;
  const charge=cents(fee.amount),tax=cents(fee.vat);
  const remaining=gross-charge-tax;
  return remaining>0n && charge>0n && tax<=charge?remaining:null;
}
export const decimalAmount=(n:bigint)=>String(n/100n)+'.'+String(n%100n).padStart(2,'0');
export function checkFeeSplit(bank:Bank,fee:FeeChoice) {
  const principal=feeNet(bank.amount,fee);
  if(!principal || !feeChoice.safeParse(fee).success || !validRate(bank.rate) ||
    (bank.currency==='MXN' && !/^1(?:\.0+)?$/.test(bank.rate))) return false;
  const net=mxnCents(decimalAmount(principal),bank.rate);
  const charge=mxnCents(fee.amount,bank.rate),tax=mxnCents(fee.vat,bank.rate);
  return net>0n && charge>0n && (tax===0n)===(cents(fee.vat)===0n) &&
    net+charge+tax===mxnCents(bank.amount,bank.rate);
}
export function sameFee(fee:FeeDetail|undefined,choice?:FeeChoice) {
  return fee && choice ? fee.vatRate===choice.vatRate && fee.document===choice.document && cents(fee.amount)===cents(choice.amount) &&
    cents(fee.vat)===cents(choice.vat) : !fee && !choice;
}
export function exactCharge(bank:Bank,fee:FeeChoice) {
  if(!money.safeParse(bank.amount).success || !validRate(bank.rate) || !feeChoice.safeParse(fee).success ||
    (bank.currency==='MXN')!==/^1(?:\.0+)?$/.test(bank.rate)) return false;
  const charge=cents(fee.amount),tax=cents(fee.vat);
  const mxn=mxnCents(fee.amount,bank.rate),vat=mxnCents(fee.vat,bank.rate);
  return validFeeRate(fee) && charge>0n && tax<=charge && cents(bank.amount)===charge+tax && mxn>0n && (vat===0n)===(tax===0n) &&
    mxn+vat===mxnCents(bank.amount,bank.rate) && mxn+vat<1000000000000000n;
}
export function verifyFee(bank:Bank,fee:FeeDetail,lines:Line[],accounts:Account[],standalone=false) {
  const {amount,vat,document,vatRate}=fee;
  if(!feeDetail.safeParse(fee).success || fee.currency!==bank.currency) return false;
  if(standalone ? !exactCharge(bank,{amount,vat,document,vatRate}) || cents(fee.principal)!==0n ||
      lines.length!==(cents(vat)>0n?3:2) || !lines[0] || cents(lines[0].credit)!==mxnCents(bank.amount,bank.rate)
    : !checkFeeSplit(bank,{amount,vat,document,vatRate}) || feeNet(bank.amount,fee)!==cents(fee.principal)) return false;
  if(cents(fee.principalMxn)!==mxnCents(fee.principal,bank.rate) ||
    mxnCents(fee.amount,bank.rate)!==cents(fee.amountMxn) || mxnCents(fee.vat,bank.rate)!==cents(fee.vatMxn)) return false;
  const matches=(id:string,code:string,expected:string)=>accounts.some(a=>a.id===id && a.currency==='MXN' && a.code===code)
    && lines.some(l=>l.account===id && cents(l.debit)===cents(expected) && cents(l.credit)===0n);
  return matches(fee.expense,'601-01-005',fee.amountMxn) && (cents(fee.vat)===0n ? fee.vatAccount===null :
    !!fee.vatAccount && matches(fee.vatAccount,vatRate==='8'?'119-01-008':'119-01-001',fee.vatMxn));
}
