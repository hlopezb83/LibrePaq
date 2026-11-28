import { describe, expect, it } from 'bun:test';
import {
  RESICO_PM_DEPRECIATION_RATES,
  evaluateResicoPmInvestmentCap
} from '../src/shared/engine/fixed-assets.engine';
import { computeFixedAssetsCashBasisDeductionCents } from '../src/shared/engine/fiscal-trial-balance-assets.helper';
import {
  advanceCarryforwardTaxParameters,
  computeUpdatedFiscalLossesCents
} from '../src/shared/engine/fiscal.engine';
import type {
  Company,
  FixedAssetRecord,
  FiscalWorkpaperResponse,
  TaxParametersRecord
} from '../src/shared/types';

function makeAsset(overrides: Partial<FixedAssetRecord> = {}): FixedAssetRecord {
  return {
    id: 'fa-1',
    companyId: 'comp-1',
    codigo: 'AF-001',
    nombre: 'Equipo de Cómputo',
    categoria: 'COMPUTO_30',
    fechaAdquisicion: '2025-02-15',
    cfdiUuid: null,
    montoOriginalInversion: 100000,
    tasaAnualPct: 50,
    mesesDepreciadosPrevios: 0,
    inpcAdquisicion: 138.726,
    inpcMedioPeriodo: 140.405,
    cuentaActivoCode: '156-01-001',
    cuentaDepAcumCode: '171-01-001',
    cuentaGastoDepCode: '601-01-006',
    estatus: 'ACTIVO',
    createdAt: '2025-02-15T00:00:00Z',
    ...overrides
  };
}

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-1',
    name: 'Empresa RESICO SA de CV',
    rfc: 'ABC200101XY9',
    regimenFiscal: '626',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2025,
    currentPeriod: 1,
    createdAt: '2025-01-01T00:00:00Z',
    ...overrides
  };
}

describe('P0-1: RESICO PM Art. 209 LISR + $3M cap', () => {
  it('exposes Art. 209 LISR rates for all fixed asset categories', () => {
    expect(RESICO_PM_DEPRECIATION_RATES.EDIFICIOS_5.defaultPct).toBe(13);
    expect(RESICO_PM_DEPRECIATION_RATES.MOBILIARIO_10.defaultPct).toBe(25);
    expect(RESICO_PM_DEPRECIATION_RATES.COMPUTO_30.defaultPct).toBe(50);
    expect(RESICO_PM_DEPRECIATION_RATES.TRANSPORTE_25.defaultPct).toBe(25);
    expect(RESICO_PM_DEPRECIATION_RATES.MAQUINARIA_10.minPct).toBe(10);
    expect(RESICO_PM_DEPRECIATION_RATES.MAQUINARIA_10.maxPct).toBe(25);
  });

  it('evaluates $3,000,000 MXN annual acquisition cap accurately by ejercicio', () => {
    const assets: FixedAssetRecord[] = [
      makeAsset({ id: '1', fechaAdquisicion: '2025-01-10', montoOriginalInversion: 2_000_000 }),
      makeAsset({ id: '2', fechaAdquisicion: '2025-06-20', montoOriginalInversion: 1_000_000 }),
      // Prior year asset should not count toward 2025 cap
      makeAsset({ id: '3', fechaAdquisicion: '2024-11-01', montoOriginalInversion: 5_000_000 })
    ];

    const exactCap = evaluateResicoPmInvestmentCap(assets, 2025);
    expect(exactCap.totalMoiEjercicio).toBe(3_000_000);
    expect(exactCap.exceeded).toBe(false);
    expect(exactCap.excessMxn).toBe(0);
    expect(exactCap.warningMessage).toBeNull();
    expect(exactCap.assetCount).toBe(2);

    const overCap = evaluateResicoPmInvestmentCap(
      [...assets, makeAsset({ id: '4', fechaAdquisicion: '2025-08-05', montoOriginalInversion: 250_000.5 })],
      2025
    );
    expect(overCap.totalMoiEjercicio).toBe(3_250_000.5);
    expect(overCap.exceeded).toBe(true);
    expect(overCap.excessMxn).toBe(250_000.5);
    expect(overCap.warningMessage).toContain('3,000,000.00');
  });

  it('exposes RESICO PM cap warning in computeFixedAssetsCashBasisDeductionCents when regimenClave is 626', () => {
    const assets: FixedAssetRecord[] = [
      makeAsset({ id: '1', fechaAdquisicion: '2025-01-10', montoOriginalInversion: 3_100_000 })
    ];

    const resicoResult = computeFixedAssetsCashBasisDeductionCents(assets, [], 2025, 3, undefined, '626');
    expect(resicoResult.resicoPmCapExceeded).toBe(true);
    expect(resicoResult.resicoPmCapWarning).toBeDefined();

    const nonResicoResult = computeFixedAssetsCashBasisDeductionCents(assets, [], 2025, 3, undefined, '612');
    expect(nonResicoResult.resicoPmCapExceeded).toBeUndefined();
    expect(nonResicoResult.resicoPmCapWarning).toBeUndefined();
  });
});

describe('P0-4: Art. 20 CFF rounding & Art. 57 LISR fiscal loss INPC updates', () => {
  it('rounds priorWorkpaper.isrProvisional.isrNetoAPagar with roundArt20Cff in advanceCarryforwardTaxParameters', () => {
    const baseParams: TaxParametersRecord = {
      companyId: 'comp-1',
      ejercicio: 2025,
      periodo: 1,
      coeficienteUtilidad: 0.2,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 1000,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 19.5
    };

    const wpFloor = {
      company: makeCompany(),
      isrProvisional: { isrNetoAPagar: 500.5 },
      ivaDefinitivo: { saldoFavorIvaRemanente: 250.25 }
    } as unknown as FiscalWorkpaperResponse;

    const nextFloor = advanceCarryforwardTaxParameters(baseParams, wpFloor, 2);
    expect(nextFloor.periodo).toBe(2);
    expect(nextFloor.pagosProvisionalesAnteriores).toBe(1500);
    expect(nextFloor.saldoFavorIvaAnterior).toBe(250.25);

    const wpCeil = {
      company: makeCompany(),
      isrProvisional: { isrNetoAPagar: 500.51 },
      ivaDefinitivo: { saldoFavorIvaRemanente: 0 }
    } as unknown as FiscalWorkpaperResponse;

    const nextCeil = advanceCarryforwardTaxParameters(baseParams, wpCeil, 2);
    expect(nextCeil.pagosProvisionalesAnteriores).toBe(1501);
  });

  it('keeps pagosProvisionalesAnteriores at 0 for RESICO PF (626 + 13-char RFC)', () => {
    const baseParams: TaxParametersRecord = {
      companyId: 'comp-1',
      ejercicio: 2025,
      periodo: 1,
      coeficienteUtilidad: 0,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 19.5
    };
    const wpPf = {
      company: makeCompany({ rfc: 'XAXX010101000', regimenFiscal: '626' }),
      isrProvisional: { isrNetoAPagar: 1200.75 },
      ivaDefinitivo: { saldoFavorIvaRemanente: 0 }
    } as unknown as FiscalWorkpaperResponse;

    const nextPf = advanceCarryforwardTaxParameters(baseParams, wpPf, 2);
    expect(nextPf.pagosProvisionalesAnteriores).toBe(0);
  });

  it('computes Art. 57 LISR INPC-updated fiscal losses in cents', () => {
    const inpcTarget = 140.405; // June 2025
    const totalCents = computeUpdatedFiscalLossesCents(
      [
        {
          lossYear: 2023,
          remainingAmount: 100_000,
          inpcLastApplied: 133.298 // Dec 2023 -> factor = floor((140.405/133.298)*10000)/10000 = 1.0533
        },
        {
          lossYear: 2024,
          remainingAmount: 50_000 // falls back to official Dec 2024 INPC (137.949) -> factor = 1.0178
        },
        {
          lossYear: 2022,
          remainingAmount: 0
        }
      ],
      inpcTarget
    );

    const expected1 = Math.round(100_000 * 100 * 1.0533);
    const expected2 = Math.round(50_000 * 100 * 1.0178);
    expect(totalCents).toBe(expected1 + expected2);

    // Deflationary target should floor factor at 1.0000
    const noDeflation = computeUpdatedFiscalLossesCents(
      [{ lossYear: 2024, remainingAmount: 10_000, inpcLastApplied: 150.0 }],
      140.0
    );
    expect(noDeflation).toBe(1_000_000);
  });
});
