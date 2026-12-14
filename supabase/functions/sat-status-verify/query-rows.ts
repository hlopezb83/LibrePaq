import { optionalText, queryRows, rowId } from '../_shared/query-rows.ts';
import type { ExistingCfdiRow } from './verify-helpers.ts';

export function existingInvoices(input: unknown): ExistingCfdiRow[] {
  return queryRows(input).map(row => {
    const foreign = row.is_foreign_no_cfdi;
    if (foreign != null && typeof foreign !== 'boolean' && foreign !== 0 && foreign !== 1) {
      throw Error('Indicador de comprobante sin XML inválido.');
    }
    return {
      id: rowId(row.id), uuid: rowId(row.uuid), status_sat: optionalText(row.status_sat),
      poliza_id: optionalText(row.poliza_id), emisor_rfc: optionalText(row.emisor_rfc),
      receptor_rfc: optionalText(row.receptor_rfc), xml_raw: optionalText(row.xml_raw),
      total: typeof row.total === 'number' ? row.total : optionalText(row.total),
      tipo_comprobante: optionalText(row.tipo_comprobante), fecha: optionalText(row.fecha),
      fecha_pago: optionalText(row.fecha_pago), is_foreign_no_cfdi: foreign,
      validacion_efos: optionalText(row.validacion_efos), es_cancelable: optionalText(row.es_cancelable),
      estatus_cancelacion: optionalText(row.estatus_cancelacion),
    };
  });
}
