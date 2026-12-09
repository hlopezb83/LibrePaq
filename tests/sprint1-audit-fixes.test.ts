import { afterEach, describe, expect, test } from 'bun:test';
import { toFriendlyErrorMessage } from '../src/lib/friendly-error';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import {
  deleteCustomInpcEntry,
  listCustomInpcEntries,
  upsertCustomInpcEntry
} from '../src/lib/supabase/supabase-custom-inpc';
import { upsert69BBatchToCloud } from '../src/lib/supabase/supabase-cxc-sat';
import { resolveClientDespachoNameWithClient } from '../src/lib/supabase/supabase-segments-templates-helpers';
import type { AccountWithBalance, BankReconciliationResponse } from '../src/shared/types';
import { aggregateBankReconciliations } from '../src/lib/services/dashboard.helpers';

function makeBankAccount(id: string, code: string, name: string): AccountWithBalance {
  return {
    id,
    companyId: 'comp_1',
    code,
    name,
    parentCode: '102-00-000',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '102.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  };
}

describe('Sprint 1 — Dashboard Multi-Bank, Friendly Errors & Guest Demo Guards', () => {
  afterEach(() => {
    setGuestDemoMode(false);
  });

  test('aggregateBankReconciliations merges reconciled and pending 102* accounts', () => {
    expect(aggregateBankReconciliations([])).toBeUndefined();

    const rec1: BankReconciliationResponse = {
      account: makeBankAccount('acc_102_1', '102-01-001', 'BBVA MXN'),
      ejercicio: 2026,
      periodo: 10,
      statementLines: [
        {
          id: 'line_1',
          companyId: 'comp_1',
          accountId: 'acc_102_1',
          fecha: '2026-10-05',
          ejercicio: 2026,
          periodo: 10,
          referencia: 'REF-1',
          descripcion: 'Cobro cliente',
          cargoBanco: 0,
          abonoBanco: 1000,
          matchedMovementId: 'mov_1',
          matchedPolizaFolio: 'I-1'
        }
      ],
      bookMovements: [
        {
          movementId: 'mov_1',
          polizaId: 'pol_1',
          polizaFolio: 'I-1',
          fecha: '2026-10-05',
          referencia: 'REF-1',
          concepto: 'Cobro',
          cargoContable: 1000,
          abonoContable: 0,
          isMatched: true
        }
      ],
      summary: {
        saldoInicialLibros: 5000,
        saldoFinalLibros: 6000,
        totalDepositosBanco: 1000,
        totalRetirosBanco: 0,
        movimientosConciliados: 1,
        movimientosPendientesBanco: 0,
        movimientosPendientesLibros: 0,
        saldoBancoCierre: 6000
      }
    };

    const rec2: BankReconciliationResponse = {
      account: makeBankAccount('acc_102_2', '102-02-001', 'Santander USD'),
      ejercicio: 2026,
      periodo: 10,
      statementLines: [
        {
          id: 'line_2',
          companyId: 'comp_1',
          accountId: 'acc_102_2',
          fecha: '2026-10-12',
          ejercicio: 2026,
          periodo: 10,
          referencia: 'COM-1',
          descripcion: 'Comisión bancaria',
          cargoBanco: 250.5,
          abonoBanco: 0,
          matchedMovementId: null,
          matchedPolizaFolio: null
        }
      ],
      bookMovements: [
        {
          movementId: 'mov_2',
          polizaId: 'pol_2',
          polizaFolio: 'E-2',
          fecha: '2026-10-13',
          referencia: 'CHQ-9',
          concepto: 'Pago proveedor',
          cargoContable: 0,
          abonoContable: 500,
          isMatched: false
        }
      ],
      summary: {
        saldoInicialLibros: 2000,
        saldoFinalLibros: 1500,
        totalDepositosBanco: 0,
        totalRetirosBanco: 250.5,
        movimientosConciliados: 0,
        movimientosPendientesBanco: 1,
        movimientosPendientesLibros: 1,
        saldoBancoCierre: null
      }
    };

    const merged = aggregateBankReconciliations([rec1, rec2]);
    expect(merged).toBeDefined();
    expect(merged!.statementLines).toHaveLength(2);
    expect(merged!.bookMovements).toHaveLength(2);
    expect(merged!.summary.saldoInicialLibros).toBe(7000);
    expect(merged!.summary.saldoFinalLibros).toBe(7500);
    expect(merged!.summary.totalDepositosBanco).toBe(1000);
    expect(merged!.summary.totalRetirosBanco).toBe(250.5);
    expect(merged!.summary.movimientosConciliados).toBe(1);
    expect(merged!.summary.movimientosPendientesBanco).toBe(1);
    expect(merged!.summary.movimientosPendientesLibros).toBe(1);
    expect(merged!.summary.saldoBancoCierre).toBeNull();
  });

  test('toFriendlyErrorMessage translates domain and SAT SOAP codes', () => {
    expect(toFriendlyErrorMessage(new Error('PERIODO_BLOQUEADO'))).toMatch(/bloqueado|cerrado/i);
    expect(toFriendlyErrorMessage(new Error('QUOTA_EXCEEDED'))).toMatch(/límite mensual|cupo/i);
    expect(toFriendlyErrorMessage(new Error('FIEL_INVALID'))).toMatch(/e\.firma|certificado/i);
    expect(toFriendlyErrorMessage(new Error('SAT 300'))).toContain('SAT 300');
    expect(toFriendlyErrorMessage(new Error('SAT 301'))).toContain('SAT 301');
    expect(toFriendlyErrorMessage(new Error('SAT 5001'))).toContain('SAT 5001');
    expect(toFriendlyErrorMessage(new Error('SAT 5004'))).toContain('SAT 5004');
  });

  test('isGuestDemoMode guards prevent cloud calls in custom INPC, ronda11 helpers, and 69-B batch', async () => {
    setGuestDemoMode(true);

    const saved = await upsertCustomInpcEntry({
      companyId: 'demo_comp',
      year: 2026,
      month: 10,
      inpcValue: 136.5
    });
    expect(saved.inpcValue).toBe(136.5);
    const listed = await listCustomInpcEntries('demo_comp');
    expect(listed.some((e) => e.year === 2026 && e.month === 10)).toBe(true);
    await deleteCustomInpcEntry('demo_comp', 2026, 10);

    const despachoName = await resolveClientDespachoNameWithClient({
      id: 'demo_comp',
      organizationId: 'org_1'
    });
    expect(despachoName).toBeNull();

    const batchRes = await upsert69BBatchToCloud([
      {
        rfc: 'EFO990101AA1',
        nombre: 'FACTURERA DEMO S.A.',
        situacion: 'DEFINITIVO',
        status: 'DEFINITIVO_EFOS',
        fechaOficio: '500-05-2026-100',
        publicacionDof: '2026-01-15'
      }
    ]);
    expect(batchRes.upsertedCount).toBe(1);
  });
});
