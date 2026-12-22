import { thirdPartyPercentage } from '../../shared/third-party-percentage';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CompanyBackupBundle } from '../../shared/types';
import { chunkArray } from './supabase-pagination';

export type UpsertRow = Record<string, unknown>;

export async function assertTableUpsert(
  client: SupabaseClient,
  table: string,
  data: UpsertRow | UpsertRow[],
  opts?: { onConflict?: string }
): Promise<void> {
  const { error } = await client.from(table).upsert(data, opts);
  if (error) throw new Error(`[Restore ${table}] Error: ${error.message}`);
}

export async function restoreFiscalRecords(client: SupabaseClient, companyId: string, bundle: CompanyBackupBundle): Promise<void> {

  if (Array.isArray(bundle.cfdis) && bundle.cfdis.length > 0) {
    const cfdisToUpsert = bundle.cfdis.map((c) => ({
      id: c.id,
      company_id: companyId,
      uuid: c.uuid,
      fecha: c.fecha,
      fecha_pago: c.fechaPago || null,
      tipo_comprobante: c.tipoComprobante,
      direction: c.direction,
      serie: c.serie || '',
      folio: c.folio || '',
      emisor_rfc: c.emisorRfc,
      emisor_nombre: c.emisorNombre,
      receptor_rfc: c.receptorRfc,
      receptor_nombre: c.receptorNombre,
      concepto_principal: c.conceptoPrincipal,
      clave_prod_serv: c.claveProdServ || '01010101',
      moneda: c.moneda || 'MXN',
      tipo_cambio: Number(c.tipoCambio || 1),
      subtotal: Number(c.subtotal || 0),
      descuento: Number(c.descuento || 0),
      iva_trasladado: Number(c.ivaTrasladado || 0),
      isr_retenido: Number(c.isrRetenido || 0),
      iva_retenido: Number(c.ivaRetenido || 0),
      total: Number(c.total || 0),
      metodo_pago: c.metodoPago || 'PUE',
      forma_pago: c.formaPago || '03',
      uso_cfdi: c.usoCfdi || 'G03',
      uuid_relacionado: c.uuidRelacionado || null,
      status_sat: c.statusSat || 'VIGENTE',
      validacion_efos: c.validacionEfos ?? null,
      es_cancelable: c.esCancelable ?? null,
      estatus_cancelacion: c.estatusCancelacion ?? null,
      poliza_id: c.polizaId || null,
      deductible_pct: Math.max(0, Math.min(100, Math.round(Number(c.deductiblePct ?? 100)))),
      is_foreign_no_cfdi: Boolean(c.isForeignNoCfdi ?? false),
      tax_breakdown: c.taxBreakdown ?? null,
      related_docs: c.relatedDocs ?? null,
      tipo_cambio_invalido: c.tipoCambioInvalido ?? false,
      art5_iva_classification: c.art5IvaClassification ?? null,
      exportacion: c.exportacion ?? null,
      informacion_global: c.informacionGlobal ?? null,
      carta_porte: c.cartaPorte ?? null,
      xml_raw: c.xmlRaw || '',
      created_at: c.createdAt || c.fecha || new Date().toISOString()
    }));
    for (const chunk of chunkArray(cfdisToUpsert, 100)) {
      await assertTableUpsert(client, 'cfdi_documents', chunk, { onConflict: 'id' });
    }
  }

  if (Array.isArray(bundle.fixedAssets) && bundle.fixedAssets.length > 0) {
    const faToUpsert = bundle.fixedAssets.map((fa) => ({
      id: fa.id,
      company_id: companyId,
      codigo: fa.codigo,
      nombre: fa.nombre,
      categoria: fa.categoria,
      fecha_adquisicion: fa.fechaAdquisicion,
      cfdi_uuid: fa.cfdiUuid || null,
      monto_original_inversion: Number(fa.montoOriginalInversion || 0),
      tasa_anual_pct: Number(fa.tasaAnualPct || 0),
      meses_depreciados_previos: Number(fa.mesesDepreciadosPrevios || 0),
      inpc_adquisicion: Number(fa.inpcAdquisicion || 1),
      inpc_medio_periodo: Number(fa.inpcMedioPeriodo || 1),
      cuenta_activo_code: fa.cuentaActivoCode || '',
      cuenta_dep_acum_code: fa.cuentaDepAcumCode || '',
      cuenta_gasto_dep_code: fa.cuentaGastoDepCode || '',
      estatus: fa.estatus || 'ACTIVO',
      fecha_baja: fa.fechaBaja || null,
      precio_venta: fa.precioVenta ?? null,
      baja_poliza_id: fa.bajaPolizaId || null,
      vehicle_cap_type: fa.vehicleCapType || null,
      created_at: fa.createdAt || new Date().toISOString()
    }));
    for (const chunk of chunkArray(faToUpsert, 100)) {
      await assertTableUpsert(client, 'fixed_assets', chunk, { onConflict: 'id' });
    }
  }

  if (Array.isArray(bundle.thirdParties) && bundle.thirdParties.length > 0) {
    const tpToUpsert = bundle.thirdParties.map((tp) => {
      const ext: typeof tp & { estatus69b?: string } = tp;
      const estatus = (tp.estatus69B || ext.estatus69b || 'LIMPIO') as string;
      const deductiblePct = thirdPartyPercentage(ext.deductiblePct);
      const cleanPais = tp.pais?.trim().toUpperCase() || null;
      const regionFronteriza = String(tp.regionFronteriza ?? 'NORTE').toUpperCase() === 'SUR' ? 'SUR' : 'NORTE';
      return {
        id: tp.id,
        company_id: companyId,
        rfc: tp.rfc,
        nombre: tp.nombre,
        rol: tp.rol || 'PROVEEDOR',
        cuenta_operacion_code: tp.cuentaOperacionCode,
        cuenta_contrapartida_code: tp.cuentaContrapartidaCode,
        tipo_tercero_diot: tp.tipoTerceroDiot || '04',
        tipo_operacion_diot: tp.tipoOperacionDiot || '85',
        tasa_iva_default: Number(tp.tasaIvaDefault ?? 16),
        deductible_pct: deductiblePct,
        estatus_69b: estatus,
        id_fiscal: tp.idFiscal?.trim() || null,
        pais: cleanPais,
        jurisdiccion_fiscal: cleanPais === 'ZZZ' ? (tp.jurisdiccionFiscal?.trim() || null) : null,
        art5_iva_classification: tp.art5IvaClassification ?? null,
        region_fronteriza: regionFronteriza
      };
    });
    for (const chunk of chunkArray(tpToUpsert, 100)) {
      await assertTableUpsert(client, 'third_parties', chunk, { onConflict: 'id' });
    }
  }

}
