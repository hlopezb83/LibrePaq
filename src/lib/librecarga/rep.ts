import type { CfdiDocument } from '../../shared/types';
import { amountCents, currencyRate, fail } from './cuentas';
import { paymentCents } from './moneda';
import type { Proposal } from './types';
import { checkApplicationIds } from './aplicaciones';

// El evento individual sigue siendo válido si el proveedor emite un REP por factura.
// Sólo cotejar el lote completo cuando el XML trae varios documentos relacionados.
export function supplierRepScope(p: Proposal, cfdi?: CfdiDocument): Proposal {
  const batch = p.data.supplierBatch;
  const docs = cfdi?.relatedDocs;
  if (!batch || !docs || docs.length < 2) return p;
  const rows = batch.applications;
  const selected = rows.find((a) => 'supplier:' + a.id === p.source);
  if (
    !batch.id || rows.length < 2 || new Set(rows.map((a) => a.id)).size !== rows.length ||
    !selected || !selected.uuid || selected.uuid.toUpperCase() !== p.data.relatedUuid?.toUpperCase() ||
    amountCents(selected.amount) !== amountCents(p.data.amount)
  ) fail('El pago no coincide con el lote de proveedor. Actualiza las aplicaciones.');
  const total = rows.reduce((sum, a) => sum + amountCents(a.amount), 0);
  return { ...p, data: { ...p.data, amount: total / 100, applications: rows } };
}

export function checkRepApplications(c: CfdiDocument, p: Proposal, invoices?: readonly CfdiDocument[]) {
  checkApplicationIds(p);
  const docs = c.relatedDocs ?? [];
  if (!docs.length) fail('Falta el desglose de documentos y montos del REP.');
  const rate = currencyRate(p.data.currency, p.data.rate),
    actual = new Map<string, number>(),
    expected = new Map<string, number>(),
    applied = new Map<string, number>(),
    reported = new Map<string, number>();
  const add = (bucket: Map<string, number>, key: string | undefined | null, amount: number) => {
    if (!key || !(amount > 0)) fail('Cada aplicación requiere UUID e importe positivo.');
    const name = key.toUpperCase();
    bucket.set(name, (bucket.get(name) ?? 0) + amount);
  };
  const applications = p.data.applications?.length
    ? p.data.applications
    : [{ uuid: p.data.relatedUuid, amount: p.data.amount }];
  // Comparar por UUID en MonedaP. La cabecera se valúa a MXN una sola vez.
  for (const a of applications) add(expected, a.uuid, amountCents(a.amount));
  for (const a of p.data.applications ?? []) {
    if (a.rate != null) currencyRate(a.currency, a.rate);
    add(applied, a.currency + ':' + a.uuid, amountCents(a.applied));
  }
  const partials = new Map<string, (typeof docs)[number]>();
  for (const d of docs) {
    if (p.source.startsWith('supplier:') && (d.fechaPago || c.fechaPago) !== p.data.date) {
      fail('La fecha de pago del REP de proveedor no coincide con el pago de LibreCarga.');
    }
    if (!p.source.startsWith('supplier:') && p.data.paymentOn && (d.fechaPago || c.fechaPago) !== p.data.paymentOn) {
      fail('La fecha de pago del REP emitido no coincide con el cobro de LibreCarga.');
    }
    const paymentCurrency = d.pagoMoneda || c.moneda;
    if (d.equivalenciaDrInvalida || d.saldoInsolutoInconsistente || paymentCurrency !== p.data.currency) {
      fail('El desglose del REP contiene saldos o divisas incompatibles con el movimiento.');
    }
    if (Math.abs(currencyRate(paymentCurrency, d.pagoTipoCambio ?? c.tipoCambio) - rate) > 0.0001) {
      fail('El tipo de cambio del pago del REP no coincide con el del origen.');
    }
    const drCurrency = d.monedaDr || paymentCurrency;
    const invoice = invoices?.find(doc => doc.companyId === p.company_id &&
      doc.uuid.toUpperCase() === d.idDocumento.toUpperCase());
    if (invoices && (!invoice || invoice.moneda !== drCurrency || invoice.libreCargaReversed ||
      invoice.statusSat !== 'VIGENTE' || invoice.tipoCambioInvalido)) {
      fail('Revisa la moneda y vigencia de la factura aplicada en el REP.');
    }
    // EquivalenciaDR puede ser fraccionaria. La paridad documental sí expresa pesos por unidad.
    if (invoice) currencyRate(invoice.moneda, invoice.tipoCambio);
    const prefix = d.idDocumento.toUpperCase() + ':';
    const key = prefix + d.numParcialidad;
    if (d.numParcialidad != null) {
      if (!Number.isSafeInteger(d.numParcialidad) || d.numParcialidad < 1 || partials.has(key)) {
        fail('El REP repite una parcialidad o indica un número inválido.');
      }
      const previous = partials.get(prefix + (d.numParcialidad - 1));
      const next = partials.get(prefix + (d.numParcialidad + 1));
      if ((previous?.impSaldoInsoluto != null && d.impSaldoAnt != null &&
        amountCents(previous.impSaldoInsoluto) !== amountCents(d.impSaldoAnt)) ||
        (next?.impSaldoAnt != null && d.impSaldoInsoluto != null &&
        amountCents(next.impSaldoAnt) !== amountCents(d.impSaldoInsoluto))) {
        fail('El saldo final y el inicial de las parcialidades consecutivas del REP no coinciden.');
      }
      partials.set(key, d);
    }
    if (d.impSaldoAnt != null && d.impSaldoInsoluto != null &&
      (d.impSaldoInsoluto < 0 || amountCents(d.impSaldoAnt) - amountCents(d.impPagado) !== amountCents(d.impSaldoInsoluto))) {
      fail('Los saldos de la parcialidad del REP no concilian al centavo.');
    }
    add(reported, drCurrency + ':' + d.idDocumento, amountCents(d.impPagado));
    const accumulated = reported.get((drCurrency + ':' + d.idDocumento).toUpperCase()) ?? 0;
    if (invoice && Math.max(accumulated, amountCents(d.impSaldoAnt ?? 0)) > amountCents(invoice.total)) {
      fail('El saldo o los pagos del REP exceden el total de la factura.');
    }
    add(actual, d.idDocumento, drCurrency === paymentCurrency
      ? amountCents(d.impPagado)
      : paymentCents(d.impPagado, d.equivalenciaDr));
  }
  if (
    actual.size !== expected.size || [...expected].some(([key, value]) => actual.get(key) !== value) ||
    (applied.size > 0 && (applied.size !== reported.size ||
      [...applied].some(([key, value]) => reported.get(key) !== value))) ||
    [...actual.values()].reduce((s, v) => s + v, 0) !== amountCents(p.data.amount)
  ) fail('Las facturas e importes del REP no concilian al centavo con el movimiento completo.');
}
