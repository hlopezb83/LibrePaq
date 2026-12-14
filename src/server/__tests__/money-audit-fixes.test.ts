import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { api } from '../api';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord, getCompanies } from '../repositories/companies.repo';
import { getAccounts } from '../repositories/accounts.repo';
import { acceptPendingInvitesRepo, assignCompanyAccessRepo, inviteWorkspaceMemberRepo } from '../repositories/workspace-members.repo';
import { createPolizaTransaction } from '../repositories/polizas-write.repo';
import type { Company } from '../../shared/types';
import { probarConciliacionYDepreciacion } from './conciliacionYDepreciacion';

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

  probarConciliacionYDepreciacion(() => ({ company, bankAccId, ownerHeaders, auxHeaders }));
});
