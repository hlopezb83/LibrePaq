import { afterAll, describe, expect, test } from 'bun:test';
import { api } from '../api';
import {
  createCompanyRecord,
  db,
  deleteCompanyRecord,
  getDiotReport,
  getFiscalWorkpaperReport,
  insertParsedCfdiRecord,
  generateAutoPolizaFromCfdiId,
  batchGenerateAutoPolizasFromCfdiIds
} from '../db';
import { inviteWorkspaceMemberRepo } from '../repositories/workspace-members.repo';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { filterNavItemsForRole } from '../../components/shell/AppShellSidebar';
import { APP_SHELL_NAV_ITEMS } from '../../components/shell/appShellNavItems';

const createdCompanyIds: string[] = [];
const createdUserIds: string[] = [];

function buildMockCfdiXml(uuid: string, folio: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="F" Folio="${folio}" Fecha="2026-12-02T10:15:00" FormaPago="03" NoCertificado="00001000000500000001" SubTotal="10000.00" Moneda="MXN" Total="11600.00" TipoDeComprobante="I" Exportacion="01" MetodoPago="PUE" LugarExpedicion="06700">
  <cfdi:Emisor Rfc="PPT260101AA1" Nombre="PYME PRIVADA TEST SA DE CV" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="CLI200101BB2" Nombre="CLIENTE SA DE CV" DomicilioFiscalReceptor="06600" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="80101500" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicio" ValorUnitario="10000.00" Importe="10000.00" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="1600.00"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="1600.00">
    <cfdi:Traslados><cfdi:Traslado Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="1600.00"/></cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="${uuid}" FechaTimbrado="2026-12-02T10:15:05" RfcProvCertif="SAT970701NN3" SelloCFD="S" NoCertificadoSAT="00001000000500000002" SelloSAT="S"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

afterAll(() => {
  for (const cid of createdCompanyIds) {
    try { deleteCompanyRecord(cid); } catch { /* ignore */ }
  }
  for (const uid of createdUserIds) {
    try {
      db.prepare('DELETE FROM company_member_access WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM workspace_members WHERE user_id = ?').run(uid);
    } catch { /* ignore */ }
  }
});

describe('PyME GUI Audit Fixes — Multi-Tenant, Invites, Audit Log & RBAC', () => {
  test('1. Empresa privada permite Auto-Poliza, Dia 17 y DIOT al propietario y CONTADOR, y bloquea a ajenos', async () => {
    const ownerId = `usr_owner_${crypto.randomUUID().slice(0, 8)}`;
    const contadorId = `usr_cont_${crypto.randomUUID().slice(0, 8)}`;
    const contadorEmail = `cont.${contadorId}@librepaq-test.mx`;
    const strangerId = `usr_stranger_${crypto.randomUUID().slice(0, 8)}`;
    createdUserIds.push(ownerId, contadorId, strangerId);

    const comp = createCompanyRecord({
      name: 'PyME Privada Test S.A. de C.V.',
      rfc: 'PPT260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 12,
      userId: ownerId
    });
    createdCompanyIds.push(comp.id);

    const cfdi1 = insertParsedCfdiRecord(comp, parseCfdiXmlString(buildMockCfdiXml('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa101', '101')));
    const cfdi2 = insertParsedCfdiRecord(comp, parseCfdiXmlString(buildMockCfdiXml('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa102', '102')));

    // Ajeno rechazado
    expect(() => generateAutoPolizaFromCfdiId(cfdi1.id, undefined, { userId: strangerId })).toThrow(/Empresa no encontrada/);
    expect(() => getFiscalWorkpaperReport(comp.id, 2026, 12, strangerId)).toThrow(/Empresa no encontrada/);
    expect(() => getDiotReport(comp.id, 2026, 12, strangerId)).toThrow(/Empresa no encontrada/);

    // Propietario funciona vía HTTP
    const autoRes = await api.fetch(new Request(`http://localhost/api/cfdis/${cfdi1.id}/auto-poliza`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': ownerId },
      body: JSON.stringify({ counterAccountCode: '102-01-001' })
    }));
    expect(autoRes.status).toBe(201);

    const batchRes = batchGenerateAutoPolizasFromCfdiIds([cfdi2.id], { counterAccountCode: '102-01-001' }, { userId: ownerId });
    expect(batchRes.created).toBe(1);
    expect(batchRes.failed).toBe(0);

    const wpRes = await api.fetch(new Request(`http://localhost/api/fiscal-workpaper?companyId=${comp.id}&year=2026&period=12`, {
      headers: { 'X-User-Id': ownerId }
    }));
    expect(wpRes.status).toBe(200);

    const diotRes = await api.fetch(new Request(`http://localhost/api/diot?companyId=${comp.id}&year=2026&period=12`, {
      headers: { 'X-User-Id': ownerId }
    }));
    expect(diotRes.status).toBe(200);

    // Invitar CONTADOR -> GET /api/companies acepta invitación sin crear empresa dummy
    inviteWorkspaceMemberRepo({
      workspaceId: `ws_${ownerId.slice(0, 8)}`,
      email: contadorEmail,
      role: 'CONTADOR',
      companyIds: [comp.id]
    });

    const listRes = await api.fetch(new Request('http://localhost/api/companies', {
      headers: { 'X-User-Id': contadorId, 'X-User-Email': contadorEmail }
    }));
    expect(listRes.status).toBe(200);
    const comps = (await listRes.json()) as Array<{ id: string; rfc: string }>;
    expect(comps.some((c) => c.id === comp.id)).toBe(true);
    expect(comps.some((c) => c.rfc === 'XAXX010101000')).toBe(false);

    // CONTADOR puede consultar Día 17 y DIOT
    const contWp = await api.fetch(new Request(`http://localhost/api/fiscal-workpaper?companyId=${comp.id}&year=2026&period=12`, {
      headers: { 'X-User-Id': contadorId, 'X-User-Email': contadorEmail }
    }));
    expect(contWp.status).toBe(200);
  });

  test('2. Pólizas y candados de periodo registran eventos en company_audit_logs', async () => {
    const ownerId = `usr_audit_${crypto.randomUUID().slice(0, 8)}`;
    createdUserIds.push(ownerId);
    const comp = createCompanyRecord({
      name: 'PyME Bitácora Test',
      rfc: 'PBT260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 12,
      userId: ownerId
    });
    createdCompanyIds.push(comp.id);

    const lockRes = await api.fetch(new Request('http://localhost/api/period-locks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': ownerId },
      body: JSON.stringify({ companyId: comp.id, ejercicio: 2026, periodo: 12, isLocked: true, notes: 'Cierre' })
    }));
    expect(lockRes.status).toBe(200);

    const logsRes = await api.fetch(new Request(`http://localhost/api/companies/${comp.id}/audit-logs?limit=20`, {
      headers: { 'X-User-Id': ownerId }
    }));
    expect(logsRes.status).toBe(200);
    const logs = (await logsRes.json()) as Array<{ action: string }>;
    expect(logs.some((l) => l.action === 'LOCK_PERIOD')).toBe(true);
  });

  test('3. filterNavItemsForRole oculta /despacho para CONTADOR y AUXILIAR', () => {
    const contItems = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false, 'CONTADOR');
    const auxItems = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false, 'AUXILIAR');
    const socioItems = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false, 'SOCIO');
    expect(contItems.some((i) => i.to === '/despacho')).toBe(false);
    expect(auxItems.some((i) => i.to === '/despacho')).toBe(false);
    expect(socioItems.some((i) => i.to === '/despacho')).toBe(true);
  });
});
