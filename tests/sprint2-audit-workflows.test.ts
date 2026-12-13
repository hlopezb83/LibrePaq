import { describe, expect, test } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import { buildDossierClosingZipBytes } from '../src/views/reportes/deliverables/deliverableDossierExport';
import {
  detectBankCsvMapping,
  mapBankCsvRows,
  parseRawBankCsv
} from '../src/shared/csv-bank-mapper';
import {
  computeAnnualProvisionalPaymentsSync,
  computeAvailableLossCarryforwardCents,
  computeDia17LossDiscrepancy
} from '../src/shared/engine/dia17-annual-sync';
import { buildDepreciationPolizaPlan } from '../src/shared/engine/fixed-assets.engine';
import type { Account, Company, FinancialStatementsResponse, FixedAssetRecord } from '../src/shared/types';
import type { FiscalLossCarryforward } from '../src/shared/types/fiscal-annual.types';

describe('Sprint 2 — Audit Workflows (Dossier ZIP, Bank CSV Mapper, Dia 17 <-> Annual Sync)', () => {
  test('buildDossierClosingZipBytes packages CSVs and Anexo 24 CT + BN XMLs', () => {
    const company: Company = {
      id: 'comp_s2',
      name: 'EMPRESA PRUEBA SA DE CV',
      rfc: 'EPR210101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '64000',
      maskFormat: 'XXX-XX-XXX',
      currentYear: 2026,
      currentPeriod: 10,
      createdAt: '2026-01-01T00:00:00.000Z'
    };
    const reportsData: FinancialStatementsResponse = {
      company,
      ejercicio: 2026,
      periodo: 10,
      trialBalance: [
        {
          id: 'acc_1',
          companyId: company.id,
          code: '102-01-001',
          name: 'BBVA MN',
          parentCode: '102-01',
          type: 'ACTIVO',
          nature: 'DEUDORA',
          level: 3,
          isAffectable: true,
          satGroupCode: '102.01',
          currency: 'MXN',
          initialBalance: 10000,
          initialBalanceComputed: 10000,
          periodCharges: 5000,
          periodCredits: 2000,
          finalBalance: 13000
        }
      ],
      totals: {
        initialDeudor: 10000,
        initialAcreedor: 0,
        totalCargos: 5000,
        totalAbonos: 2000,
        finalDeudor: 13000,
        finalAcreedor: 0
      },
      incomeStatement: {
        ingresos: [],
        totalIngresos: 5000,
        costos: [],
        totalCostos: 0,
        utilidadBruta: 5000,
        gastos: [],
        totalGastos: 2000,
        utilidadNeta: 3000
      },
      balanceSheet: {
        activos: [],
        totalActivo: 13000,
        pasivos: [],
        totalPasivo: 0,
        capital: [],
        totalCapitalBase: 10000,
        utilidadEjercicio: 3000,
        totalPasivoMasCapital: 13000,
        isBalanced: true
      }
    };

    const res = buildDossierClosingZipBytes({
      company,
      year: 2026,
      period: 10,
      includeDia17: false,
      reportsData
    });

    expect(res.fileName).toBe('Dossier_Cierre_EPR210101AA1_2026_P10.zip');
    const unzipped = unzipSync(res.bytes);
    const names = Object.keys(unzipped);
    expect(names).toContain('01_Balanza_Comprobacion.csv');
    expect(names).toContain('02_Estado_Resultados.csv');
    expect(names).toContain('03_Balance_General.csv');
    expect(names.some((n) => n.endsWith('CT.xml'))).toBe(true);
    expect(names.some((n) => n.endsWith('BN.xml'))).toBe(true);
    expect(strFromU8(unzipped['01_Balanza_Comprobacion.csv']!)).toContain('102-01-001');
    const bgCsv = strFromU8(unzipped['03_Balance_General.csv']!);
    expect(bgCsv).toContain('Resultado del Ejercicio');
    expect(bgCsv).toContain('3000');
  });

  test('detectBankCsvMapping and mapBankCsvRows handle BBVA split and Santander signed CSVs', () => {
    const bbvaCsv = [
      'Fecha,Concepto,Referencia,Cargo,Abono',
      '2026-10-05,"Pago proveedor Renta",REF-01,"$1,250.50",',
      '2026-10-06,Cobro clienteFactura,REF-02,,5000.00'
    ].join('\n');
    const parsedBbva = parseRawBankCsv(bbvaCsv);
    const mapBbva = detectBankCsvMapping(parsedBbva.headers, parsedBbva.rows, 'BBVA');
    expect(mapBbva.amountMode).toBe('SPLIT');
    const rowsBbva = mapBankCsvRows(parsedBbva.rows, mapBbva);
    expect(rowsBbva).toEqual([
      { fecha: '2026-10-05', descripcion: 'Pago proveedor Renta', referencia: 'REF-01', cargo: 1250.5, abono: 0 },
      { fecha: '2026-10-06', descripcion: 'Cobro clienteFactura', referencia: 'REF-02', cargo: 0, abono: 5000 }
    ]);

    const santanderCsv = [
      'Fecha;Descripcion;Folio;Importe',
      '10/10/2026;Comision bancaria;FOL-9;-348.00',
      '11/10/2026;Transferencia SPEI;FOL-10;12000.00'
    ].join('\n');
    const parsedSant = parseRawBankCsv(santanderCsv);
    expect(parsedSant.delimiter).toBe(';');
    const mapSant = detectBankCsvMapping(parsedSant.headers, parsedSant.rows, 'SANTANDER');
    expect(mapSant.amountMode).toBe('SIGNED');
    const rowsSant = mapBankCsvRows(parsedSant.rows, mapSant);
    expect(rowsSant).toEqual([
      { fecha: '2026-10-10', descripcion: 'Comision bancaria', referencia: 'FOL-9', cargo: 348, abono: 0 },
      { fecha: '2026-10-11', descripcion: 'Transferencia SPEI', referencia: 'FOL-10', cargo: 0, abono: 12000 }
    ]);
  });

  test('dia17-annual-sync helpers compute available losses and discrepancies accurately', () => {
    const losses: FiscalLossCarryforward[] = [
      {
        id: 'l1',
        companyId: 'c1',
        lossYear: 2023,
        originalAmount: 50000,
        appliedAmount: 20000,
        remainingAmount: 30000,
        updatedAt: '2026-01-01T00:00:00.000Z'
      },
      {
        id: 'l2',
        companyId: 'c1',
        lossYear: 2024,
        originalAmount: 15000,
        appliedAmount: 0,
        remainingAmount: 15000,
        updatedAt: '2026-01-01T00:00:00.000Z'
      }
    ];

    const availableCents = computeAvailableLossCarryforwardCents(losses);
    expect(availableCents).toBe(4_500_000);

    const lossSync = computeDia17LossDiscrepancy(2_000_000, availableCents);
    expect(lossSync).toEqual({
      hasDiscrepancy: true,
      suggestedCents: 4_500_000,
      deltaCents: 2_500_000
    });

    const noDiffLoss = computeDia17LossDiscrepancy(4_500_000, availableCents);
    expect(noDiffLoss.hasDiscrepancy).toBe(false);

    const provSync = computeAnnualProvisionalPaymentsSync(8_500_000, 6_000_000);
    expect(provSync).toEqual({
      hasDiscrepancy: true,
      suggestedCents: 8_500_000,
      deltaCents: 2_500_000
    });
  });

  test('mapBankCsvRows rejects non-date summary rows, parses MM/DD/YYYY, and routes negative SPLIT amounts', () => {
    const csv = [
      'Fecha,Descripcion,Referencia,Cargo,Abono',
      '10/25/2026,Compra POS,POS-1,-120.00,',
      '10/26/2026,Devolucion,DEV-1,,-80.00',
      'Total,Suma del periodo,,120.00,80.00',
      'Saldo Final,Corte,,,1000.00'
    ].join('\n');
    const parsed = parseRawBankCsv(csv);
    const mapping = detectBankCsvMapping(parsed.headers, parsed.rows, 'AUTO');
    const rows = mapBankCsvRows(parsed.rows, mapping, '2026-10-01');
    expect(rows).toEqual([
      { fecha: '2026-10-25', descripcion: 'Compra POS', referencia: 'POS-1', cargo: 0, abono: 120 },
      { fecha: '2026-10-26', descripcion: 'Devolucion', referencia: 'DEV-1', cargo: 80, abono: 0 }
    ]);
  });

  test('buildDepreciationPolizaPlan includes asset retired in November when generating October depreciation', () => {
    const accounts: Account[] = [
      {
        id: 'acc_gasto_dep',
        companyId: 'comp_fa',
        code: '601-01-006',
        name: 'Depreciación Contable',
        parentCode: '601-01-000',
        type: 'GASTOS',
        nature: 'DEUDORA',
        level: 3,
        isAffectable: true,
        satGroupCode: '613.01',
        currency: 'MXN',
        initialBalance: 0
      },
      {
        id: 'acc_dep_acum',
        companyId: 'comp_fa',
        code: '171-01-001',
        name: 'Depreciación Acumulada',
        parentCode: '171-01-000',
        type: 'ACTIVO',
        nature: 'ACREEDORA',
        level: 3,
        isAffectable: true,
        satGroupCode: '171.01',
        currency: 'MXN',
        initialBalance: 0
      }
    ];
    const retiredNovAsset: FixedAssetRecord = {
      id: 'fa_1',
      companyId: 'comp_fa',
      codigo: 'AF-001',
      nombre: 'Laptop Pro',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-01-15',
      montoOriginalInversion: 24000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 8,
      inpcAdquisicion: 138.0,
      inpcMedioPeriodo: 140.0,
      estatus: 'BAJA',
      fechaBaja: '2026-11-10',
      cfdiUuid: null,
      cuentaActivoCode: '156-01-001',
      cuentaDepAcumCode: '171-01-001',
      cuentaGastoDepCode: '601-01-006',
      createdAt: '2026-01-15'
    };

    const octPlan = buildDepreciationPolizaPlan([retiredNovAsset], accounts, 'Octubre 2026', {
      ejercicio: 2026,
      periodo: 10
    });
    expect(octPlan.movements).toHaveLength(2);
    expect(octPlan.movements[0]!.cargo).toBe(600);
    expect(octPlan.movements[1]!.abono).toBe(600);

    expect(() =>
      buildDepreciationPolizaPlan([retiredNovAsset], accounts, 'Noviembre 2026', {
        ejercicio: 2026,
        periodo: 11
      })
    ).toThrow();
  });
});
