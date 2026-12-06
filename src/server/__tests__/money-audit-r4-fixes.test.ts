import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { api } from '../api';
import { db } from '../connection';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import { createAccountRecord, getAccounts } from '../repositories/accounts.repo';
import {
  acceptPendingInvitesRepo,
  assignCompanyAccessRepo,
  inviteWorkspaceMemberRepo
} from '../repositories/workspace-members.repo';
import { buildAutoPolizaPlan } from '../../shared/engine/auto-poliza.engine';
import { buildExchangeFluctuationMovements } from '../../shared/engine/tax-provision.engine';
import { computeCxcCxpAging } from '../../shared/engine/cxc-cxp.engine';
import { computeDiotReportData } from '../../shared/engine/diot.engine';
import type { Account, CfdiDocument, Company, FiscalWorkpaperResponse } from '../../shared/types';

describe('Round 4 Money, Multimoneda USD, RBAC & Validation Fixes', () => {
  const ownerId = 'usr_r4_owner_101';
  const ownerEmail = 'socio.r4@despacho.mx';
  const auxId = 'usr_r4_aux_202';
  const auxEmail = 'aux.r4@despacho.mx';
  let company!: Company;
  let accounts: Account[] = [];
  let bankUsdId = '';
  let provUsdId = '';

  const ownerHeaders = { 'Content-Type': 'application/json', 'X-User-Id': ownerId, 'X-User-Email': ownerEmail };
  const auxHeaders = { 'Content-Type': 'application/json', 'X-User-Id': auxId, 'X-User-Email': auxEmail };

  beforeAll(() => {
    initDatabase();
    company = createCompanyRecord({
      name: 'Auditoría R4 S.A. de C.V.',
      rfc: 'AAA010101AAA',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 12,
      userId: ownerId,
      catalogPreset: 'SAT_STANDARD'
    });

    const wsId = `ws_${ownerId.slice(0, 8)}`;
    const member = inviteWorkspaceMemberRepo({ workspaceId: wsId, email: auxEmail, role: 'AUXILIAR', invitedBy: ownerEmail });
    acceptPendingInvitesRepo(auxId, auxEmail);
    assignCompanyAccessRepo({ workspaceId: wsId, memberId: member.id, companyIds: [company.id] });

    const baseAccs = getAccounts(company.id);
    const bankParent = baseAccs.find((a) => a.isAffectable && a.code.startsWith('102'))?.parentCode ?? null;
    const provParent = baseAccs.find((a) => a.isAffectable && a.code.startsWith('201'))?.parentCode ?? null;
    bankUsdId = createAccountRecord({
      companyId: company.id, code: `${bankParent || '102'}-902`, name: 'Bancos USD', parentCode: bankParent,
      type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.02', currency: 'USD', initialBalance: 0
    }).id;
    provUsdId = createAccountRecord({
      companyId: company.id, code: `${provParent || '201'}-902`, name: 'Proveedores USD', parentCode: provParent,
      type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '201.02', currency: 'USD', initialBalance: 0
    }).id;
    accounts = getAccounts(company.id);
  });

  afterAll(() => {
    if (company?.id) deleteCompanyRecord(company.id, ownerId);
  });

  test('USD REP uses historical TC for counterparty abonoMe/cargoMe and handles moneda XXX', () => {
    const provUsd = accounts.find((a) => a.id === provUsdId)!;
    const bankUsd = accounts.find((a) => a.id === bankUsdId)!;
    const repCfdi: CfdiDocument = {
      id: 'cfdi_rep_usd', companyId: company.id, uuid: 'DE301099-2026-412F-9A11-434500000905',
      serie: 'REP', folio: '905', fecha: '2026-12-10', direction: 'RECIBIDO', tipoComprobante: 'P',
      emisorRfc: 'SNM1908124L9', emisorNombre: 'Cloud USD', receptorRfc: company.rfc, receptorNombre: company.name,
      conceptoPrincipal: 'Pago USD', claveProdServ: '84111506', moneda: 'XXX', tipoCambio: 19,
      subtotal: 0, descuento: 0, ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0, total: 1000,
      metodoPago: 'PUE', formaPago: '03', usoCfdi: 'CP01', uuidRelacionado: 'DE301099-2026-412F-9A11-434500000901',
      relatedDocs: [{ idDocumento: 'DE301099-2026-412F-9A11-434500000901', monedaDr: 'USD', equivalenciaDr: 1, numParcialidad: 1, impSaldoAnt: 1000, impPagado: 1000, impSaldoInsoluto: 0, pagoMoneda: 'USD', pagoTipoCambio: 19 }],
      xmlRaw: '',
      statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-10'
    };

    const plan = buildAutoPolizaPlan(repCfdi, accounts, {
      operationAccountCode: provUsd.code,
      counterAccountCode: bankUsd.code,
      relatedOriginalTipoCambio: 20,
      relatedOriginalTipoCambioByUuid: { 'DE301099-2026-412F-9A11-434500000901': 20 },
      relatedIsPpd: true
    });

    const provMov = plan.movements.find((m) => m.accountId === provUsd.id);
    const bankMov = plan.movements.find((m) => m.accountId === bankUsd.id);
    expect(provMov?.cargo).toBe(20000);
    expect(provMov?.cargoMe).toBe(1000);
    expect(bankMov?.abono).toBe(19000);
    expect(bankMov?.abonoMe).toBe(1000);
    expect(plan.isBalanced).toBe(true);
  });

  test('buildExchangeFluctuationMovements keeps 102 USD diff isolated from PPD diffCents and rejects tcDof <= 0', () => {
    const provUsd = accounts.find((a) => a.id === provUsdId)!;
    const bankUsd = accounts.find((a) => a.id === bankUsdId)!;
    const wpBase = {
      fluctuacionCambiaria: { diferenciaCambiariaMxn: -500, tipoCambioPromedioRegistro: 20, tipoCambioDofCierre: 0, saldoMonedaExtranjeraUsd: -100 }
    } as unknown as FiscalWorkpaperResponse;

    expect(() => buildExchangeFluctuationMovements(wpBase, accounts)).toThrow(/mayor a cero/i);

    const wpValid = {
      fluctuacionCambiaria: { diferenciaCambiariaMxn: -500, tipoCambioPromedioRegistro: 20, tipoCambioDofCierre: 21, saldoMonedaExtranjeraUsd: -500 }
    } as unknown as FiscalWorkpaperResponse;
    const res = buildExchangeFluctuationMovements(
      wpValid,
      accounts.map((a) => (a.id === bankUsd.id ? { ...a, initialBalance: 2000, finalBalance: 2000 } : a.id === provUsd.id ? { ...a, initialBalance: 10000, finalBalance: 10000 } : a)),
      { meBalancesByAccountId: new Map([[bankUsd.id, 100]]) }
    );
    const provFx = res.movements.find((m) => m.accountId === provUsd.id);
    expect(provFx?.abono).toBe(500);
  });

  test('RBAC: AUXILIAR gets 403 on batch-auto-poliza, verify-sat-batch, POST /third-parties; bank poliza creates BORRADOR', async () => {
    db.prepare(`
      INSERT INTO cfdi_documents (
        id, company_id, uuid, serie, folio, fecha, direction, tipo_comprobante,
        emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre,
        concepto_principal, clave_prod_serv, moneda, tipo_cambio,
        subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total,
        metodo_pago, forma_pago, uso_cfdi, xml_raw, status_sat
      ) VALUES (?, ?, ?, 'F', '1', '2026-12-10', 'RECIBIDO', 'I', 'SNM1908124L9', 'Prov', ?, ?, 'Gasto', '80101500', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', '<cfdi:Comprobante/>', 'VIGENTE')
    `).run('cfdi_r4_rbac_1', company.id, 'DE301099-2026-412F-9A11-434500000999', company.rfc, company.name);

    expect((await api.request('/api/cfdis/batch-auto-poliza', { method: 'POST', headers: auxHeaders, body: JSON.stringify({ cfdiIds: ['cfdi_r4_rbac_1'] }) })).status).toBe(403);
    expect((await api.request(`/api/companies/${company.id}/cfdis/verify-sat-batch`, { method: 'POST', headers: auxHeaders, body: JSON.stringify({ cfdiIds: [] }) })).status).toBe(403);
    expect((await api.request('/api/third-parties', { method: 'POST', headers: auxHeaders, body: JSON.stringify({ companyId: company.id, rfc: 'GIN940315SAT', nombre: 'Test' }) })).status).toBe(403);

    const bankAcc = accounts.find((a) => a.isAffectable && a.code.startsWith('102') && a.currency === 'MXN')!;
    const expAcc = accounts.find((a) => a.isAffectable && a.code.startsWith('601'))!;
    const addRes = await api.request('/api/bank-reconciliation/lines', {
      method: 'POST', headers: auxHeaders,
      body: JSON.stringify({ companyId: company.id, accountId: bankAcc.id, lines: [{ fecha: '2026-12-10', descripcion: 'Pago', referencia: 'R1', cargoBanco: 116, abonoBanco: 0 }] })
    });
    expect(addRes.status).toBe(201);
    const addJson = (await addRes.json()) as { statementLines?: Array<{ id: string }> };
    const lineId = addJson.statementLines?.[0]?.id ?? '';
    expect(lineId.length).toBeGreaterThan(0);
    const bankRes = await api.request(`/api/bank-reconciliation/${lineId}/create-poliza`, {
      method: 'POST', headers: auxHeaders, body: JSON.stringify({ companyId: company.id, counterAccountCode: expAcc.code, desglosarIva: true })
    });
    expect(bankRes.status).toBe(200);
    const body = (await bankRes.json()) as { createdPolizaId: string };
    const row = db.query('SELECT review_status FROM polizas WHERE id = ?').get(body.createdPolizaId) as { review_status: string };
    expect(row.review_status).toBe('BORRADOR');
  });

  test('Validators: tipo ORDEN accepted; fixed-assets & period-locks reject invalid numbers; CxC/CxP multi-UUID & DIOT $0', async () => {
    const acc1 = accounts.find((a) => a.isAffectable && a.code.startsWith('102'))!;
    const acc2 = accounts.find((a) => a.isAffectable && a.code.startsWith('601'))!;
    const ordenRes = await api.request('/api/polizas', {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({
        companyId: company.id, tipo: 'ORDEN', fecha: '2026-12-15', concepto: 'Cuenta de Orden',
        movements: [{ accountId: acc1.id, cargo: 100, abono: 0 }, { accountId: acc2.id, cargo: 0, abono: 100 }]
      })
    });
    expect(ordenRes.status).toBe(201);

    expect((await api.request('/api/fixed-assets', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ companyId: company.id, codigo: 'FA1', nombre: 'Bad', tasaAnualPct: 250 }) })).status).toBe(400);
    expect((await api.request('/api/period-locks', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ companyId: company.id, ejercicio: 2026, periodo: 99, isLocked: true }) })).status).toBe(400);

    const aging = computeCxcCxpAging({
      companyId: company.id,
      asOfIso: '2026-12-31',
      cfdis: [
        { id: 'i1', companyId: company.id, uuid: 'U1', serie: 'F', folio: '1', fecha: '2026-12-01', direction: 'EMITIDO', tipoComprobante: 'I', emisorRfc: company.rfc, emisorNombre: company.name, receptorRfc: 'GIN940315SAT', receptorNombre: 'Cli', conceptoPrincipal: 'V', claveProdServ: '80101500', moneda: 'MXN', tipoCambio: 1, subtotal: 100, descuento: 0, ivaTrasladado: 16, isrRetenido: 0, ivaRetenido: 0, total: 116, metodoPago: 'PPD', formaPago: '99', usoCfdi: 'G03', uuidRelacionado: null, xmlRaw: '', statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-01' },
        { id: 'i2', companyId: company.id, uuid: 'U2', serie: 'F', folio: '2', fecha: '2026-12-01', direction: 'EMITIDO', tipoComprobante: 'I', emisorRfc: company.rfc, emisorNombre: company.name, receptorRfc: 'GIN940315SAT', receptorNombre: 'Cli', conceptoPrincipal: 'V', claveProdServ: '80101500', moneda: 'MXN', tipoCambio: 1, subtotal: 100, descuento: 0, ivaTrasladado: 16, isrRetenido: 0, ivaRetenido: 0, total: 116, metodoPago: 'PPD', formaPago: '99', usoCfdi: 'G03', uuidRelacionado: null, xmlRaw: '', statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-01' },
        { id: 'nc1', companyId: company.id, uuid: 'NC1', serie: 'NC', folio: '1', fecha: '2026-12-05', direction: 'EMITIDO', tipoComprobante: 'E', emisorRfc: company.rfc, emisorNombre: company.name, receptorRfc: 'GIN940315SAT', receptorNombre: 'Cli', conceptoPrincipal: 'NC', claveProdServ: '80101500', moneda: 'MXN', tipoCambio: 1, subtotal: 100, descuento: 0, ivaTrasladado: 16, isrRetenido: 0, ivaRetenido: 0, total: 116, metodoPago: 'PPD', formaPago: '99', usoCfdi: 'G02', uuidRelacionado: 'U1, U2', xmlRaw: '', statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-05' }
      ]
    });
    expect(aging.cxcTotal).toBe(116);

    const diot = computeDiotReportData({
      company, ejercicio: 2026, periodo: 12,
      cfdis: [{ id: 'z1', companyId: company.id, uuid: 'Z1', serie: 'Z', folio: '1', fecha: '2026-12-05', direction: 'RECIBIDO', tipoComprobante: 'I', emisorRfc: 'SNM1908124L9', emisorNombre: 'Zero', receptorRfc: company.rfc, receptorNombre: company.name, conceptoPrincipal: 'Zero', claveProdServ: '80101500', moneda: 'MXN', tipoCambio: 1, subtotal: 0, descuento: 0, ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0, total: 0, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'G03', uuidRelacionado: null, xmlRaw: '', statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-05' }],
      polizaIdsInPeriod: new Set(), trialBalance: [], thirdParties: []
    });
    expect(diot.unpostedPaidCfdisCount).toBe(0);
  });
});
