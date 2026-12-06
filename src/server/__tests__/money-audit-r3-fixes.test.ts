import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { api } from '../api';
import { db } from '../connection';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import { createAccountRecord, getAccounts } from '../repositories/accounts.repo';
import { createPolizaTransaction } from '../repositories/polizas-write.repo';
import { reclassifyAccountMovements } from '../repositories/polizas-reclassify.repo';
import {
  acceptPendingInvitesRepo,
  assignCompanyAccessRepo,
  inviteWorkspaceMemberRepo
} from '../repositories/workspace-members.repo';
import { buildSampleCfdiXmlsForCompany } from '../../lib/sandbox-demo-seeder';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { buildSatAnexo24Xml } from '../../shared/sat-anexo24';
import { normalizeAccountInitialBalance } from '../../shared/accounting-engine';
import type { Company, Poliza } from '../../shared/types';

describe('Round 3 Money & RBAC Audit Fixes', () => {
  const ownerId = 'usr_r3_owner_101';
  const ownerEmail = 'socio.r3@despacho.mx';
  const auxId = 'usr_r3_aux_202';
  const auxEmail = 'aux.r3@despacho.mx';
  let company!: Company;
  let bankMxnId = '';
  let expenseMxnId = '';
  let bankUsdId = '';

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
    company = createCompanyRecord({
      name: 'Auditoría R3 S.A. de C.V.',
      rfc: 'AAA010101AAA',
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

    const accs = getAccounts(company.id);
    const bankAcc = accs.find((a) => a.isAffectable && a.code.startsWith('102'))!;
    const expAcc = accs.find((a) => a.isAffectable && a.code.startsWith('601'))!;
    bankMxnId = bankAcc.id;
    expenseMxnId = expAcc.id;
    const usdCreated = createAccountRecord({
      companyId: company.id,
      code: `${bankAcc.parentCode || '102'}-902`,
      name: 'Bancos USD',
      parentCode: bankAcc.parentCode ?? null,
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: bankAcc.level,
      isAffectable: true,
      satGroupCode: '102.02',
      currency: 'USD',
      initialBalance: 0
    });
    bankUsdId = usdCreated.id;
  });

  afterAll(() => {
    if (company?.id) deleteCompanyRecord(company.id, ownerId);
  });

  test('Demo seeder CFDIs emit <CompNal> and <ComprNal> (zero <CompExt>) in Anexo 24', () => {
    const xmls = buildSampleCfdiXmlsForCompany(company.rfc, company.name, 2026, 12);
    const parsed = xmls.map((x) => parseCfdiXmlString(x));
    for (const c of parsed) {
      expect(c.uuid).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/i);
    }

    const firstUuid = parsed[0]?.uuid ?? '';
    const pol: Poliza = {
      id: 'pol_r3_1',
      companyId: company.id,
      tipo: 'DIARIO',
      folio: 1,
      fecha: '2026-12-05',
      concepto: 'Factura Demo',
      cfdiUuid: firstUuid,
      totalCargos: 52200,
      totalAbonos: 52200,
      ejercicio: 2026,
      periodo: 12,
      origin: 'ADD_AUTO',
      isBalanced: true,
      movements: [
        {
          id: 'm1',
          polizaId: 'pol_r3_1',
          accountId: bankMxnId,
          accountCode: '102-01-001',
          accountName: 'Bancos',
          referencia: '',
          concepto: 'Ingreso',
          cargo: 52200,
          abono: 0,
          cfdiUuid: firstUuid
        },
        {
          id: 'm2',
          polizaId: 'pol_r3_1',
          accountId: expenseMxnId,
          accountCode: '601-01-001',
          accountName: 'Gastos',
          referencia: '',
          concepto: 'Contraparte',
          cargo: 0,
          abono: 52200,
          cfdiUuid: firstUuid
        }
      ],
      createdAt: new Date().toISOString()
    };

    const cfdiMap = new Map(
      parsed.map((c) => [
        c.uuid.toUpperCase(),
        {
          uuid: c.uuid,
          rfcContraparte: c.receptorRfc,
          emisorRfc: c.emisorRfc,
          receptorRfc: c.receptorRfc,
          emisorNombre: c.emisorNombre,
          receptorNombre: c.receptorNombre,
          total: c.total,
          moneda: c.moneda,
          tipoCambio: c.tipoCambio,
          formaPago: c.formaPago,
          metodoPago: c.metodoPago
        }
      ])
    );

    const pl = buildSatAnexo24Xml(company, 2026, 12, 'polizas', [], [pol], { cfdiLookup: cfdiMap });
    const xf = buildSatAnexo24Xml(company, 2026, 12, 'auxiliar_folios', [], [pol], { cfdiLookup: cfdiMap });
    expect(pl.xml).toContain('<PLZ:CompNal');
    expect(pl.xml).not.toContain('<PLZ:CompExt');
    expect(xf.xml).toContain('<RepAux:ComprNal');
    expect(xf.xml).not.toContain('<RepAux:ComprExt');
  });

  test('Invalid UUID with Mexican RFC warns instead of emitting <CompExt>', () => {
    const badUuid = 'NOT-A-VALID-UUID';
    const pol: Poliza = {
      id: 'pol_r3_bad',
      companyId: company.id,
      tipo: 'DIARIO',
      folio: 2,
      fecha: '2026-12-10',
      concepto: 'CFDI UUID invalido',
      cfdiUuid: badUuid,
      totalCargos: 100,
      totalAbonos: 100,
      ejercicio: 2026,
      periodo: 12,
      origin: 'MANUAL',
      isBalanced: true,
      movements: [
        {
          id: 'mb1',
          polizaId: 'pol_r3_bad',
          accountId: expenseMxnId,
          accountCode: '601-01-001',
          accountName: 'Gastos',
          referencia: '',
          concepto: 'Gasto',
          cargo: 100,
          abono: 0,
          cfdiUuid: badUuid,
          rfcContraparte: 'SNM1908124L9'
        },
        {
          id: 'mb2',
          polizaId: 'pol_r3_bad',
          accountId: bankMxnId,
          accountCode: '102-01-001',
          accountName: 'Bancos',
          referencia: '',
          concepto: 'Pago',
          cargo: 0,
          abono: 100,
          cfdiUuid: null
        }
      ],
      createdAt: new Date().toISOString()
    };

    const pl = buildSatAnexo24Xml(company, 2026, 12, 'polizas', [], [pol]);
    const xf = buildSatAnexo24Xml(company, 2026, 12, 'auxiliar_folios', [], [pol]);
    expect(pl.xml).not.toContain('<PLZ:CompExt');
    expect(xf.xml).not.toContain('<RepAux:ComprExt');
    expect((pl.warnings ?? []).some((w) => w.includes('no tiene formato CFDI válido'))).toBe(true);
    expect((xf.warnings ?? []).some((w) => w.includes('no tiene formato CFDI válido'))).toBe(true);
  });

  test('RBAC: AUXILIAR is blocked (403) on accounts, rules, segments, templates, and SAT routes', async () => {
    const checks: Array<{ path: string; method: string; body?: unknown }> = [
      {
        path: '/api/accounts',
        method: 'POST',
        body: { companyId: company.id, code: '601-01-999', name: 'Test', parentCode: '601-01', type: 'GASTOS', nature: 'DEUDORA', level: 3 }
      },
      {
        path: `/api/accounts/${expenseMxnId}`,
        method: 'PUT',
        body: { name: 'Hack', satGroupCode: '601.84', type: 'GASTOS', nature: 'DEUDORA', initialBalance: 0 }
      },
      {
        path: `/api/companies/${company.id}/accounting-rules`,
        method: 'POST',
        body: { operationAccountCode: '601-01-001', matchRfc: 'GIN940315SAT' }
      },
      { path: `/api/companies/${company.id}/accounting-rules/rule_none`, method: 'DELETE' },
      { path: '/api/business-segments', method: 'POST', body: { companyId: company.id, code: 'SEG1', name: 'Seg' } },
      { path: `/api/business-segments/seg_none?companyId=${company.id}`, method: 'DELETE' },
      { path: '/api/poliza-templates', method: 'POST', body: { companyId: company.id, name: 'Tpl', tipo: 'DIARIO', movementsJson: [] } },
      { path: `/api/poliza-templates/tpl_none?companyId=${company.id}`, method: 'DELETE' },
      { path: '/api/sat/soap-download', method: 'POST', body: { companyId: company.id } },
      { path: '/api/sat/verify-pending', method: 'POST', body: { companyId: company.id } }
    ];

    for (const chk of checks) {
      const res = await api.request(chk.path, {
        method: chk.method,
        headers: auxHeaders,
        ...(chk.body ? { body: JSON.stringify(chk.body) } : {})
      });
      expect(res.status).toBe(403);
    }
  });

  test('Reclassify rejects MXN vs USD cross-currency and skips CIERRE_ANUAL', () => {
    expect(() =>
      reclassifyAccountMovements({
        companyId: company.id,
        fromAccountId: bankMxnId,
        toAccountId: bankUsdId,
        ejercicio: 2026,
        periodFrom: 12,
        periodTo: 12
      })
    ).toThrow(/distinta moneda/i);

    const expAcc = getAccounts(company.id).find((a) => a.id === expenseMxnId)!;
    const otherExpense = createAccountRecord({
      companyId: company.id,
      code: `${expAcc.parentCode || '601'}-888`,
      name: 'Gasto Destino',
      parentCode: expAcc.parentCode ?? null,
      type: 'GASTOS',
      nature: 'DEUDORA',
      level: expAcc.level,
      isAffectable: true,
      satGroupCode: '601.84',
      currency: 'MXN',
      initialBalance: 0
    });

    const closingPol = createPolizaTransaction({
      companyId: company.id,
      tipo: 'DIARIO',
      fecha: '2026-12-31',
      concepto: 'Cierre Anual',
      cfdiUuid: null,
      origin: 'MANUAL',
      ejercicio: 2026,
      periodo: 13,
      movements: [
        { accountId: expenseMxnId, cargo: 0, abono: 500, concepto: 'Cierre' },
        { accountId: bankMxnId, cargo: 500, abono: 0, concepto: 'Resultado' }
      ]
    });
    db.prepare('UPDATE polizas SET origin = ? WHERE id = ?').run('CIERRE_ANUAL', closingPol.id);

    const res = reclassifyAccountMovements({
      companyId: company.id,
      fromAccountId: expenseMxnId,
      toAccountId: otherExpense.id,
      ejercicio: 2026,
      periodFrom: 13,
      periodTo: 13
    });
    expect(res.updatedMovementsCount).toBe(0);
  });

  test('initialBalance Option B: rejects < 0 on ACTIVO, allows < 0 on CAPITAL, rounds 100.555 -> 100.56', async () => {
    expect(() => normalizeAccountInitialBalance(-500, 'ACTIVO')).toThrow(/no permite saldo inicial negativo/i);
    expect(() => normalizeAccountInitialBalance(-500, 'PASIVO')).toThrow(/no permite saldo inicial negativo/i);
    expect(normalizeAccountInitialBalance(-500, 'CAPITAL')).toBe(-500);
    expect(normalizeAccountInitialBalance(100.555, 'ACTIVO')).toBe(100.56);

    const badRes = await api.request('/api/accounts', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        companyId: company.id,
        code: '102-01-998',
        name: 'Negativo Activo',
        parentCode: '102-01',
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        initialBalance: -100
      })
    });
    expect(badRes.status).toBe(400);
  });
});
