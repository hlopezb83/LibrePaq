import type { PolizaType } from '../../shared/types';
import { checkRepApplications } from './rep';
import { clearingConflict, incompatibleClearing } from './enlace';
import { mxnCents } from './moneda';
import { buildAutoPolizaPlan } from '../../shared/engine/auto-poliza.engine';
import { assertRelatedCfdiAllowedForPoliza } from '../../shared/engine/auto-poliza-related-guard';
import { isNonCashCreditNote } from '../../shared/engine/auto-poliza-helpers';
import { amountCents, category, currencyRate, effectiveAccount, fail, trade } from './cuentas';
import { allocate } from './distribucion';
import type { Movement, PlanContext, Proposal } from './types';

export function documentDirection(p: Proposal) {
  return p.kind === 'purchase' || p.kind === 'purchase_credit' ||
      (p.kind === 'rep' && p.source.startsWith('supplier:'))
    ? 'RECIBIDO'
    : 'EMITIDO';
}
export function documentMovements(
  p: Proposal,
  ctx: PlanContext,
): { movements: Movement[]; tipo: PolizaType } {
  const c = ctx.cfdi ?? fail('Falta el XML timbrado o el comprobante correspondiente en la bóveda.');
  const supplier = documentDirection(p) === 'RECIBIDO';
  if (
    !ctx.companyRfc || c.companyId !== p.company_id || c.direction !== documentDirection(p) ||
    (supplier ? c.receptorRfc : c.emisorRfc).toUpperCase() !== ctx.companyRfc.toUpperCase()
  ) fail('El RFC o el sentido del comprobante no corresponde a esta empresa.');
  const tipo = p.kind === 'rep' ? 'P' : p.kind.endsWith('_credit') ? 'E' : 'I';
  if (c.tipoComprobante !== tipo && !(tipo === 'I' && c.tipoComprobante === 'T')) {
    fail('El tipo de CFDI no corresponde a este evento.');
  }
  if (c.statusSat === 'CANCELADO' || c.tipoCambioInvalido) {
    fail('El CFDI está cancelado o carece de tipo de cambio válido.');
  }
  const declaredMethod = p.data.method?.trim().toUpperCase();
  if (tipo === 'I' && declaredMethod && declaredMethod !== c.metodoPago) {
    fail('El método de pago PUE o PPD del CFDI difiere de la factura de origen.');
  }
  // En Pagos 2.0 el atributo MontoTotalPagos de Totales siempre está expresado en pesos.
  const repEnPesos = tipo === 'P' && c.moneda === 'MXN' && p.data.currency !== 'MXN';
  const rate = currencyRate(p.data.currency, p.data.rate);
  const importeEsperadoCentavos = repEnPesos
    ? mxnCents(p.data.amount, rate)
    : amountCents(p.data.amount);
  if (
    (!repEnPesos && c.moneda !== p.data.currency) || amountCents(c.total) !== importeEsperadoCentavos
  ) {
    fail('El importe o la moneda del CFDI difiere del origen.');
  }
  if (c.moneda !== 'MXN' && Math.abs(currencyRate(c.moneda, c.tipoCambio) - rate) > 0.0001) {
    fail('Los tipos de cambio del CFDI y del origen difieren.');
  }
  if (p.data.uuid && c.uuid.toUpperCase() !== p.data.uuid.toUpperCase()) {
    fail('El UUID del comprobante difiere del evento.');
  }
  if (p.data.rfc && (supplier ? c.emisorRfc : c.receptorRfc).toUpperCase() !== p.data.rfc.toUpperCase()) {
    fail('El RFC de la contraparte difiere del comprobante.');
  }
  if (c.tipoComprobante === 'T') {
    if (amountCents(c.total) !== 0 || amountCents(p.data.amount) !== 0) {
      fail('Un traslado debe tener importe cero.');
    }
    return { movements: [], tipo: 'DIARIO' };
  }
  if (!(tipo === 'P' && supplier) && c.fecha.slice(0, 10) !== p.data.date) {
    fail('La fecha fiscal difiere de la fecha del documento de origen.');
  }
  const related = new Set(
    [c.uuidRelacionado, ...(c.relatedDocs ?? []).map((d) => d.idDocumento)].filter(Boolean).map((s) =>
      s!.toUpperCase()
    ),
  );
  if (p.data.replacesUuid && !related.has(p.data.replacesUuid.toUpperCase())) {
    fail('El CFDI no acredita el UUID sustituido.');
  }
  if (p.data.relatedUuid && !related.has(p.data.relatedUuid.toUpperCase())) {
    fail('El comprobante no corresponde a la factura relacionada.');
  }
  if (tipo === 'P' || tipo === 'E') {
    if (!related.size) fail('Se requiere la factura relacionada en la bóveda.');
    if (
      ctx.documents.some((d) =>
        related.has(d.uuid.toUpperCase()) &&
        (d.direction !== c.direction || d.tipoComprobante !== 'I' || d.statusSat === 'CANCELADO')
      )
    ) fail('Una factura relacionada está cancelada o tiene otro sentido fiscal.');
    if (
      [...related].some((uuid) =>
        !ctx.documents.some((d) => d.companyId === ctx.companyId && d.uuid.toUpperCase() === uuid)
      )
    ) fail('Falta una factura relacionada en la bóveda.');
  }
  if (tipo === 'P') {
    if (
      ctx.documents.some((d) =>
        related.has(d.uuid.toUpperCase()) &&
        (d.metodoPago !== 'PPD' || d.emisorRfc.toUpperCase() !== c.emisorRfc.toUpperCase() ||
          d.receptorRfc.toUpperCase() !== c.receptorRfc.toUpperCase())
      )
    ) {
      fail('El REP debe corresponder a facturas PPD de los mismos emisor y receptor.');
    }
    if (ctx.options.repUuid && c.uuid.toUpperCase() !== ctx.options.repUuid.toUpperCase()) {
      fail('El REP seleccionado no corresponde al comprobante de la bóveda.');
    }
    checkRepApplications(c, p, ctx.documents);
  }
  assertRelatedCfdiAllowedForPoliza(c, ctx.overrides);
  const enEfectivo = tipo === 'P' ||
    (tipo === 'E' ? !isNonCashCreditNote(c, ctx.overrides) : c.metodoPago === 'PUE');
  const tercero = trade(ctx, p, supplier);
  const key = supplier ? 'clearing:payment' : 'clearing:receipt';
  const contra = enEfectivo ? effectiveAccount(ctx, key) : tercero;
  if (enEfectivo && tipo !== 'P' && clearingConflict(ctx.companyId, key, contra, ctx.mappings)) {
    fail(incompatibleClearing);
  }
  const oper = tipo === 'P' ? tercero : category(ctx, p, supplier ? 'cost' : 'revenue');
  if (new Set([oper.id, contra.id]).size < 2) fail('Operación y contrapartida deben usar cuentas distintas.');
  const plan = buildAutoPolizaPlan(c, ctx.accounts, {
    ...ctx.overrides,
    repFiscalOnly: tipo === 'P',
    operationAccountCode: oper.code,
    counterAccountCode: contra.code,
  });
  if (tipo === 'P' && plan.movements.length === 0) return { movements: [], tipo: 'DIARIO' };
  if (!plan.isBalanced) fail('La propuesta calculada por el motor contable está descuadrada.');
  const rows: Movement[] = plan.movements.map((m) => ({
    ...m,
    cfdiUuid: c.uuid,
    ...(m.cargoMe || m.abonoMe ? { monedaOrigen: c.moneda } : {}),
  }));
  if (tipo === 'P') return { movements: rows, tipo: 'DIARIO' };
  return {
    movements: rows.flatMap((m) => m.accountId === oper.id ? allocate(m, p, ctx) : [m]),
    tipo: plan.polizaType,
  };
}
