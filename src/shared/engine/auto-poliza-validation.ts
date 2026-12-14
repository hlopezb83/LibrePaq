import type { Account, CfdiDocument } from '../types';
import { assertAccountingInvariant, toCents } from './invariants-and-math';

export function validatePostingDocument(cfdi: CfdiDocument, accounts: readonly Account[]): void {
  assertAccountingInvariant(
    Boolean(cfdi && cfdi.uuid),
    'INVALID_CFDI',
    'El comprobante CFDI es inválido o carece de UUID.'
  );
  assertAccountingInvariant(
    cfdi.statusSat !== 'CANCELADO',
    'CFDI_CANCELADO',
    'No es posible contabilizar un CFDI con estatus CANCELADO ante el SAT.'
  );
  assertAccountingInvariant(
    cfdi.tipoComprobante !== 'T',
    'CFDI_TRASLADO',
    'Los CFDI de Traslado (Tipo T / Carta Porte) tienen importe cero y no generan asiento contable.'
  );
  const headerMoneda = (cfdi.moneda || 'MXN').trim().toUpperCase();
  const hasInvalidForeignTc =
    headerMoneda !== 'MXN' &&
    headerMoneda !== 'XXX' &&
    (!Number.isFinite(Number(cfdi.tipoCambio)) || Number(cfdi.tipoCambio) <= 0);
  assertAccountingInvariant(
    cfdi.tipoCambioInvalido !== true && !hasInvalidForeignTc,
    'INVALID_EXCHANGE_RATE',
    `El CFDI ${cfdi.uuid} tiene un tipo de cambio o equivalencia cambiaria inválida (${cfdi.moneda} / TC: ${cfdi.tipoCambio}).`
  );
  assertAccountingInvariant(
    cfdi.tipoComprobante === 'P' || toCents(cfdi.descuento) <= toCents(cfdi.subtotal),
    'INVALID_CFDI_DISCOUNT',
    `El descuento del CFDI ${cfdi.uuid} (${cfdi.descuento}) no puede exceder el subtotal (${cfdi.subtotal}).`
  );
  assertAccountingInvariant(
    accounts.length > 0,
    'EMPTY_ACCOUNTS',
    'No existen cuentas en el catálogo para generar la póliza.'
  );
}
