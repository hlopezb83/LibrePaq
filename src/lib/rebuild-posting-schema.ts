import { mixedHistory } from './rebuild-bank-pair';
import { z } from 'zod';
import { validRate } from './rebuild-fx';
import { feeChoice, feeDetail } from './rebuild-payment-fee';

const counter=z.int().nonnegative();
const kind=z.enum(['entry','close','recover']);
const action=z.enum(['prepare','review','approve','reject']);
const amount=z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/);
const currency=z.enum(['MXN','USD']);
const rate=z.string().refine(validRate);
const row=z.object({account:z.guid(),debit:amount,credit:amount,nominal:amount.optional(),rate:rate.optional()});
const source=z.object({id:z.string().min(1),uuid:z.string().min(1),foreign:z.boolean(),
  name:z.string(),folio:z.string(),direction:z.enum(['RECIBIDO','EMITIDO']),decision:z.string().nullable(),
  total:amount,totalMxn:amount,hash:z.string().regex(/^[a-f0-9]{64}$/)});
const id=z.string().min(1);
const bank={line:z.guid(),clearing:id};
export const selection=z.union([z.strictObject({id,operation:z.guid(),counter:z.guid()}),z.strictObject({id}),
  z.strictObject({id,...bank}),z.strictObject({id,operation:z.guid(),...bank})]);
const applied={invoice:id,amount,bookAmount:amount,before:amount,after:amount};
const proof={...bank,statement:id,support:id,label:id.optional()};
const signed=z.string().regex(/^-?\d{1,16}(?:\.\d{1,2})?$/);
const slice=z.object({...applied,partial:z.int().positive(),fx:signed,paidMxn:amount,
  vat:amount,withheldVat:amount,bookVat:amount,bookWithheldVat:amount,bookRate:rate.optional()});
const foreign=z.object({kind:z.literal('foreign'),...applied,...proof,fx:signed,paidMxn:amount,
  fee:feeDetail.optional(),
  bankCurrency:currency,bankAmount:amount,bankRate:rate,invoiceSupport:z.guid(),reviewVersion:id,
  equivalence:z.string().regex(/^\d{1,6}(?:\.\d{1,12})?$/).optional()});
const group=z.object({kind:z.literal('group'),...proof,amount,paidMxn:amount,fx:signed,items:z.array(slice).min(2)});
const valuation=z.object({rate,fx:signed,items:z.array(z.object({invoice:id,account:z.guid(),balance:amount,
  bookBalance:amount,valued:amount,fx:signed})).min(1)});
const standalone=z.object({kind:z.literal('standalone'),...proof,version:z.int().min(2),paidMxn:amount,
  bankCurrency:currency,bankAmount:amount,bankRate:rate,fee:feeDetail,bankDate:z.iso.date().optional(),
  vatBank:z.object({...proof,journal:id,account:z.guid(),currency,date:z.iso.date(),version:z.int().min(2),nominal:amount,mxn:amount,rate}).optional()});
const settlement=z.discriminatedUnion('kind',[
  standalone,z.object({kind:z.literal('credit'),...applied}),
  z.object({kind:z.literal('paid'),...applied,...proof}),
  z.object({kind:z.literal('payment'),...slice.shape,...proof}),foreign,group
]);
const standaloneChoice=z.strictObject({standalone:z.literal(true),vatLine:z.guid().optional(),confirmVatDate:z.literal(true).optional(),...bank,statement:z.guid(),version:z.int().min(2),fee:feeChoice});
export type StandaloneChoice=z.infer<typeof standaloneChoice>;
export const portfolioChoice=z.union([standaloneChoice,z.strictObject({id,...bank,applied:amount,fee:feeChoice.optional()}),z.strictObject({valuation:z.iso.date(),rate})]);
export type PortfolioChoice=z.infer<typeof portfolioChoice>;
export type DocumentChoice=z.infer<typeof selection>;
export const previewSchema=z.object({date:z.iso.date(),period:z.int().min(1).max(12),
  currency,rate,source,settlement:settlement.optional(),lines:z.array(row).min(2).max(100)});
export const foreignSchema=previewSchema.omit({source:true}).extend({invoiceSource:source,settlement:foreign});
export const standaloneSchema=previewSchema.omit({source:true}).extend({settlement:standalone});
export const valuationSchema=z.object({date:z.iso.date(),period:z.literal(13),currency:z.literal('MXN'),rate:z.literal('1'),
  valuation,lines:z.array(row)});
const stamp=z.object({simulation:z.literal(true),company:z.string(),year:z.int(),run:z.guid(),
  generation:z.int().positive(),revision:counter,book:z.guid()});
export const result=stamp.extend({request:z.guid(),packet:z.guid(),step:action,kind});
const pending=z.object({
  request:z.guid(),step:z.enum(['prepare','review']),kind,document:z.guid(),reason:z.string(),
  detail:z.object({
    restricted:z.literal(true).optional(),invoiceSource:source.optional(),valuation:valuation.optional(),
    source:source.optional(),currency:currency.optional(),rate:rate.optional(),settlement:settlement.optional(),
    date:z.iso.date().optional(),period:z.int().min(1).max(13).optional(),lines:z.array(row).optional(),
    gain:z.string().regex(/^-?\d+(?:\.\d{1,2})?$/).optional(),
    basis:z.guid().optional(),carry:z.array(z.guid()).optional(),
    changes:z.array(z.object({source:z.string(),destination:z.string(),amount:z.number(),packet:z.guid()})).optional()
  })
});
export const list=stamp.extend({
  permission:z.enum(['read','prepare','review']),owner:z.boolean(),closed:z.boolean(),
  kind:z.enum(['B','C']),alerts:z.array(z.string()),digest:z.string().regex(/^[a-f0-9]{64}$/),
  taxAlerts:z.array(z.string()).optional(),
  valuationDue:z.boolean().optional(),valued:z.boolean().optional(),valuationIssue:z.string().nullish(),
  accounts:z.array(z.object({id:z.guid(),code:z.string(),name:z.string(),selectable:z.boolean(),
    bank:z.boolean().optional(),currency:currency.optional(),type:z.string().nullish(),group:z.string().nullish()})),
  history:z.array(z.object({revision:counter,request:z.guid(),step:action,kind,packet:z.guid(),book:z.guid(),mixedService:mixedHistory,
    source:source.nullish(),currency:currency.nullish(),rate:rate.nullish(),settlement:settlement.nullish(),valuation:valuation.nullish(),
    reason:z.string(),document:z.guid(),at:z.iso.datetime({offset:true})})),
  recoverable:z.boolean(),nextBook:z.guid().nullable(),pending:pending.nullable()
});
export type PostingList=z.infer<typeof list>;
export type PostingKind=z.infer<typeof kind>;
export type PostingStep=z.infer<typeof action>;
export type JournalLine=z.infer<typeof row>;
export type PostingCommand={request:string;reason:string} & (
  {step:'prepare';kind:'entry';document:string;date:string;period:number;lines:JournalLine[];rate?:string} |
  {step:'prepare';kind:'entry';document:string;choice:DocumentChoice|PortfolioChoice} |
  {step:'prepare';kind:'close'|'recover';document:string} |
  {step:'review'|'approve'|'reject'}
);
