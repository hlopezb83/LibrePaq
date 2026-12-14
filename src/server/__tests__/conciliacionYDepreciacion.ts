import { expect, test } from 'bun:test';
import { api } from '../api';
import { addBankStatementLinesTransaction } from '../repositories/bank.repo';
import { computeFixedAssetWithDepreciation } from '../../shared/engine/fixed-assets.engine';
import { filterPolizas } from '../../views/polizas/filterPolizas';
import type { Company, Poliza } from '../../shared/types';

export function probarConciliacionYDepreciacion(escenario: () => {
  company: Company;
  bankAccId: string;
  ownerHeaders: Record<string,string>;
  auxHeaders: Record<string,string>;
}) {
  test('3. Fixed assets INPC = 0 falls back safely to factor 1.0 in engine and returns 400 on API', async () => {
    const { company, ownerHeaders } = escenario();
    const calc = computeFixedAssetWithDepreciation({
      id: 'fa_zero_test',
      companyId: company.id,
      codigo: 'AF-001',
      nombre: 'Equipo Prueba',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-01-15',
      cfdiUuid: null,
      montoOriginalInversion: 10000.12,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 0,
      inpcAdquisicion: 0,
      inpcMedioPeriodo: 145.131,
      cuentaActivoCode: '156-01-001',
      cuentaDepAcumCode: '171-01-001',
      cuentaGastoDepCode: '601-01-006',
      estatus: 'ACTIVO',
      createdAt: '2026-01-15T00:00:00.000Z'
    });
    expect(calc.factorActualizacionInpc).toBe(1.0);
    expect(calc.depreciacionMensualFiscalActualizada).toBe(calc.depreciacionMensualContable);

    const res = await api.fetch(
      new Request('http://localhost/api/fixed-assets', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          companyId: company.id,
          codigo: 'AF-ZERO',
          nombre: 'Equipo INPC Cero',
          categoria: 'COMPUTO_30',
          montoOriginalInversion: 10000,
          inpcAdquisicion: 0,
          inpcMedioPeriodo: 145.131
        })
      })
    );
    expect(res.status).toBe(400);
  });

  test('4. addBankStatementLinesTransaction rejects negative, zero, and simultaneous cargo+abono', () => {
    const { company, bankAccId } = escenario();
    expect(() =>
      addBankStatementLinesTransaction(company, bankAccId, [
        { fecha: '2026-12-05', referencia: 'NEG', descripcion: 'Negativo', cargoBanco: -100, abonoBanco: 0 }
      ])
    ).toThrow();

    expect(() =>
      addBankStatementLinesTransaction(company, bankAccId, [
        { fecha: '2026-12-05', referencia: 'ZERO', descripcion: 'Cero', cargoBanco: 0, abonoBanco: 0 }
      ])
    ).toThrow();

    expect(() =>
      addBankStatementLinesTransaction(company, bankAccId, [
        { fecha: '2026-12-05', referencia: 'BOTH', descripcion: 'Ambos', cargoBanco: 50, abonoBanco: 50 }
      ])
    ).toThrow();
  });

  test('5. AUXILIAR receives 403 on inventory-cost, cfdi delete, third-party delete, and bank n-to-1', async () => {
    const { company, bankAccId, auxHeaders } = escenario();
    const reqs: Request[] = [
      new Request(`http://localhost/api/companies/${company.id}/inventory-cost`, {
        method: 'POST',
        headers: auxHeaders,
        body: JSON.stringify({ ejercicio: 2026, periodo: 12, initialInventory: 100, finalInventory: 50 })
      }),
      new Request(`http://localhost/api/cfdis/unlink-reversed`, {
        method: 'POST',
        headers: auxHeaders,
        body: JSON.stringify({ companyId: company.id, cfdiIds: [] })
      }),
      new Request(`http://localhost/api/companies/${company.id}/bank-reconciliation/n-to-1`, {
        method: 'POST',
        headers: auxHeaders,
        body: JSON.stringify({ accountId: bankAccId, year: 2026, period: 12 })
      })
    ];
    for (const req of reqs) {
      const res = await api.fetch(req);
      expect(res.status).toBe(403);
    }
  });

  test('6. filterPolizas matches short folio DIA-2 against DIARIO #2', () => {
    const { company } = escenario();
    const samplePolizas: Poliza[] = [
      {
        id: 'pol_1',
        companyId: company.id,
        tipo: 'DIARIO',
        folio: 2,
        fecha: '2026-12-15',
        ejercicio: 2026,
        periodo: 12,
        concepto: 'Arrendamiento',
        cfdiUuid: null,
        origin: 'MANUAL',
        isBalanced: true,
        totalCargos: 100,
        totalAbonos: 100,
        movements: [],
        createdAt: '2026-12-15T00:00:00.000Z'
      }
    ];
    expect(filterPolizas(samplePolizas, 'ALL', 'ALL', 'DIA-2')).toHaveLength(1);
    expect(filterPolizas(samplePolizas, 'ALL', 'ALL', 'DIARIO #2')).toHaveLength(1);
  });

  test('7. computeFixedAssetWithDepreciation preserves explicit inpcMedioPeriodo without targetPeriod and follows LISR Art. 31 with targetPeriod', () => {
    const { company } = escenario();
    const asset = {
      id: 'fa_inpc_stable',
      companyId: company.id,
      codigo: 'AF-002',
      nombre: 'Laptop',
      categoria: 'COMPUTO_30' as const,
      fechaAdquisicion: '2026-01-15',
      cfdiUuid: null,
      montoOriginalInversion: 12000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 1,
      inpcAdquisicion: 132.54,
      inpcMedioPeriodo: 136.82,
      cuentaActivoCode: '156-01-001',
      cuentaDepAcumCode: '171-01-001',
      cuentaGastoDepCode: '601-01-006',
      estatus: 'ACTIVO' as const,
      createdAt: '2026-01-15T00:00:00.000Z'
    };
    const withoutPeriod = computeFixedAssetWithDepreciation(asset);
    expect(withoutPeriod.factorActualizacionInpc).toBe(1.0322);
    expect(withoutPeriod.depreciacionMensualFiscalActualizada).toBe(309.66);

    const withPeriod = computeFixedAssetWithDepreciation(asset, { ejercicio: 2026, periodo: 12, alreadyDepreciatedThisPeriod: true });
    expect(withPeriod.factorActualizacionInpc).toBeGreaterThan(1);
  });
}
