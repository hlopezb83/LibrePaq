import { expect, spyOn, test } from 'bun:test';
import * as session from '../src/context/CompanyContext';
import * as access from '../src/lib/bank-review';
import * as cloud from '../src/lib/cloud-session';
import { PadronBancario } from '../src/views/catalogo/PadronBancario';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { resolveAccountsMap } from '../src/lib/supabase/supabase-polizas-locks';
import { supabaseReportsAndDashboard } from '../src/lib/supabase/supabase-reports-dashboard';
import { fetchCompanyAccountsFromDb } from '../src/lib/supabase/supabase-mappers';
import { withLocalQueries } from './supabase-lecturas-locales';
import { conPantalla } from './piloto-dom';
import { inactiveRegistry } from './padron-fixture';

const source={bankId:crypto.randomUUID(),bank:'Banco QA',currency:'MXN',last4:'5501'};
const pending={accountId:'a',code:'102-01-003',name:'Banco piloto',generic:false,status:'unverified',
  currency:'MXN',bank:null,bankId:null,last4:null,validFrom:null,validTo:null};
const verified={...pending,...source,validFrom:'2026-01-01',status:'accredited'};
const registry={...inactiveRegistry,version:1,canManage:true,accounts:[pending,
  {...pending,accountId:'legacy',code:'102-01-001',generic:true}],sources:[source]};
const company='lab';

test('El catálogo pagina por código e ID y solo pide el padrón para la vista con elegibilidad', async () => {
  const filas = Array.from({ length: 1001 }, (_, i) => ({
    id: String(i), company_id: company, code: '105-' + i, name: 'Cuenta ' + i, initial_balance: '7.05'
  }));
  const consultas: string[] = [];
  await withLocalQueries(({ pathname, searchParams: q }) => {
    if (pathname.endsWith('/bank_registry')) {
      consultas.push('padrón');
      return Response.json(inactiveRegistry);
    }
    const inicio = Number(q.get('offset'));
    consultas.push([q.get('company_id'), q.get('order'), inicio, q.get('limit')].join('/'));
    return Response.json(filas.slice(inicio, inicio + 1000));
  }, async () => {
    const vista = await supabaseCompaniesAndAccounts.getAccounts(company);
    const mapa = await resolveAccountsMap(company);
    const paginas = ['eq.lab/code.asc,id.asc/0/1000', 'eq.lab/code.asc,id.asc/1000/1000'];
    expect(consultas).toEqual([...paginas, 'padrón', ...paginas]);
    expect(vista).toHaveLength(1001);
    expect(vista[1000]).toMatchObject({ id: '1000', finalBalance: 7.05 });
    expect([...mapa.values()]).toEqual(vista);
  });
});

test('El reporte mantiene el orden por código y descarta páginas incompletas sin pedir el padrón', async () => {
  const paginas: string[] = [];
  let padrones = 0;
  await withLocalQueries(({ pathname, searchParams: q }) => {
    if (pathname.endsWith('/bank_registry')) padrones++;
    if (!pathname.endsWith('/accounts')) return Response.json([]);
    paginas.push(q.get('order') + '/' + q.get('offset'));
    return paginas.length === 1 ? Response.json(Array(1000).fill({ company_id: company }))
      : Response.json({ message: 'segunda página fallida' }, { status: 400 });
  }, async () => {
    await expect(supabaseReportsAndDashboard.getReports(company, 2026, 4)).rejects.toThrow(
      'Error en consulta paginada PostgREST: segunda página fallida');
    expect(paginas).toEqual(['code.asc/0', 'code.asc/1000']);
    expect(padrones).toBe(0);
  });
});

function context(activeCompanyId=company) {
  return {activeCompanyId,actorId:'aux',effectiveCompanyRole:'OWNER',isRoleResolving:false,
    isReadOnlySupportMode:false,companies:[],activeCompany:null,workspace:null,isReadOnlyClient:false,
    renameWorkspace:async()=>{},setActiveCompanyId:()=>{},updatePeriod:()=>{},isUpdatingPeriod:false,
    isLoading:false,canManageFiscalConfig:true} as const;
}

test('El padrón sólo aparece para la empresa autorizada. El operador acredita, suspende y activa con confirmaciones distintas', async()=>{
  const online=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const ctx=spyOn(session,'useOptionalCompany').mockReturnValue({...context(),companies:[]});
  const auth=spyOn(access,'reviewAccess').mockImplementation(async c=>({bank:c===company,review:false,legacy:c!==company}));
  const writes:string[]=[];
  try {
    await withLocalQueries((url,init)=>{
      if(!url.pathname.endsWith('/rpc/bank_registry')) throw Error(url.pathname);
      const {p_company,p_action,p_payload}=JSON.parse(String(init?.body));
      expect(p_company).toBe(company);
      if (p_action!=='list') {
        writes.push(p_action);
        expect(p_payload.reason).toBe('Confirmado en el extracto');
        if (p_action==='accredit') expect(p_payload).toMatchObject({accountId:'a',bankId:source.bankId,validFrom:'2026-01-01'});
      }
      return Response.json({...registry,version:writes.length+1,active:writes.includes('activate'),
        accounts:writes.length?[{...verified,status:writes.includes('suspend')?'suspended':'accredited'}]:registry.accounts});
    },async()=>conPantalla(async({root,render,cambiar,click,esperar})=>{
      const has=(text:string)=>!!root.textContent?.includes(text);
      const button=(name:string)=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent===name)!;
      const view=(id:string)=>render(<PadronBancario company={id} name="Prueba" readOnly={false}/>);
      await view('vecina');
      expect(auth).not.toHaveBeenCalled();
      ctx.mockReturnValue({...context('vecina'),companies:[]});
      await view('vecina');
      await esperar(()=>auth.mock.calls.length===1);
      expect(root.textContent).toBe('');
      ctx.mockReturnValue({...context(),companies:[]});
      await view(company);
      await esperar(()=>has('Revisar padrón'));
      await click(button('Revisar padrón bancario'));
      await esperar(()=>has('Acreditar'));
      expect(has('Reservada para consulta histórica')).toBe(true);
      await click(button('Actualizar padrón'));
      await esperar(()=>!button('Actualizar padrón')?.disabled);
      const submit=async()=>{
        const confirm=()=>button('Confirmar cambio');
        await cambiar(root.querySelector('input[maxlength="300"]')!,'Confirmado en el extracto');
        expect(confirm().disabled).toBe(true);
        await click(root.querySelector('[type=checkbox]')!);
        expect(confirm().disabled).toBe(false);
        await click(confirm());
        await esperar(()=>has('Cambio registrado')&&!root.querySelector('form'));
      };
      await click(button('Acreditar'));
      await cambiar(root.querySelector('select')!,source.bankId);
      await cambiar(root.querySelector('[name=validFrom]')!,'2026-01-01');
      await cambiar(root.querySelector('[name=validTo]')!,'2025-12-31');
      expect(has('vigencia final')).toBe(true);
      await cambiar(root.querySelector('[name=validTo]')!,'');
      await submit();
      expect(has('Banco QA')).toBe(true);
      await click(button('Suspender'));
      await submit();
      expect(has('Suspendida')).toBe(true);
      await click(button('Activar control bancario'));
      await submit();
      expect(has('Control activo')).toBe(true);
      expect(writes).toEqual(['accredit','suspend','activate']);
      await click(button('Ocultar padrón bancario'));
      expect(has('Banco QA')).toBe(false);
    }));
  } finally { auth.mockRestore(); ctx.mockRestore(); online.mockRestore(); }
});
test('Cargar cuentas desde la nube conserva saldos y exige una acreditación del mismo banco',async()=>{
  await withLocalQueries(url=>url.pathname.endsWith('/accounts')
    ?Response.json([{id:'a',company_id:company,name:pending.name,code:verified.code,currency:'MXN',initial_balance:'123.45'}])
    :Response.json({...registry,active:true,accounts:[verified]}), async()=>{
      expect(await fetchCompanyAccountsFromDb(company)).toMatchObject([{id:'a',finalBalance:123.45,bankEligibility:'verified'}]);
  });
});
import { useAsistenteDeAlta } from '../src/components/onboarding/CompanyOnboardingWizardModal';
import { AsistenteDeAlta } from '../src/components/onboarding/AsistenteDeAlta';
import { WizardStep3Banking } from '../src/components/onboarding/WizardStep3Banking';
import { render as renderStatic } from './fiscal-bancos-render';
import { noop,dialog } from './identidad-escenarios';

test('La apertura diferida pide únicamente la terminación y permite elegir el banco después', async()=>{
  function PasoBancos() {
    const state=useAsistenteDeAlta({...dialog,onCompanyCreated:noop});
    return <AsistenteDeAlta {...state} step={3} initialBankName="QA" />;
  }
  expect(renderStatic(<PasoBancos/>)).toContain('Últimos cuatro dígitos');
  await conPantalla(async({root,render,click,cambiar})=>{
    const digits:string[]=[];
    const step=(bank:string)=><WizardStep3Banking deferOpening initialBankName={bank}
      setInitialBankName={noop} initialBankAccount="" setInitialBankAccount={v=>digits.push(v)}
      initialBankBalanceDraft="" setInitialBankBalanceDraft={noop} initialBankBalance={0}
      createOpeningEntry={false} setCreateOpeningEntry={noop} />;
    await render(step(''));
    expect(root.textContent).toContain('seleccionarlos al conciliar');
    await click(root.querySelector('button')!);
    expect(document.activeElement?.id).toBe('wizard-bank-name');
    await render(step('Banco QA'));
    await cambiar(root.querySelector('#wizard-bank-account')!,'QA-123456');
    expect(digits).toEqual(['3456']);
    expect(root.querySelector('#wizard-bank-balance')).toBeNull();
  });
});
