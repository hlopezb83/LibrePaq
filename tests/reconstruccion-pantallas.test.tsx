import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as auth from '../src/context/AuthContext';
import * as companies from '../src/context/CompanyContext';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import type { Dossier, DocumentRow } from '../src/shared/fiscal-dossier';
import { ContenidoEjercicio, ReconstruccionEjercicio } from '../src/views/reconstruccion/ReconstruccionEjercicio';
import { vigente } from '../src/views/reconstruccion/SoportesEjercicio';
import { Workspace } from '../src/views/LibreCargaView';
import { EstadoDeReportes } from '../src/views/EstadoDeReportes';
import { useVistaReportes } from '../src/views/ReportesView';
import { controls } from './fiscal-bancos-elementos';
import { exercise } from './fiscal-bancos-transiciones';
import { screenState } from './fiscal-bancos-render';
import { reportData } from './reportes-escenarios';

const scope = { companyId:'prueba-aislada', year:2026, period:13 };
const proof = {
  id:crypto.randomUUID(),month:202512,name:'Soporte simulado',kind:'support',
  digest:'sha256:' + 'e'.repeat(64),label:'Diciembre previo · Preparación de bancos'
};
const bank = {
  bankId:crypto.randomUUID(), bank:'Banco simulado', last4:'1122',currency:'USD' as const
};

function sample(permission: RebuildWorkspace['permission']): RebuildWorkspace {
  const company = scope.companyId;
  const year = scope.year;
  const account = {
    code:'102-01-001',name:'Anterior',currency:'MXN',id:crypto.randomUUID(),bankId:null,
    parent:null,isBank:true,postable:true,opening:'0.00',months:[]
  };
  const request = crypto.randomUUID();
  return {
    company,year,permission,documents:[proof],banks:[bank],statements:[],blocked:false,
    links:[{ revision:2,operation:'bank',documentId:proof.id,valid:true,request }],
    model:{
      company,year,permission,simulation:true,sourceChanged:false,sourceDigest:'a'.repeat(64),
      run:crypto.randomUUID(),revision:2,receiptRevision:2,request,capturedAt:'2026-01-01T00:00:00Z',
      books:{
        snapshot:{ id:crypto.randomUUID(),journals:0,accounts:[account] },
        draft:{ id:crypto.randomUUID(),journals:0,accounts:[] }
      },
      cash:{ lines:[],movements:[],groups:[],clearances:[],openings:[] }
    }
  };
}

function view(workspace: RebuildWorkspace) {
  return renderToStaticMarkup(<ContenidoEjercicio workspace={workspace} period={scope.period}
    busy={false} send={async () => { throw Error('La consulta no debe escribir'); }} />);
}

test('Dossier de Cierre e Integraciones usan la misma empresa y ejercicio, incluso en ajustes', () => {
  const { current } = reportData();
  const company = { ...current.company,id:scope.companyId,currentYear:scope.year,currentPeriod:scope.period };
  const data = { ...current,company,ejercicio:scope.year,periodo:scope.period };
  const state = { ...screenState(useVistaReportes),data,safeActiveTab:'ENTREGABLES' as const,
    isLoading:false,isError:false,isReadOnlyClient:false };
  const [bridge] = exercise(() => Workspace({ company,manage:false }),[]);
  expect(controls(bridge,ReconstruccionEjercicio)).toEqual([scope]);
  expect(controls(EstadoDeReportes(state),ReconstruccionEjercicio)).toEqual([scope]);
  expect(controls(EstadoDeReportes({...state,safeActiveTab:'BALANZA'}),ReconstruccionEjercicio)).toEqual([]);
  expect(controls(EstadoDeReportes({...state,isReadOnlyClient:true}),ReconstruccionEjercicio)).toEqual([]);
});

test('La autorización depende del actor, rol, empresa, año y periodo activos, incluido el 13', () => {
  const identity = { user:{id:'auxiliar'},loading:false,isSuspended:false,hasAdminAccess:false,isGuest:false };
  const session = {
    actorId:identity.user.id, effectiveCompanyRole:'AUXILIAR', activeCompanyId:scope.companyId,
    activeCompany:{ id:scope.companyId,name:'Empresa de prueba',rfc:'FICTICIO',currentYear:scope.year,currentPeriod:scope.period },
    isRoleResolving:false,isReadOnlyClient:false,isReadOnlySupportMode:false
  };
  const user = spyOn(auth,'useOptionalAuth').mockReturnValue(identity as ReturnType<typeof auth.useOptionalAuth>);
  const org = spyOn(companies,'useOptionalCompany').mockReturnValue(session as ReturnType<typeof companies.useOptionalCompany>);
  try {
    const element = ReconstruccionEjercicio(scope)!;
    expect(element).toBeTruthy();
    expect(renderToStaticMarkup(element)).toBe(''); // El rol local aún no acredita el permiso anual.
    for (const change of [{companyId:'ajena'},{year:2027},{period:12}]) {
      expect(ReconstruccionEjercicio({...scope,...change})).toBeNull();
    }
    for (const flag of ['isRoleResolving','isReadOnlyClient','isReadOnlySupportMode'] as const) {
      session[flag] = true;
      expect(ReconstruccionEjercicio(scope)).toBeNull();
      session[flag] = false;
    }
    for (const flag of ['isGuest','loading','isSuspended','hasAdminAccess'] as const) {
      identity[flag] = true;
      expect(ReconstruccionEjercicio(scope)).toBeNull();
      identity[flag] = false;
    }
    session.effectiveCompanyRole = 'CLIENTE_LECTURA';
    expect(ReconstruccionEjercicio(scope)).toBeNull();
    session.effectiveCompanyRole = 'CONTADOR';
    const accountant = ReconstruccionEjercicio(scope)!;
    expect(accountant.key).not.toBe(element.key);
    session.actorId = 'otro';
    expect(ReconstruccionEjercicio(scope)).toBeNull();
    identity.user.id = 'otro';
    expect(ReconstruccionEjercicio(scope)!.key).not.toBe(accountant.key);
  } finally {
    user.mockRestore();
    org.mockRestore();
  }
});

test('El auxiliar inicia el corte y propone operaciones con soporte vigente sin atribuciones de revisión', () => {
  const w = sample('prepare');
  expect(view({...w,model:null})).toContain('Preparar corte del ejercicio');
  const html = view(w);
  expect(html).toContain('ajustes de cierre del periodo 13');
  expect(html).toContain('Proponer apertura');
  expect(html).toContain('Distribuir movimientos');
  expect(html).not.toContain('Revisar apertura');
  expect(html).not.toContain('Revisar alta de cuenta');
  expect(html).toContain(proof.label);
  expect(html).toContain('diciembre de 2025');
  expect(html).toContain('en tránsito');
  expect(html).toContain('usa documentos de 2026');
  expect(html).toContain(w.model!.request!);
  expect(html).toContain('Descargar original');
  expect(view({...w,documents:[],links:[]})).not.toContain('Proponer apertura');
});

test('El contador puede usar 001 y 002 en B sin heredar identidades de A y sin duplicar cuentas vigentes', () => {
  const w = sample('review');
  expect(view({...w,model:null})).not.toContain('Preparar corte del ejercicio');
  const html = view(w);
  expect(html).toContain('Revisar alta de cuenta');
  for (const month of [202511,202613,202701]) {
    expect(view({...w,documents:[{...proof,month}]})).not.toContain('Revisar alta de cuenta');
  }
  expect(html).toContain('Revisar apertura');
  expect(html).not.toContain('Proponer apertura');
  for (let n=1; n<=5; n++) expect(html).toContain('<option>102-01-00'+n+'</option>');
  const unavailable = view({...w,banks:[bank,{...bank,bankId:crypto.randomUUID()}]});
  expect(unavailable).toContain('identidades duplicadas');
  expect(unavailable).not.toContain('Revisar alta de cuenta');
  w.model!.books.draft.accounts.push({...w.model!.books.snapshot.accounts[0]!,id:crypto.randomUUID(),bankId:bank.bankId});
  w.banks.push({...bank,bankId:crypto.randomUUID(),last4:'6677'});
  const next = view(w);
  expect(next).not.toContain('<option>102-01-001</option>');
  expect(next).not.toContain(bank.bankId);
  expect(next).toContain('6677');
});

test('Con bloqueo, cambios en el origen o lectura únicamente, la comparación se conserva sin formularios', () => {
  const w = sample('review');
  for (const scenario of [sample('read'),{...w,blocked:true},{...w,model:{...w.model!,sourceChanged:true}}]) {
    const html = view(scenario);
    expect(html).toContain('Comparativo de reconstrucción');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Confirmar en el borrador');
  }
});

test('La consulta del soporte valida vigencia, identidad, tipo y huella antes de pedir el original', () => {
  const original = { id:proof.id,hash:proof.digest.slice(7),kind:proof.kind,replaces:'' } as DocumentRow;
  const folder: Dossier = { documents:[original],journal:[],reviews:[],canApprove:false };
  expect(vigente(folder,proof)).toBe(original);
  for (const difference of [{id:crypto.randomUUID()},{kind:'ack'},{digest:'sha256:'+'0'.repeat(64)}]) {
    expect(vigente(folder,{...proof,...difference})).toBeUndefined();
  }
  folder.documents.push({...original,id:crypto.randomUUID(),replaces:proof.id});
  expect(vigente(folder,proof)).toBeUndefined();
});

test('Solo el auxiliar incorpora líneas verificadas, pendientes y de la cuenta y versión acreditadas', () => {
  const w = sample('prepare');
  const model = w.model!;
  const accountId = crypto.randomUUID();
  model.books.draft.accounts.push({...model.books.snapshot.accounts[0]!,id:accountId,bankId:bank.bankId,currency:'USD'});
  const open = { proposal:crypto.randomUUID(),accountId,date:'2026-01-01',currency:bank.currency,nominal:'0.00',
    bankBalance:'0.00',mxn:'0.00',rate:'18',transit:[],status:'approved' as const };
  const line = { id:crypto.randomUUID(),date:'2026-02-14',amount:'-12.45',reference:'Compras ficticias',page:1,imported:false };
  const statement: RebuildWorkspace['statements'][number] = {
    statement:crypto.randomUUID(),version:3,bankId:bank.bankId,accountId,currency:'USD',
    from:'2026-02-01',to:'2026-02-28',support:'sha256:'+'7'.repeat(64),status:'verified',reason:null,
    canImport:true,needsReview:false,lines:[line,{...line,id:crypto.randomUUID(),reference:'Incorporada',imported:true}]
  };
  w.statements.push(statement);
  expect(view(w)).not.toContain('type="checkbox"');
  model.cash!.openings.push(open);
  const html = view(w);
  expect(html).toContain('Versión 3');
  expect(html).toContain('incluso con los envíos contables en pausa');
  expect(html).toContain(line.reference);
  expect(html.match(/type="checkbox"/g)).toHaveLength(1);
  const noDuplicate = view({...w,documents:[],links:[]});
  expect(noDuplicate).toContain('sin volver a cargarlo');
  expect(noDuplicate.match(/type="checkbox"/g)).toHaveLength(1);
  const two = view({...w,banks:[],statements:[{...statement,lines:[line,{...line,id:crypto.randomUUID()}]}]});
  expect(two).toContain('102-01-001 · Anterior');
  expect(two).not.toContain('Cuenta por identificar');
  expect(two).toContain('Incorporar línea 1 · Página 1');
  expect(two).toContain('Incorporar línea 2 · Página 1');
  for (const change of [{version:4,canImport:false},{status:'withdrawn' as const},{needsReview:true},
    {accountId:crypto.randomUUID()},{bankId:crypto.randomUUID()},{currency:'MXN' as const}]) {
    expect(view({...w,statements:[{...statement,...change}]})).not.toContain('type="checkbox"');
  }
  expect(view({...w,blocked:true})).not.toContain('type="checkbox"');
  for (const status of ['withdrawn','review','received'] as const) {
    const updated = view({...w,statements:[{...statement,status,version:4}]});
    expect(updated).toContain('Versión 4');
    expect(updated).not.toContain(line.reference);
    expect(updated).not.toContain('Líneas incorporadas');
    expect(updated).toContain(status === 'withdrawn' ? 'retiró este estado' : 'Espera la verificación');
  }
  const replaced = view({...w,blocked:true,statements:[{...statement,version:4,canImport:false,needsReview:true,
    previous:[{id:line.id,date:line.date,version:3,amount:'-12.25'}],
    reason:'Cambió un estado importado. Revisa las versiones antes de continuar.'}]});
  expect(replaced).toContain('El borrador conserva 1 línea anterior');
  expect(replaced).toContain('-12.25 USD');
  expect(replaced).not.toContain('Líneas incorporadas');
  expect(replaced).toContain('Cambió un estado importado');
  expect(replaced).not.toContain('Revisar incorporación');
  expect(view({...w,permission:'review',model:{...model,permission:'review'}})).not.toContain('type="checkbox"');
});
