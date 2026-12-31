import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { getSqliteDepreciationHistoryMap, type DepreciationHistoryLookup }
  from '../src/server/repositories/fixed-assets-history.repo';
import { getInventoryPeriodRepo } from '../src/server/repositories/inventory.repo';
import { account, withBooks } from './repositorios-escenarios';
import { exportCompanyBackupBundle, restoreCompanyBackupBundle } from '../src/server/repositories/backup-restore.repo';
import { createBusinessSegmentRepo, createPolizaTemplateRepo, updateBusinessSegmentRepo }
  from '../src/server/repositories/segments-templates.repo';
import { createFixedAssetRecord, updateFixedAssetRecord, getFixedAssetsResponse, upsertCustomInpcEntrySqlite,
  generateMonthlyDepreciationPoliza, revertDepreciationForPolizaRepo } from '../src/server/repositories/fixed-assets.repo';
import { upsertFiscalLossRepo } from '../src/server/repositories/annual-tax.repo';

test('El respaldo conserva segmentos, plantillas, INPC y pérdidas al volver a la empresa de origen', () => {
  withBooks(company => {
    const companyId = company.id;
    const segment = createBusinessSegmentRepo({ companyId, code: 'mar', name: 'Marítimo' });
    withBooks(other => {
      expect(updateBusinessSegmentRepo(segment.id, other.id, { code: 'ter', name: 'Terrestre' })).toBeNull();
    });
    const updated = updateBusinessSegmentRepo(segment.id, companyId, { code: 'mar', name: 'Flete marítimo' });
    expect(updated?.code).toBe('MAR');
    const movementsJson = [{ accountCode: account(company,'102').code, cargoFixed: 551.09 },
      { accountCode: account(company,'401').code, abonoFixed: 551.09 }];
    createPolizaTemplateRepo({ companyId, name: 'Fletes', tipo: 'DIARIO', conceptoDefault: 'Servicio', movementsJson });
    upsertCustomInpcEntrySqlite({ companyId, year: 2026, month: 3, inpcValue: 138.246 });
    upsertFiscalLossRepo(companyId, { lossYear: 2024, originalAmount: 200.75, appliedAmount: 30, remainingAmount: 170.75 });
    const original = exportCompanyBackupBundle(companyId);
    expect(original.businessSegments).toHaveLength(1);
    expect(original.polizaTemplates?.[0]?.movementsJson).toEqual(movementsJson);
    expect(original.customInpcEntries?.[0]?.inpcValue).toBe(138.246);
    expect(original.fiscalLossCarryforwards?.[0]?.remainingAmount).toBe(170.75);
    restoreCompanyBackupBundle(original);
    const after = exportCompanyBackupBundle(companyId);
    for (const key of ['businessSegments','polizaTemplates','customInpcEntries','fiscalLossCarryforwards'] as const)
      expect(after[key]).toEqual(original[key]);
  });
});

test('Dos restauraciones conservan el corte bancario, nómina y personalización sin duplicar filas', () => {
  withBooks(company => {
    const companyId = company.id;
    const bundle = exportCompanyBackupBundle(companyId);
    const period = { companyId, ejercicio: 2026, periodo: 10 };
    bundle.bankReconciliationClosures = [{ ...period, id: 'saldo-' + companyId,
      accountId: account(company, '102').id, saldoBancoCierre: 19.02 }];
    bundle.payrollPeriodSettings = [{ ...period, stateCode: 'JAL', isnRate: 3, imssPatronal: 901.01, rcv: 51, infonavit: 10 }];
    bundle.deliverableBranding = [{
      id: 'firma-' + companyId, scopeKey: 'comp_' + companyId, companyId, firmName: 'Despacho de prueba',
      preparerName: 'Contador', auditorName: 'Auditor', auditorCedula: '', legalRepName: 'Cliente',
      legalRepTitle: 'Representante', issuanceCity: 'Guadalajara', notesText: 'Datos de prueba',
    }];
    restoreCompanyBackupBundle(bundle);
    restoreCompanyBackupBundle(bundle);
    const after = exportCompanyBackupBundle(companyId);
    expect(after.bankReconciliationClosures).toMatchObject(bundle.bankReconciliationClosures);
    expect(after.payrollPeriodSettings).toMatchObject(bundle.payrollPeriodSettings);
    expect(after.deliverableBranding).toMatchObject(bundle.deliverableBranding);
  });
});

test('El alta y los cambios de meses conservan el estado contable del activo en SQLite', () => {
  withBooks(({ id }) => {
    const [activo] = createFixedAssetRecord(id, {
      codigo: 'EQ-40', nombre: 'Equipo', categoria: 'COMPUTO_30', fechaAdquisicion: '2023-01-01',
      montoOriginalInversion: 12500.01, tasaAnualPct: 30, mesesDepreciadosPrevios: 40
    }).assets;
    expect(activo?.estatus).toBe('TOTALMENTE_DEPRECIADO');
    const estado = (meses: number, estatus?: 'ACTIVO' | 'BAJA') =>
      updateFixedAssetRecord(activo!.id, { mesesDepreciadosPrevios: meses, estatus })?.assets[0]?.estatus;
    expect(estado(39)).toBe('ACTIVO');
    expect(estado(40)).toBe('TOTALMENTE_DEPRECIADO');
    expect(estado(40, 'BAJA')).toBe('BAJA');
    expect(estado(39)).toBe('BAJA');
    expect(estado(40, 'ACTIVO')).toBe('ACTIVO');
  });
});

test('Edición y reversión de depreciación actualizan sólo el activo correspondiente', () => {
  withBooks(company => {
    const created = createFixedAssetRecord(company.id, {
      codigo: 'EQ-12', nombre: 'Equipo', categoria: 'COMPUTO_30', fechaAdquisicion: '2026-09-01',
      montoOriginalInversion: 10000, tasaAnualPct: 30,
    });
    const asset = created.assets[0]!;
    const updated = updateFixedAssetRecord(asset.id, { nombre: 'Equipo actualizado', montoOriginalInversion: 12000 });
    expect(updated?.assets[0]).toMatchObject({ nombre: 'Equipo actualizado', montoOriginalInversion: 12000 });
    const poliza = generateMonthlyDepreciationPoliza(company.id, 2026, 10);
    expect(poliza.movements.reduce((sum, m) => sum + Math.round(100 * m.cargo), 0)).toBe(30000);
    expect(getFixedAssetsResponse(company.id).assets[0]?.mesesDepreciadosPrevios).toBe(1);
    const history = (): DepreciationHistoryLookup => getSqliteDepreciationHistoryMap(company.id, [asset], 2026, 10);
    expect(history().depreciatedAssetIdsInPeriod.has(asset.id)).toBe(true);
    revertDepreciationForPolizaRepo(company.id, poliza);
    expect(history().depreciatedAssetIdsInPeriod.has(asset.id)).toBe(false);
    expect(getFixedAssetsResponse(company.id).assets[0]?.mesesDepreciadosPrevios).toBe(0);
  });
});

test('El respaldo distingue cero de un porcentaje vacío y conserva bajas de activos sin importe de venta', () => {
  withBooks(({ id }) => {
    db.prepare(`INSERT INTO third_parties (id, company_id, rfc, nombre, cuenta_operacion_code,
      cuenta_contrapartida_code, region_fronteriza, deductible_pct, updated_at)
      VALUES ('tercero-' || ?, ?, 'FIR151222RF5', 'Empresa', '601', '201', 'sur', 0, '2026-10-01')`).run(id, id);
    db.prepare(`INSERT INTO fixed_assets (id, company_id, codigo, nombre, categoria, fecha_adquisicion,
      monto_original_inversion, tasa_anual_pct, created_at, fecha_baja, precio_venta, baja_poliza_id, vehicle_cap_type)
      VALUES ('activo-' || ?, ?, 'A1', 'Equipo', 'COMPUTO_30', '2025-01-01', 300, 30, '2025-01-01', '2026-10-01', 0, '', '')`).run(id, id);
    const exportar = () => exportCompanyBackupBundle(id);
    const data = exportar();
    expect(data.thirdParties[0]).toMatchObject({ deductiblePct: 0, regionFronteriza: 'SUR' });
    expect(data.fixedAssets[0]).toMatchObject({ fechaBaja: '2026-10-01', precioVenta: 0, bajaPolizaId: null, vehicleCapType: null });
    db.prepare("UPDATE third_parties SET deductible_pct = '' WHERE company_id = ?").run(id);
    expect(exportar).toThrow('Falta el porcentaje deducible del tercero.');
  });
});

test('El inventario usa el periodo de la empresa cuando no hay un periodo de consulta', () => {
  withBooks(company => {
    expect(getInventoryPeriodRepo(company.id)).toMatchObject({ ejercicio: 2026, periodo: 10 });
  });
});

test('El corte de activos separa meses previos, pólizas ausentes y el periodo de cierre', () => {
  withBooks(({ id }) => {
    const asset = createFixedAssetRecord(id, {
      codigo: 'DEP-CORTE', nombre: 'Equipo', categoria: 'COMPUTO_30', fechaAdquisicion: '2024-01-01',
      montoOriginalInversion: 12000, tasaAnualPct: 30
    }).assets[0]!;
    const entry = db.prepare(`INSERT INTO fixed_asset_depreciation_entries
      (id, company_id, asset_id, ejercicio, periodo, poliza_id) VALUES (?, ?, ?, ?, ?, ?)`);
    for (const [year, month] of [[2025, 12], [2026, 9], [2026, 10], [2026, 12], [2026, 13], [2027, 1]] as const) {
      entry.run(crypto.randomUUID(), id, asset.id, year, month, month === 10 ? 'ausente' : null);
    }
    const assets = [{ id: asset.id, mesesDepreciadosPrevios: 8 }, { id: 'sin-historia', mesesDepreciadosPrevios: 3.5 }];
    for (const [period, months, posted] of [[9, 5, true], [10, 5, false], [12, 6, true], [13, 6, true]] as const) {
      const history = getSqliteDepreciationHistoryMap(id, assets, 2026, period);
      expect([...history.mesesAlCorteByAssetId]).toEqual([[asset.id, months], ['sin-historia', 3]]);
      expect([...history.depreciatedAssetIdsInPeriod]).toEqual(posted ? [asset.id] : []);
    }
  });
});
