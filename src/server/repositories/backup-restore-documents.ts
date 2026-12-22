import { thirdPartyPercentage } from '../../shared/third-party-percentage';
import { db } from '../connection';
import type { CfdiDocument, CompanyBackupBundle } from '../../shared/types';
import { assertNoCrossTenantRowId } from './backup-restore-guards';

export function restoreSqliteCfdis(companyId: string, cfdis: CfdiDocument[]): void {
  const insertCfdi = db.prepare(`
    INSERT OR REPLACE INTO cfdi_documents (
      id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio,
      emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre,
      concepto_principal, clave_prod_serv, moneda, tipo_cambio,
      subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total,
      metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat,
      validacion_efos, es_cancelable, estatus_cancelacion, poliza_id,
      deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs, xml_raw, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of cfdis) {
    assertNoCrossTenantRowId('cfdi_documents', c.id, companyId);
    insertCfdi.run(
      c.id,
      companyId,
      c.uuid,
      c.fecha,
      c.fechaPago || null,
      c.tipoComprobante,
      c.direction,
      c.serie || '',
      c.folio || '',
      c.emisorRfc,
      c.emisorNombre,
      c.receptorRfc,
      c.receptorNombre,
      c.conceptoPrincipal,
      c.claveProdServ || '01010101',
      c.moneda || 'MXN',
      c.tipoCambio || 1,
      c.subtotal || 0,
      c.descuento || 0,
      c.ivaTrasladado || 0,
      c.isrRetenido || 0,
      c.ivaRetenido || 0,
      c.total || 0,
      c.metodoPago || 'PUE',
      c.formaPago || '03',
      c.usoCfdi || 'G03',
      c.uuidRelacionado || null,
      c.statusSat || 'VIGENTE',
      c.validacionEfos ?? null,
      c.esCancelable ?? null,
      c.estatusCancelacion ?? null,
      c.polizaId || null,
      Math.max(0, Math.min(100, Math.round(Number(c.deductiblePct ?? 100)))),
      c.isForeignNoCfdi ? 1 : 0,
      c.taxBreakdown ? JSON.stringify(c.taxBreakdown) : null,
      c.relatedDocs ? JSON.stringify(c.relatedDocs) : null,
      c.xmlRaw || '',
      c.createdAt || c.fecha
    );
  }
}

export function restoreSqliteThirdPartiesAndBank(
  companyId: string,
  bundle: CompanyBackupBundle
): void {
  if (Array.isArray(bundle.thirdParties) && bundle.thirdParties.length > 0) {
    const insertTp = db.prepare(`
      INSERT OR REPLACE INTO third_parties (
        id, company_id, rfc, nombre, rol, cuenta_operacion_code, cuenta_contrapartida_code,
        tipo_tercero_diot, tipo_operacion_diot, tasa_iva_default, deductible_pct, estatus_69b,
        id_fiscal, pais, jurisdiccion_fiscal, region_fronteriza, art5_iva_classification, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const tp of bundle.thirdParties) {
      assertNoCrossTenantRowId('third_parties', tp.id, companyId);
      const legacyStatus = 'estatus69b' in tp && typeof tp.estatus69b === 'string' ? tp.estatus69b : '';
      const deductiblePct = thirdPartyPercentage(tp.deductiblePct);
      const cleanPais = tp.pais?.trim().toUpperCase() || null;
      const region = String(tp.regionFronteriza ?? 'NORTE').toUpperCase() === 'SUR' ? 'SUR' : 'NORTE';
      insertTp.run(
        tp.id,
        companyId,
        tp.rfc,
        tp.nombre,
        tp.rol || 'PROVEEDOR',
        tp.cuentaOperacionCode,
        tp.cuentaContrapartidaCode,
        tp.tipoTerceroDiot || '04',
        tp.tipoOperacionDiot || '85',
        tp.tasaIvaDefault ?? 16,
        deductiblePct,
        tp.estatus69B || legacyStatus || 'LIMPIO',
        tp.idFiscal?.trim() || null,
        cleanPais,
        cleanPais === 'ZZZ' ? (tp.jurisdiccionFiscal?.trim() || null) : null,
        region,
        tp.art5IvaClassification ?? null,
        tp.updatedAt || new Date().toISOString()
      );
    }
  }

  if (Array.isArray(bundle.bankStatementLines) && bundle.bankStatementLines.length > 0) {
    const insertBsl = db.prepare(`
      INSERT OR REPLACE INTO bank_statement_lines (
        id, company_id, account_id, fecha, ejercicio, periodo, referencia, descripcion,
        cargo_banco, abono_banco, matched_movement_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const b of bundle.bankStatementLines) {
      assertNoCrossTenantRowId('bank_statement_lines', b.id, companyId);
      insertBsl.run(
        b.id, companyId, b.accountId, b.fecha, b.ejercicio || bundle.company.currentYear,
        b.periodo || bundle.company.currentPeriod, b.referencia || '', b.descripcion || '',
        b.cargoBanco || 0, b.abonoBanco || 0, b.matchedMovementId || null
      );
    }
  }
}
