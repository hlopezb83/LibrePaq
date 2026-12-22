export const maxPdfBytes = 6 * 1024 * 1024;
export const kinds = { declaration: 'Declaración', ack: 'Acuse', receipt: 'Recibo de pago', support: 'Papel de trabajo' };
const retentionCode = 'IVA-RET';
export type Evidence = {
  kind: keyof typeof kinds;
  rfc: string;
  folio: string;
  name: string;
  replaces: string;
  reason: string;
  /** El principal a cargo o pagado permanece separado del saldo a favor y los accesorios. */
  concepts: { code: string; cents: number; favor?: number; update?: number; surcharge?: number }[];
  filedOn: string;
  paidOn: string;
  reference: string;
  update: number;
  surcharge: number;
};
export type Approval = {
  folio: string;
  documents: string[];
  previous: string;
  book: number;
  validated: number;
  deferred: number;
  origins: string;
  credit: number;
  expense: number;
  reason: string;
};
type Stamp = { id: string; author: string; created: string };
export type DocumentRow = Evidence & Stamp & { hash: string };
export type JournalRow = {
  id:string; code:string; period:number; dr:number; cr:number; ref:string;
  uuid:string|null; supplier:string|null; voucher:string;
};
type Review = Approval & Stamp & { target: number; journal: JournalRow[] };
export type Dossier = { journal: JournalRow[]; documents: DocumentRow[]; reviews: Review[]; canApprove: boolean };
export type DossierCommand =
  | { action: 'list' }
  | { action: 'download'; id: string }
  | { action: 'upload'; data: Evidence; pdf: string }
  | { action: 'approve'; data: Approval };
export function nextMonth(month: number) {
  if (!Number.isInteger(month) || month < 200001 || month > 210012 || month % 100 < 1 || month % 100 > 12)
    throw new Error('Periodo fiscal inválido.');
  return month % 100 === 12 ? month + 89 : month + 1;
}
export function currentDocuments(rows: DocumentRow[]) {
  const replaced = new Set(rows.map(d => d.replaces));
  return rows.filter(d => !replaced.has(d.id));
}
export function principal(d: Evidence) {
  return d.concepts.find(c => c.code === retentionCode)?.cents;
}
export function summarizeFolio(rows: DocumentRow[], folio: string, book?: number) {
  const files = currentDocuments(rows).filter(d => d.folio === folio);
  const declaration = files.find(d => d.kind === 'declaration');
  const ack = files.find(d => d.kind === 'ack');
  const receipts = files.filter(d => d.kind === 'receipt' && (principal(d) ?? 0) > 0);
  const declared = declaration && principal(declaration);
  const paid = receipts.reduce((sum, d) => sum + (principal(d) ?? 0), 0);
  const status = !declaration ? 'Falta declaración' : !ack ? 'Falta acuse'
    : declaration.filedOn !== ack.filedOn ? 'Fechas de presentación distintas'
    : declared === undefined ? 'Presentada sin concepto IVA-RET'
    : book !== undefined && book !== declared ? 'Presentada con diferencia'
    : !declared && !paid ? 'Presentada en cero'
    : paid < declared ? 'Pago pendiente o parcial'
    : paid > declared ? 'Exceso por revisar' : 'Pago por verificar';
  const documents = [declaration, ack, ...receipts].flatMap(d => d ? [d.id] : []).sort();
  return { declaration, ack, declared, receipts, paid, documents, status };
}
const amount = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 999999999999;
const text = (v: string, min = 1, max = 500) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
export function validateEvidence(d: Evidence, rfc: string, rows: DocumentRow[]) {
  if (typeof d.kind !== 'string' || !Object.hasOwn(kinds, d.kind) || !text(d.rfc) || d.rfc !== rfc.trim().toUpperCase()
    || !text(d.folio, 1, 50) || !/^[A-Z0-9-]+$/.test(d.folio) || !text(d.name, 5, 180)
    || !/^[^/\\]+\.pdf$/i.test(d.name) || [...d.name].some(c => c.charCodeAt(0) < 32) || !text(d.reason, 5) || typeof d.replaces !== 'string')
    throw new Error('Revise el RFC, folio, nombre del PDF y motivo.');
  if (!Array.isArray(d.concepts) || d.concepts.length > 60 ||
    (['declaration','receipt'].includes(d.kind) && !d.concepts.length) ||
    d.concepts.some(c => !text(c.code, 1, 50) || !/^[A-Z0-9-]+$/.test(c.code) || !amount(c.cents)) ||
    new Set(d.concepts.map(c => c.code)).size !== d.concepts.length)
    throw new Error('Capture conceptos únicos con importes en centavos.');
  for (const c of d.concepts) {
    const extras = [c.favor, c.update, c.surcharge];
    if (extras.some(v => v !== undefined && (!amount(v) || (v > 0 && d.kind !== 'declaration'))) ||
        ((c.favor ?? 0) > 0 && (c.cents > 0 || (c.update ?? 0) > 0 || (c.surcharge ?? 0) > 0)))
      throw new Error('Revise el saldo a favor, la actualización y los recargos de cada obligación.');
  }
  const active = currentDocuments(rows);
  if (d.replaces && !active.some(x => x.id === d.replaces && x.kind === d.kind))
    throw new Error('La versión anterior no está vigente.');
  if (['declaration','ack'].includes(d.kind) && active.some(x => x.kind === d.kind && x.folio === d.folio && x.id !== d.replaces))
    throw new Error('Indique la versión a sustituir.');
  if (!amount(d.surcharge) || !amount(d.update) || typeof d.paidOn !== 'string' || typeof d.reference !== 'string') throw new Error('Accesorios inválidos.');
  if (d.kind === 'declaration' || d.kind === 'ack') {
    if (typeof d.filedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.filedOn) || !Number.isFinite(Date.parse(d.filedOn)) ||
      new Date(d.filedOn).toISOString().slice(0,10) !== d.filedOn || d.filedOn > new Date().toISOString().slice(0,10))
      throw new Error('Revise la fecha de presentación en el SAT.');
  }
  if (d.kind === 'receipt' && (!text(d.reference, 4, 80) || !/^[A-Z0-9-]+$/.test(d.reference)
    || !/^\d{4}-\d{2}-\d{2}$/.test(d.paidOn) || !Number.isFinite(Date.parse(d.paidOn))
    || new Date(d.paidOn).toISOString().slice(0, 10) !== d.paidOn || d.paidOn > new Date().toISOString().slice(0, 10)))
    throw new Error('Indique la fecha efectiva y referencia única de pago.');
}
export function validateApproval(a: Approval, dossier: Dossier, month: number) {
  const f = summarizeFolio(dossier.documents, a.folio, a.book);
  if (!dossier.canApprove || (dossier.reviews[0]?.id ?? '') !== a.previous)
    throw new Error('Falta autorización o la revisión cambió. Actualice el expediente.');
  if (!text(a.folio,1,50) || !text(a.origins, 5, 4000) || !text(a.reason, 12) || ![a.book,a.validated,a.credit,a.expense,a.deferred].every(amount)
    || a.deferred > a.book || a.credit + a.expense > a.deferred)
    throw new Error('Verifique origen, dictamen, saldo diferido y distribución.');
  if (!f.declaration || !f.ack || f.declaration.filedOn !== f.ack.filedOn || f.declared === undefined || !Array.isArray(a.documents)
    || JSON.stringify(f.documents) !== JSON.stringify([...a.documents].sort()))
    throw new Error('Revise declaración, acuse y recibos vigentes antes de confirmar.');
  if (a.validated > Math.min(f.paid, f.declared) || a.credit + a.expense > a.validated ||
    f.receipts.some(d => Number(d.paidOn.slice(0, 7).replace('-', '')) < month))
    throw new Error('El principal pagado y declarado no respalda la aplicación.');
  return nextMonth(month);
}

export type FiscalChange = { id: string; userId: string; allow: boolean };
export type FiscalTeam = {
  verified: boolean;
  members: { id: string; userId: string; authorized: boolean; canApprove: boolean }[];
};
