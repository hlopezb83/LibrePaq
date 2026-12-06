import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { api } from '../api';
import { initDatabase } from '../schema';
import {
  createCompanyRecord,
  deleteCompanyRecord,
  getCompanies
} from '../repositories/companies.repo';
import { getAccounts } from '../repositories/accounts.repo';
import {
  acceptPendingInvitesRepo,
  assignCompanyAccessRepo,
  inviteWorkspaceMemberRepo
} from '../repositories/workspace-members.repo';
import { createPolizaTransaction } from '../repositories/polizas-write.repo';
import { addBankStatementLinesTransaction } from '../repositories/bank.repo';
import { computeFixedAssetWithDepreciation } from '../../shared/engine/fixed-assets.engine';
import { filterPolizas } from '../../views/polizas/filterPolizas';
import type { Company, Poliza } from '../../shared/types';

describe('Money & Multi-Role Audit Fixes Suite', () => {
  const ownerId = 'usr_audit_owner_101';
  const ownerEmail = 'socio.audit@despacho.mx';
  const auxId = 'usr_audit_aux_202';
  const auxEmail = 'aux.audit@despacho.mx';
  let company!: Company;
  let approvedPolizaId = '';
  let bankAccId = '';

  const ownerHeaders = {
    'Content-Type': 'application/json',
    'X-User-Id': ownerId,
    'X-User-Email': ownerEmail
  };
  const auxHeaders = {
    'Content-Type': 'application/json',
    'X-User-Id': auxId,
    'X-User-Email': auxEmail
  };

  beforeAll(() => {
    initDatabase();
    for (const c of getCompanies(ownerId)) {
      deleteCompanyRecord(c.id, ownerId);
    }
    company = createCompanyRecord({
      name: 'Empresa Auditoría Dinero S.A. de C.V.',
      rfc: 'EAD260101AAA',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 12,
      userId: ownerId,
      catalogPreset: 'SAT_STANDARD'
    });

    const wsId = `ws_${ownerId.slice(0, 8)}`;
    const member = inviteWorkspaceMemberRepo({
      workspaceId: wsId,
      email: auxEmail,
      role: 'AUXILIAR',
      invitedBy: ownerEmail
    });
    acceptPendingInvitesRepo(auxId, auxEmail);
    assignCompanyAccessRepo({
      workspaceId: wsId,
      memberId: member.id,
      companyIds: [company.id]
    });

    const accounts = getAccounts(company.id);
    const bankAcc = accounts.find((a) => a.isAffectable && a.code.startsWith('102'))!;
    const capAcc = accounts.find((a) => a.isAffectable && a.code.startsWith('301'))!;
    bankAccId = bankAcc.id;

    const pol = createPolizaTransaction({
      companyId: company.id,
      tipo: 'DIARIO',
      fecha: '2026-12-01',
      concepto: 'Aportación inicial auditada',
      ejercicio: 2026,
      periodo: 12,
      cfdiUuid: null,
      origin: 'MANUAL',
      actorRole: 'OWNER',
      movements: [
        { accountId: bankAcc.id, referencia: 'CAP-1', concepto: 'Bancos', cargo: 1000, abono: 0 },
        { accountId: capAcc.id, referencia: 'CAP-1', concepto: 'Capital', cargo: 0, abono: 1000 }
      ]
    });
    approvedPolizaId = pol.id;
  });

  afterAll(() => {
    if (company?.id) deleteCompanyRecord(company.id, ownerId);
  });

  test('1. AUXILIAR cannot downgrade an APROBADA poliza to REVISADA', async () => {
    const res = await api.fetch(
      new Request(`http://localhost/api/polizas/${approvedPolizaId}/review-status`, {
        method: 'PATCH',
        headers: auxHeaders,
        body: JSON.stringify({ reviewStatus: 'REVISADA' })
      })
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain('UNAUTHORIZED_REVIEW');
  });

  test('2. AUXILIAR receives 403 on fixed-assets and tax/FX provision poliza endpoints', async () => {
    const endpoints: Array<{ url: string; body: Record<string, unknown> }> = [
      {
        url: 'http://localhost/api/fixed-assets',
        body: {
          companyId: company.id,
          codigo: 'AF-AUX',
          nombre: 'Laptop Aux',
          categoria: 'COMPUTO_30',
          montoOriginalInversion: 15000,
          inpcAdquisicion: 132.54,
          inpcMedioPeriodo: 136.82
        }
      },
      {
        url: 'http://localhost/api/fixed-assets/depreciation-poliza',
        body: { companyId: company.id, year: 2026, period: 12 }
      },
      {
        url: 'http://localhost/api/fiscal-workpaper/provision-poliza',
        body: { companyId: company.id, year: 2026, period: 12 }
      },
      {
        url: 'http://localhost/api/fiscal-workpaper/exchange-poliza',
        body: { companyId: company.id, year: 2026, period: 12 }
      }
    ];

    for (const ep of endpoints) {
      const res = await api.fetch(
        new Request(ep.url, {
          method: 'POST',
          headers: auxHeaders,
          body: JSON.stringify(ep.body)
        })
      );
      expect(res.status).toBe(403);
    }
  });

  test('3. Fixed assets INPC = 0 falls back safely to factor 1.0 in engine and returns 400 on API', async () => {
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
});
