import { reviewGrossIva } from '../src/shared/engine/iva-retention-review';
import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import { db } from '../src/server/connection';
import { initDatabase, createCompanyRecord, getTaxParameters, setPeriodLock } from '../src/server/db';
import { fiscalRoutes } from '../src/server/routes/fiscal.routes';
import { getEffectiveCompanyRoleRepo } from '../src/server/repositories/workspace-permissions';
import { acceptPendingInvitesRepo, inviteWorkspaceMemberRepo } from '../src/server/repositories/workspace-members.repo';
import { computeFiscalWorkpaper, advanceCarryforwardTaxParameters } from '../src/shared/engine/fiscal.engine';
import { parseConceptLine } from '../src/views/fiscal-bancos/FiscalDossierForms';
import { principal, validateEvidence, summarizeFolio, type Evidence, type Dossier } from '../src/shared/fiscal-dossier';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { resolveFiscalAccount } from '../src/shared/engine/auto-poliza-account-resolver';
import { resolveRecibidoIsrRetentionAccount } from '../src/shared/engine/rep-accounting-lines';
import { buildPaymentRepMovements } from '../src/shared/engine/auto-poliza-rep-helpers';
import type { CfdiDocument, Poliza } from '../src/shared/types';

const rfc = 'AAA010101AAA';
const owner = 'despacho_ficticio';
function accredit(workspace: string, user: string, approver='responsable-independiente') {
  db.run(`INSERT INTO fiscal_staff_accreditations(workspace_id,user_id,approved_by,approved_at,reason)
    VALUES(?,?,?,CURRENT_TIMESTAMP,'Personal verificado en laboratorio')`,[workspace,user,approver]);
}
const evidence = (kind: Evidence['kind'], folio: string, amount: number, extra: Partial<Evidence> = {}) => ({
  action:'upload', pdf:Buffer.from('%PDF-1.4\n'+kind+'-'+folio+'-'+amount+'\n%%EOF').toString('base64'),
  data:{ kind, rfc, name:kind+'.pdf', folio, replaces:'', reason:'Cotejo de prueba', filedOn:kind==='receipt' ? '' : '2026-11-16', paidOn:'2026-11-16',
    reference:'BANK-'+folio, update:25, surcharge:36,
    concepts:kind==='ack' ? [] : [{code:'IVA-RET',cents:amount}], ...extra }
});
test('Expediente · saldo a favor y accesorios se conservan sin alterar el principal', () => {
  const parse = (line: string) => parseConceptLine(line, true);
  const concepts = [parse('iva 0 1250.10 0 0'), parse('IVA-RET 300 0 1.02 4')];
  const declaration = evidence('declaration','DESGLOSE',0,{ concepts, filedOn:'2024-03-15' }).data;
  validateEvidence(declaration,rfc,[]);
  expect(concepts).toEqual([
    { code:'IVA', cents:0, favor:125010, update:0, surcharge:0 },
    { code:'IVA-RET', cents:30000, favor:0, update:102, surcharge:400 },
  ]);
  expect(principal(declaration)).toBe(30000);
  expect(parse('iva-ret 15')).toEqual({ code:'IVA-RET', cents:1500 });
  expect(() => parse('IVA 10 0 2')).toThrow();
  expect(() => parseConceptLine('IVA 10 0 2 1',false)).toThrow();
  for (const line of ['IVA 1 1 0 0','IVA 0 1 0 1']) {
    expect(() => validateEvidence({...declaration, concepts:[parse(line)]},rfc,[])).toThrow(/saldo a favor/);
  }
  expect(() => validateEvidence({...declaration,kind:'receipt'},rfc,[])).toThrow(/saldo a favor/);
});

test('Expediente y Día 17 en SQLite · permisos, versiones, principales, duplicados y cierres', async () => {
  initDatabase();
  const company = createCompanyRecord({ name:'Ejemplo', rfc, regimenFiscal:'601', codigoPostal:'06600',
    currentYear:2026, currentPeriod:10, userId:owner });
  const id = company.id;
  const api = new Hono().route('/api',fiscalRoutes);
  for (const role of ['AUXILIAR','CLIENTE_LECTURA','CONTADOR']) {
    db.run("insert into workspace_members(id,workspace_id,user_id,email,role,status,invited_by,created_at,updated_at) values(?,?,?,?,?,'ACTIVO','owner','2026','2026')",
      [role+'-fiscal',owner,role,role+'@example.test',role]);
  }
  db.run("insert into company_member_access(id,company_id,member_id,created_at) values('fiscal',?,'CLIENTE_LECTURA-fiscal','2026')",[id]);
  async function request(cmd: object, role=owner, month=202610, code=200) {
    const result = await api.request('/api/fiscal-dossier',{ method:'POST',
      headers:{'Content-Type':'application/json','x-user-id':role},
      body:JSON.stringify({companyId:id,month,...cmd}) });
    const body = await result.json();
    expect(result.status, result.ok ? 'Respuesta del expediente' : JSON.stringify(body)).toBe(code);
    return body;
  }
  const list = {action:'list'};
  const original = evidence('declaration','F01',10000);
  await request(original,owner,202610,403);
  await request(list,owner,202610,403);
  const ownEmail = 'socio-expediente-ficticio@example.test';
  inviteWorkspaceMemberRepo({workspaceId:owner,email:ownEmail,role:'SOCIO',invitedBy:ownEmail});
  expect(acceptPendingInvitesRepo(owner,ownEmail).acceptedCount).toBe(1);
  expect(db.query('SELECT 1 FROM fiscal_staff_accreditations WHERE workspace_id=?').get(owner)).toBeNull();
  await request(original,owner,202610,403);
  for (const user of [owner,'AUXILIAR','CONTADOR','CLIENTE_LECTURA']) accredit(owner,user);
  await request(original,'CLIENTE_LECTURA',202610,403);
  await request(list,'CLIENTE_LECTURA',202610,403);
  await request(list,'despacho-ajeno',202610,403);
  await request({...original,pdf:'bm8='},owner,202610,400);
  await request(evidence('declaration','F01',10000,{rfc:'BBB010101BBB'}),owner,202610,400);
  const declaration = await request(original,'AUXILIAR');
  expect((await request(original)).duplicate).toBe(true);
  expect((await request({action:'download',id:declaration.id})).pdf).toBe(original.pdf);
  await request({action:'download',id:declaration.id},'CLIENTE_LECTURA',202610,403);
  await request({action:'download',id:declaration.id},owner,202609,400);
  await request(evidence('ack','F01',0));
  await request(evidence('receipt','F01',6000,{ concepts:[{code:'IVA-RET',cents:6000},{code:'ISR',cents:9999}] }));
  await request(evidence('receipt','F01',4000),owner,202610,400);
  const dossier: Dossier = await request(list);
  expect(dossier.documents).toHaveLength(3);
  const f = summarizeFolio(dossier.documents,'F01',10000);
  expect(f.paid).toBe(6000);
  expect(f.status).toBe('Pago pendiente o parcial');
  const data = { folio:'F01', documents:f.documents, previous:'', book:10000, validated:6000, deferred:6000, origins:'UUID-F01 POL-01',
    credit:4500, expense:1500, reason:'Parcial cotejado con banco y auxiliar' };
  const cmd = { action:'approve',data };
  const workpaper = (periodo: number) => computeFiscalWorkpaper({ company,ejercicio:2026,periodo,
    parameters:{...getTaxParameters(id,2026,periodo,owner),ivaRetenidoEnteradoMesAnterior:999,overrideIvaRetenidoEnterado:true},
    ingresosPeriodo:0, ingresosAcumuladosEjercicio:0, deduccionesAutorizadasPeriodo:0, ivaTrasladadoCobrado:100,
    ivaAcreditablePagado:0, isrRetenidoPorPagar:0, isrRetenidoFavorPeriodo:0, ivaRetenidoPorPagar:100, usdCfdis:[] });
  expect(workpaper(11).ivaDefinitivo.ivaAcreditablePagado).toBe(0);
  await request(cmd,'AUXILIAR',202610,403);
  await request({...cmd,data:{...data,deferred:10000,credit:4501}},owner,202610,400);
  await request({...cmd,data:{...data,documents:[]}},owner,202610,400);
  for (const period of [11,13]) {
    setPeriodLock(id,2026,period,true);
    await request(cmd,owner,202610,409);
    setPeriodLock(id,2026,period,false);
  }
  await request(cmd,'CONTADOR',202610,400);
  db.run("INSERT INTO polizas (id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,created_at) VALUES('pol-test',?,'EGRESO',999,'2026-10-01',2026,10,'Pago','2026-10-01')",[id]);
  for (const [code,dr,cr] of [['119-01-002',60,0],['216-01-002',0,60]] as const) {
    db.run("INSERT INTO poliza_movements (id,poliza_id,account_id,account_code,account_name,cargo,abono) SELECT ?, 'pol-test',id,code,name,?,? FROM accounts WHERE company_id=? AND code=?",[code,dr,cr,id,code]);
  }
  const journal: Dossier = await request(list);
  expect(journal.journal.map(row=>row.code).sort()).toEqual(['119-01-002','216-01-002']);
  const first = await request(cmd,'CONTADOR');
  await request(cmd,owner,202610,400);
  const wp = workpaper(11);
  expect(wp.ivaDefinitivo.ivaAcreditablePagado).toBe(45);
  expect(wp.ivaDefinitivo.ivaRetenidoEnteradoNoAcreditable).toBe(15);
  expect(workpaper(12).ivaDefinitivo.ivaAcreditablePagado).toBe(0);
  expect(workpaper(13).ivaDefinitivo.ivaAcreditablePagado).toBe(0);
  expect(advanceCarryforwardTaxParameters(wp.parameters,wp,12).ivaRetenidoEnteradoMesAnterior).toBe(0);
  await request({action:'approve',data:{...data,credit:3500,previous:first.id}});
  expect(workpaper(11).ivaDefinitivo.ivaAcreditablePagado).toBe(35);
  setPeriodLock(id,2026,10,true);
  await request(evidence('declaration','F02',0,{ replaces:declaration.id }));
  await request(evidence('ack','F02',0));
  const updated: Dossier = await request(list);
  expect(summarizeFolio(updated.documents,'F02',573334).status).toBe('Presentada con diferencia');
  expect(updated.reviews).toHaveLength(2);
  expect(workpaper(11).ivaDefinitivo.ivaAcreditablePagado).toBe(35);
  expect((await request({action:'download',id:declaration.id})).pdf).toBe(original.pdf);

  // 18 pares, 49 obligaciones y reintento de cada archivo. Los importes son ficticios.
  for (let i=0;i<18;i++) {
    const d = evidence('declaration','S'+i,0,{ concepts:Array.from({length:i<13 ? 3 : 2},(_,j)=>({ code:'C'+j,cents:j })) });
    for (const packet of [d,evidence('ack','S'+i,0)]) {
      await request(packet,owner,202609);
      expect((await request(packet,owner,202609)).duplicate).toBe(true);
    }
  }
  const pilot: Dossier = await request(list,owner,202609);
  expect(pilot.documents).toHaveLength(36);
  expect(pilot.documents.flatMap(x=>x.concepts)).toHaveLength(49);
  // Un destino presentado impide incluso sustituir una revisión previamente vigente.
  await request(evidence('declaration','IVA11',0,{concepts:[{code:'IVA',cents:0}]}),owner,202611);
  const docs = summarizeFolio(updated.documents,'F02').documents;
  await request({action:'approve',data:{...data,previous:updated.reviews[0]!.id,folio:'F02',documents:docs,
    validated:0,credit:0,expense:0}},owner,202610,400);
  expect(workpaper(11).ivaDefinitivo.ivaAcreditablePagado).toBe(35);
  db.run('DELETE FROM fiscal_evidence WHERE company_id=?',[id]);
  db.run('DELETE FROM companies WHERE id=?',[id]);
  db.run('DELETE FROM workspace_members WHERE workspace_id=?',[owner]);
  db.run('DELETE FROM fiscal_staff_accreditations WHERE workspace_id=?',[owner]);
});

test('Expediente · la acreditación debe corresponder al despacho, estar vigente y ser independiente', async () => {
  initDatabase();
  const api = new Hono().route('/api',fiscalRoutes);
  const ws = 'empresa-acreditacion';
  const uid = 'contador-acreditacion';
  db.exec('SAVEPOINT acreditacion_expediente');
  try {
    const { id } = createCompanyRecord({name:'Ejemplo',rfc,regimenFiscal:'601',codigoPostal:'06600',
      currentYear:2026,currentPeriod:10,userId:ws});
    db.run(`INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,invited_by,created_at,updated_at)
      VALUES('acreditado',?,?,'personal@example.test','CONTADOR','ACTIVO',?,'2026','2026')`,[ws,uid,ws]);
    async function send(cmd: object, code: number) {
      const response = await api.request('/api/fiscal-dossier',{method:'POST',
        headers:{'Content-Type':'application/json','x-user-id':uid},
        body:JSON.stringify({companyId:id,month:202610,...cmd})});
      expect(response.status).toBe(code);
      return response.json();
    }
    const list = {action:'list'};
    const original = evidence('declaration','F-ACRED',0);
    expect(getEffectiveCompanyRoleRepo(id,uid).role).toBe('CONTADOR');
    expect(db.query('SELECT 1 FROM fiscal_staff_accreditations WHERE workspace_id=?').get(ws)).toBeNull();
    await send({...original,approved_by:'responsable',accredited:true},403);
    accredit('ajeno',uid);
    accredit(ws,'otro-usuario');
    await send(list,403);
    accredit(ws,uid,uid);
    await send(original,403);
    expect(() => accredit(ws,uid)).toThrow();
    db.run('UPDATE fiscal_staff_accreditations SET approved_by=? WHERE workspace_id=? AND user_id=?',[ws,ws,uid]);
    await send(list,403);
    const update = (field: 'approved_by' | 'approved_at' | 'revoked_at' | 'reason', value: string) =>
      db.run(`UPDATE fiscal_staff_accreditations SET ${field}=? WHERE workspace_id=? AND user_id=?`,[value,ws,uid]);
    expect(() => update('approved_by',' ')).toThrow();
    expect(() => update('reason','\t ')).toThrow();
    expect(() => update('approved_at','fecha inválida')).toThrow();
    update('approved_at','2999-01-01T00:00:00Z');
    update('approved_by','responsable-independiente');
    await send(original,403);
    update('approved_at','2020-01-01T00:00:00Z');
    const { id: documentId } = await send(original,200);
    const download = {action:'download',id:documentId};
    expect((await send(list,200)).canApprove).toBe(true);
    expect((await send(download,200)).pdf).toBe(original.pdf);
    update('revoked_at',new Date().toISOString());
    for (const cmd of [original,list,download,{action:'approve'}]) await send(cmd,403);
    expect(getEffectiveCompanyRoleRepo(id,uid).role).toBe('CONTADOR');
    expect(db.query('SELECT id FROM fiscal_evidence WHERE company_id=?').all(id)).toEqual([{id:documentId}]);
  } finally {
    db.exec('ROLLBACK TO acreditacion_expediente');
    db.exec('RELEASE acreditacion_expediente');
  }
});

test('Expediente · ser propietario no sustituye la asignación del despacho ni eleva el rol', async () => {
  initDatabase();
  const api = new Hono().route('/api',fiscalRoutes);
  const uid = 'prop-fiscal-cliente';
  const ws = 'ws_'+uid.slice(0,8);
  const email = 'cliente@example.test';
  const create = (code: string, userId=uid) => createCompanyRecord({name:'Ejemplo', rfc:code, regimenFiscal:'601',
    codigoPostal:'06600', currentYear:2026, currentPeriod:10, userId}).id;
  const original = evidence('declaration','F-PRIVADO',0,{rfc:'BBB010101BBB'});
  const list = {action:'list'};
  const approve = {action:'approve'};
  db.exec('SAVEPOINT permisos_expediente');
  try {
    const id = create('BBB010101BBB');
    const other = create('CCC010101CCC');
    async function send(cmd: object, code: number, companyId=id) {
      const result = await api.request('/api/fiscal-dossier',{method:'POST',
        headers:{'Content-Type':'application/json','x-user-id':uid,'x-user-email':email},
        body:JSON.stringify({companyId,month:202610,...cmd})});
      expect(result.status).toBe(code);
      return result.json();
    }
    db.run(`INSERT INTO workspace_members(id,workspace_id,user_id,email,role,access_scope,status,invited_by,created_at,updated_at)
      VALUES('privado',?,?,?,'CLIENTE_LECTURA','RESTRICTED','ACTIVO','admin','2026','2026')`,[ws,uid,email]);
    db.run(`INSERT INTO company_member_access(id,company_id,member_id,user_id,role_override,created_at)
      VALUES('acceso-privado',?,'privado',?,'CONTADOR','2026')`,[id,uid]);
    accredit(ws,uid);
    expect(getEffectiveCompanyRoleRepo(id,uid).role).toBe('OWNER');
    for (const cmd of [original,list,approve]) await send(cmd,403);
    db.run("UPDATE workspace_members SET role='SOCIO' WHERE id='privado'");
    db.run("UPDATE company_member_access SET role_override='CLIENTE_LECTURA' WHERE member_id='privado'");
    await send(original,403);
    db.run("UPDATE company_member_access SET role_override='AUXILIAR' WHERE member_id='privado'");
    expect((await send(list,200)).canApprove).toBe(false);
    await send(approve,403);
    const doc = await send(original,200);
    expect(doc.duplicate).toBeUndefined();
    const download = {action:'download',id:doc.id};
    await send(list,403,other);
    db.run("UPDATE workspace_members SET access_scope='ALL_COMPANIES' WHERE id='privado'");
    await send(list,403,other);
    db.run("UPDATE company_member_access SET user_id='ajeno', role_override='CONTADOR' WHERE member_id='privado'");
    await send(download,403);
    db.run("UPDATE company_member_access SET user_id=NULL WHERE member_id='privado'");
    expect((await send(list,200)).canApprove).toBe(true);
    db.run("DELETE FROM company_member_access WHERE member_id='privado'");
    db.run("UPDATE workspace_members SET access_scope='RESTRICTED' WHERE id='privado'");
    await send(list,403);
    db.run("UPDATE workspace_members SET access_scope='ALL_COMPANIES', user_id=NULL WHERE id='privado'");
    await send(download,403);
    db.run("UPDATE workspace_members SET user_id=?, workspace_id='otro-despacho' WHERE id='privado'",[uid]);
    await send(list,403);
    db.run("UPDATE workspace_members SET workspace_id=? WHERE id='privado'",[ws]);
    db.run(`INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,invited_by,created_at,updated_at)
      VALUES('duplicado',?,?,'otro@example.test','AUXILIAR','ACTIVO','admin','2026','2026')`,[ws,uid]);
    await send(download,403);
    db.run("DELETE FROM workspace_members WHERE id='duplicado'");
    db.run("INSERT INTO admin_user_overrides(user_id,status,updated_at) VALUES(?,'SUSPENDIDO','2026')",[uid]);
    for (const cmd of [list,download,original,approve]) await send(cmd,403);
    db.run("UPDATE admin_user_overrides SET status='ACTIVO',platform_role='BILLING_OPS' WHERE user_id=?",[uid]);
    await send(download,403);
    db.run('DELETE FROM admin_user_overrides WHERE user_id=?',[uid]);
    expect((await send(download,200)).pdf).toBe(original.pdf);
    db.exec('CREATE TABLE IF NOT EXISTS user_profiles (id TEXT PRIMARY KEY, status TEXT)');
    await send(list,403);
    db.run("INSERT INTO user_profiles(id,status) VALUES(?,'SUSPENDIDO')",[uid]);
    await send(download,403);
    db.run("UPDATE user_profiles SET status='ACTIVO' WHERE id=?",[uid]);
    expect((await send(list,200)).canApprove).toBe(true);
    for (const status of ['REVOCADO','INVITADO']) {
      db.run("UPDATE workspace_members SET status=? WHERE id='privado'",[status]);
      await send(download,403);
    }
    db.run("UPDATE workspace_members SET status='ACTIVO' WHERE id='privado'");
    create('DDD010101DDD',uid+'-coincide-prefijo');
    await send(download,403);
    expect(getEffectiveCompanyRoleRepo(id,uid).role).toBe('OWNER');
  } finally {
    db.exec('ROLLBACK TO permisos_expediente');
    db.exec('RELEASE permisos_expediente');
  }
});

test('Catálogo heredado y REP con deducibilidad de 50%', () => {
  const { accounts } = createMockCatalog();
  expect(() => resolveFiscalAccount(accounts.filter(x=>x.code!=='119-01-002'),'IVA_RETENIDO_PENDIENTE_ENTERO')).toThrow('119-01-002');
  const doc = { direction:'RECIBIDO', tipoComprobante:'P', moneda:'MXN', tipoCambio:1, total:1120,
    ivaTrasladado:160, ivaRetenido:40, isrRetenido:0, xmlRaw:'', subtotal:1000 } as CfdiDocument;
  const catalog = [...accounts, { ...accounts.find(a=>a.code==='216-01-002')!, id:'pend', code:'216-02-002', name:'IVA retenido PPD' }];
  expect(() => buildPaymentRepMovements(doc,accounts)).toThrow('216-02-002');
  const { movements } = buildPaymentRepMovements(doc,catalog,{deductiblePct:50});
  expect(movements.find(m=>m.accountCode==='119-01-002')?.cargo).toBe(20);
  expect(movements.find(m=>m.accountCode.startsWith('118-'))?.cargo).toBe(60);
  expect(movements.find(m=>m.accountCode==='216-01-002')?.abono).toBe(40);
  expect(movements.reduce((s,m)=>s+m.cargo-m.abono,0)).toBe(0);
  const multi = { ...doc, relatedDocs:['A','B'].map(idDocumento => ({
    idDocumento, numParcialidad:1, impSaldoAnt:1120, impPagado:560, impSaldoInsoluto:560
  })) };
  const meta = { totalMxn:1120, ivaTrasladadoMxn:160, ivaRetenidoMxn:40 };
  const split = buildPaymentRepMovements(multi,catalog,{ relatedDocsMetaByUuid:{
    A:{...meta,deductiblePct:100},B:{...meta,deductiblePct:50}
  }}).movements;
  expect(split.find(m=>m.accountCode==='119-01-002')?.cargo).toBe(30);
  expect(split.find(m=>m.accountCode.startsWith('118-'))?.cargo).toBe(90);
  expect(() => buildPaymentRepMovements(multi,catalog)).toThrow('desglose');
  const imss = {...catalog.at(-1)!,code:'216-01-005',name:'IMSS',satGroupCode:'216.11'};
  expect(() => resolveRecibidoIsrRetentionAccount({...doc,isrRetenido:12.5},[...catalog,imss])).toThrow('RESICO');
});

test('La revisión 118/216 identifica un bruto sin restar retenciones ajenas ni duplicar las separadas', () => {
  const doc = { uuid:'PRUEBA', polizaId:'P1', companyId:'abc', statusSat:'VIGENTE', direction:'RECIBIDO',
    tipoComprobante:'I', metodoPago:'PUE', moneda:'MXN', ivaTrasladado:160, ivaRetenido:40 } as CfdiDocument;
  const pol = { id:'P1', companyId:'abc', folio:7, movements:[
    { accountCode:'118-01-001',cargo:160,abono:0 }, { accountCode:'216-01-002',cargo:0,abono:40 }
  ] } as Poliza;
  expect(reviewGrossIva([doc],[pol])).toEqual([{folio:7,uuid:doc.uuid,amount:40}]);
  expect(reviewGrossIva([{ ...doc, companyId:'otro' }],[pol])).toHaveLength(0);
  expect(reviewGrossIva([{ ...doc, metodoPago:'PPD' }],[pol])).toHaveLength(0);
  expect(reviewGrossIva([doc],[{ ...pol, cfdiUuids:['PRUEBA','OTRO'] }])).toHaveLength(0);
  pol.movements[0]!.cargo=120;
  pol.movements.push({...pol.movements[0]!,accountCode:'119-01-002',cargo:40});
  expect(reviewGrossIva([doc],[pol])).toHaveLength(0);
});
