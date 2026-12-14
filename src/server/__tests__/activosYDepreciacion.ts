import { expect, test } from 'bun:test';
import { createFixedAssetRecord, deleteFixedAssetRecord, generateMonthlyDepreciationPoliza, getFixedAssetsResponse } from '../repositories/fixed-assets.repo';

export function probarActivosYDepreciacion(escenario: () => {
  testCompanyId: string;
}) {
  test('createFixedAssetRecord creates asset and calculates accounting and fiscal depreciation', () => {
    const { testCompanyId } = escenario();
    const res = createFixedAssetRecord(testCompanyId, {
      codigo: 'AF-COMP-10',
      nombre: 'Servidor Dell PowerEdge R660',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-01-15',
      montoOriginalInversion: 120000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 9,
      inpcAdquisicion: 130.0,
      inpcMedioPeriodo: 136.5,
      cuentaActivoCode: '156-01-001',
      cuentaDepAcumCode: '171-01-001',
      cuentaGastoDepCode: '601-01-006'
    });

    expect(res.assets).toHaveLength(1);
    const asset = res.assets[0]!;
    expect(asset.montoOriginalInversion).toBe(120000);
    // 120,000 * 30% / 12 = 3,000 mensual contable
    expect(asset.depreciacionMensualContable).toBe(3000);
    // 3,000 * (136.5 / 130) = 3,150 fiscal
    expect(asset.depreciacionMensualFiscalActualizada).toBe(3150);
    expect(res.totals.totalMoi).toBe(120000);
  });

  test('generateMonthlyDepreciationPoliza generates balanced depreciation journal entry', () => {
    const { testCompanyId } = escenario();
    const poliza = generateMonthlyDepreciationPoliza(testCompanyId, 2026, 10);
    expect(poliza.isBalanced).toBe(true);
    expect(poliza.tipo).toBe('DIARIO');
    expect(poliza.concepto).toContain('Depreciación Contable Mensual');
    expect(poliza.totalCargos).toBe(3000);
    expect(poliza.totalAbonos).toBe(3000);

    const cargoGasto = poliza.movements.find((m) => m.cargo === 3000);
    const abonoAcum = poliza.movements.find((m) => m.abono === 3000);
    expect(cargoGasto?.accountCode).toBe('601-01-006');
    expect(abonoAcum?.accountCode).toBe('171-01-001');
  });

  test('deleteFixedAssetRecord deletes asset from database', () => {
    const { testCompanyId } = escenario();
    const assetsBefore = getFixedAssetsResponse(testCompanyId);
    const asset = assetsBefore.assets[0]!;
    const deleted = deleteFixedAssetRecord(asset.id);
    expect(deleted).toBe(true);

    const assetsAfter = getFixedAssetsResponse(testCompanyId);
    expect(assetsAfter.assets).toHaveLength(0);
  });
}
