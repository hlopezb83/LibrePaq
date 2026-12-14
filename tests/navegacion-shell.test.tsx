import {test,expect,spyOn} from 'bun:test';
import * as React from 'react';
import {render,screenState} from './fiscal-bancos-render';
import {exercise} from './fiscal-bancos-transiciones';
import {navItems,palette,companies} from './navegacion-escenarios';
import {accounts,noop} from './catalogo-escenarios';
import {company} from './fiscal-bancos-escenarios';
import {reportData} from './reportes-escenarios';
import {AppShell} from '../src/components/AppShell';
import {Outlet} from '@tanstack/react-router';
import {controls} from './fiscal-bancos-elementos';
import {useToast} from '../src/context/ToastContext';
import {useCambioEmpresa} from '../src/components/company-switcher/CompanySwitcherModal';
import {CambioEmpresa} from '../src/components/company-switcher/CambioEmpresa';
import {useBuscadorGlobal} from '../src/components/command-palette/CommandPaletteModal';
import {BuscadorGlobal} from '../src/components/command-palette/BuscadorGlobal';
import {useDialogosGlobales} from '../src/components/shell/AppShellModals';
import {DialogosGlobales} from '../src/components/shell/DialogosGlobales';
import {AppShellTopHeader} from '../src/components/shell/AppShellTopHeader';
import {useCommandPaletteItems} from '../src/components/command-palette/useCommandPaletteItems';
import {rootRoute,withOperationalRouteGuard,NotFoundRouteFallback} from '../src/routerShell';
import * as Company from '../src/context/CompanyContext';

test('Protección operativa, navegación en carga, rutas desconocidas y estructura de la raíz',()=>{
  const Screen=withOperationalRouteGuard(()=><span>Operación interna</span>);
  expect(render(<Screen/>)).toContain('Operación interna');
  expect(render(<Screen/>,true)).not.toContain('Operación interna');
  function Pending(){
    const state=Company.useCompany();
    const wait=spyOn(Company,'useCompany').mockReturnValue({...state,isRoleResolving:true});
    try{return Screen({});}finally{wait.mockRestore();}
  }
  expect(render(<Pending/>)).toContain('Verificando permisos');
  expect(render(<NotFoundRouteFallback/>)).toContain('Página no encontrada');
  const Root=rootRoute.options.component;
  if(!Root)throw Error('Sin marco de rutas');
  const frame=Reflect.apply(Root,null,[{}]);
  expect(controls(frame,AppShell)).toHaveLength(1);
  expect(controls(frame,Outlet)).toHaveLength(1);
});

test('El buscador abre una cuenta, la póliza de su empresa y el periodo de cierre',()=>{
  const {polizas,common}=reportData();
  const calls:unknown[]=[];
  const items=(query:string)=>screenState(()=>useCommandPaletteItems({...palette,polizas,activeCompany:common.company,
    accounts:accounts.map(a=>({...a,companyId:common.company.id})),query,
    onSelectAccount:id=>calls.push(id),onSelectPeriod:(y,p)=>calls.push([y,p]),onSelectRoute:route=>calls.push(route)}));
  items('p13').find(i=>i.id==='period-13')!.action();
  items('destino').find(i=>i.category==='ACCOUNTS')!.action();
  items(String(polizas[0]!.folio)).find(i=>i.category==='POLIZAS')!.action();
  expect(calls[0]).toEqual([common.company.currentYear,13]);
  expect(calls[1]).toBe('destino');
  expect(calls[2]).toContain('/polizas?search=');
});

test('El cambio de empresa requiere confirmación y se puede cancelar',()=>{
  const calls:string[]=[];
  const states=exercise(()=>useCambioEmpresa({dialogRef:{current:null},isOpen:true,companies,activeCompanyId:company.id,
    onSelectCompany:c=>calls.push(c.id),onOpenNewCompanyWizard:noop}),[
    s=>s.handleStartSwitch(companies[1]!),s=>s.handleConfirmSwitch(),s=>s.handleRequestClose(),
    s=>s.handleStartSwitch(companies[1]!),s=>s.setHasAcknowledged(true),s=>s.handleConfirmSwitch()
  ]);
  expect(calls).toEqual(['comp-2']);
  expect(states[3]?.pendingTargetCompany).toBeNull();
  expect(render(<CambioEmpresa {...states[2]!}/>)).toContain('Confirmar y Abrir Empresa');
  expect(render(<CambioEmpresa {...states[5]!}/>)).toContain('Segunda organización');
  const buscador=screenState(()=>useBuscadorGlobal(palette));
  expect(render(<BuscadorGlobal {...buscador} pendingSwitchCompany={companies[1]!}/>)).toContain(companies[1]!.rfc);
});

test('La cabecera conectada muestra el despacho y los controles de sesión',()=>{
  const user={id:'contador',app_metadata:{},user_metadata:{full_name:'Contador de prueba'},
    aud:'authenticated',email:'usuario@example.test',created_at:'2026-01-01'};
  const html=render(<AppShellTopHeader activeCompany={company} user={user} currentTheme={{text:'',bg:'',border:''}}
    workspaceName="Despacho Contable — Ejemplo" isTogglingLock={false} isPeriodLocked={false} stepPeriod={noop}
    updatePeriod={noop} onTogglePeriodLock={noop} onOpenAuth={noop} onOpenCompanySwitcher={noop} onOpenNewCompany={noop}
    onSignOut={noop}/>);
  expect(html).toContain('Cerrar sesión');
  expect(html).toContain('Contador de prueba');
});

test('Los diálogos globales envían empresa y periodo a la acción correcta',()=>{
  const chosen:unknown[]=[];
  const ref={current:null};
  const m=screenState(()=>useDialogosGlobales({
    globalLedgerAccountId:null,setGlobalLedgerAccountId:noop,activeCompanyId:company.id,activeCompany:company,
    navItems,accounts,companies,polizas:[],navigate:noop,toast:useToast(),setActiveCompanyId:id=>chosen.push(id),
    updatePeriod:(y,p)=>chosen.push([y,p]),setLastSwitchedCompany:noop,cmdDialogRef:ref,cmdInputRef:ref,cmdQuery:'',
    setCmdQuery:noop,wizardDialogRef:ref,switcherDialogRef:ref,shortcutsDialogRef:ref,authDialogRef:ref,
    openNewCompanyModal:noop,openCompanySwitcherModal:noop
  }));
  const tree=DialogosGlobales({...m,isCommandPaletteOpen:true,isSwitcherOpen:true,isWizardOpen:true});
  const valid=React.Children.toArray(tree.props.children).filter(React.isValidElement);
  expect(valid).toHaveLength(3);
  const [search,,switcher]=valid;
  if(!React.isValidElement<{onSelectCompany:(id:string)=>void;onSelectPeriod:(year:number,month:number)=>void}>(search))throw Error('Falta buscador');
  search.props.onSelectCompany('comp-2');
  search.props.onSelectPeriod(2025,13);
  if(!React.isValidElement<{onSelectCompany:(c:typeof company)=>void}>(switcher))throw Error('Falta selector');
  switcher.props.onSelectCompany(company);
  expect(chosen).toEqual(['comp-2',[2025,13],company.id]);
});
