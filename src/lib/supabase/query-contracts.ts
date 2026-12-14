import { z } from 'zod';

const id = z.string().min(1);
const text = z.string().nullish();
const amount = z.number().nullish();
const count = z.int().nonnegative();
const period = z.object({ ejercicio: z.int(), periodo: z.int().min(1).max(13) });
export const periods = z.array(period);
export const lockStates = z.array(period.extend({ is_locked: z.boolean() }));
export const assetHistory = z.array(period.extend({ asset_id: id }));
export const cfdiFiles = z.array(z.object({ id, xml_raw: text }));
export const polizaLabels = z.array(z.object({ id, tipo: z.string().optional(), folio: z.number().optional() }));
export const polizaLinks = z.array(z.object({ id: text, poliza_id: text, cfdi_uuid: text, uuid: text }));

export const relatedInvoices = z.array(z.object({
  uuid: id, status_sat: text, moneda: text, tipo_cambio: amount, metodo_pago: text, subtotal: amount,
  descuento: amount, iva_trasladado: amount, isr_retenido: amount, iva_retenido: amount, total: amount,
  concepto_principal: text, clave_prod_serv: text, emisor_nombre: text, uso_cfdi: text,
  deductible_pct: amount, xml_raw: text,
}));

export const thirdParties = z.array(z.object({
  rfc: text, nombre: text, id_fiscal: text, rol: z.enum(['CLIENTE', 'PROVEEDOR', 'AMBOS']).nullish(),
  cuenta_operacion_code: text, cuenta_contrapartida_code: text,
  estatus_69b: z.enum(['LIMPIO', 'PRESUNTO_EFOS', 'DEFINITIVO_EFOS', 'DESVIRTUADO']).nullish(),
}));

export const monitorSummaries = z.array(z.object({
  company_id: id, pending_cfdis_count: count, month_cfdis_count: count, efos_alerts_count: count,
  pending_bank_lines_count: count, period_locked: z.boolean(), has_saved_tax_params: z.boolean(),
  fiel_valid_to: z.string().nullable(), has_fiel: z.boolean(),
}));
