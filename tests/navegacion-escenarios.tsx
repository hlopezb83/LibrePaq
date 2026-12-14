import {company} from './fiscal-bancos-escenarios';
import {accounts,catalogClient,noop} from './catalogo-escenarios';
import {BookOpen} from 'lucide-react';
import {AppShell} from '../src/components/AppShell';
import {AppShellSidebar} from '../src/components/shell/AppShellSidebar';
import {AppShellTopHeader} from '../src/components/shell/AppShellTopHeader';
import {CommandPaletteModal} from '../src/components/command-palette/CommandPaletteModal';
import {CompanySwitcherModal} from '../src/components/company-switcher/CompanySwitcherModal';
import {KeyboardShortcutsModal} from '../src/components/keyboard-shortcuts/KeyboardShortcutsModal';
import {AddCfdiView} from '../src/views/AddCfdiView';
import {AjustesView} from '../src/views/AjustesView';
import {DiotBancosView} from '../src/views/DiotBancosView';
import {ReportesView} from '../src/views/ReportesView';

export const navItems=['/','/reportes','/cuentas','/fiscal-bancos','/despacho','/polizas','/ajustes'].map((to,i)=>({
  to,label:'Sección '+i,icon:BookOpen,sublabel:to,shortcut:'F'+(i+1)
}));
const dialog={isOpen:true,dialogRef:{current:null},onClose:noop};
export const companies=[company,{...company,id:'comp-2',name:'Segunda organización',rfc:'AAA020202AAA'}];
export const palette={...dialog,navItems,accounts,companies,activeCompany:company,onSelectRoute:noop,onSelectAccount:noop,
 inputRef:{current:null},query:'',onQueryChange:noop,onSelectCompany:noop,onSelectPeriod:noop};
const side={sidebarCollapsed:false,setSidebarCollapsed:noop,mobileMenuOpen:false,setMobileMenuOpen:noop,
 currentPath:'/cuentas',navItems,onOpenCommandPalette:noop};
const header={workspaceName:'Despacho',activeCompany:company,user:null,onSignOut:noop,stepPeriod:noop,updatePeriod:noop,
 onOpenCompanySwitcher:noop,onOpenAuth:noop,onOpenNewCompany:noop,currentTheme:{bg:'',text:'',border:''},isPeriodLocked:false,
 isTogglingLock:false,onTogglePeriodLock:noop};
const select={...dialog,companies,activeCompanyId:company.id,onSelectCompany:noop,onOpenNewCompanyWizard:noop};
const shell=<AppShell><span>Contenido de trabajo</span></AppShell>;
export const navViews={
 inicio:shell,publico:shell,privado:shell,privadoLectura:shell,
 estructura:<AppShellSidebar {...side}/>,lateral:<AppShellSidebar {...side} sidebarCollapsed/>,
 inicioVacio:<AppShellSidebar {...side} isWorkspaceEmpty/>,soloLectura:<AppShellSidebar {...side} isReadOnlyClient/>,
 movil:<AppShellSidebar {...side} mobileMenuOpen/>,
 encabezado:<AppShellTopHeader {...header}/>,encabezadoSinEmpresa:<AppShellTopHeader {...header} activeCompany={null}/>,
 cierre:<AppShellTopHeader {...header} isPeriodLocked pendingCfdisCount={5} unreconciledBankLinesCount={3}/>,
 menu:<CommandPaletteModal {...palette}/>,buscar:<CommandPaletteModal {...palette} query="banco"/>,
 buscarVacio:<CommandPaletteModal {...palette} query="zzz"/>,consulta:<CommandPaletteModal {...palette} isReadOnlyClient/>,
 empresa:<CompanySwitcherModal {...select}/>,sinEmpresa:<CompanySwitcherModal {...select} companies={[]}/>,
 consultaEmpresa:<CompanySwitcherModal {...select} isReadOnlyClient/>,
 atajos:<KeyboardShortcutsModal {...dialog}/>,atajosCliente:<KeyboardShortcutsModal {...dialog} isReadOnlyClient/>,
 administrador:<KeyboardShortcutsModal {...dialog} isOwner/>,boveda:<AddCfdiView/>,ajustes:<AjustesView/>,
 bancos:<DiotBancosView/>,reportes:<ReportesView/>
};
export function navClient(){
  const q=catalogClient();
  q.removeQueries({queryKey:['reports']});
  return q;
}
export function navRoute(id:string){
  if(id.startsWith('privado'))return '/cuentas';
  if(id==='publico')return '/landing';
  if(id==='ajustes')return '/ajustes';
  if(id==='bancos')return '/fiscal-bancos';
  if(id==='boveda')return '/add';
  if(id==='reportes')return '/reportes';
  return '/';
}
