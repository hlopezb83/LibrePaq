import {AuthModal} from '../src/components/auth/AuthModal';
import {AuthActiveSessionPanel,AuthAlertBanner,AuthFooterTrust} from '../src/components/auth/AuthModalSubcomponents';
import {CompanyOnboardingWizardModal} from '../src/components/onboarding/CompanyOnboardingWizardModal';
import {WhatsAppOnboardingModal} from '../src/components/onboarding/WhatsAppOnboardingModal';
import {WizardStep1Identity} from '../src/components/onboarding/WizardStep1Identity';
import {DropdownMenu,FormField,Input,Select,Textarea,ModalShell,ClearFiltersButton} from '../src/components/ui';
import {WorkspaceEmptyView} from '../src/components/workspace/WorkspaceEmptyView';
import {ResetPasswordView} from '../src/views/ResetPasswordView';
import type { User } from '@supabase/supabase-js';

export const noop=()=>{};
export const user:User={id:'prueba-1',app_metadata:{},user_metadata:{full_name:'Contador de muestra'},
 aud:'authenticated',created_at:'2025-12-01',email:'persona@example.invalid'};
export const dialog={dialogRef:{current:null},isOpen:true,onClose:noop};
export const identity={
  name:'Empresa de prueba',setName:noop,rfc:'AAA010101AAA',setRfc:noop,codigoPostal:'06000',setCodigoPostal:noop,
  personType:'MORAL' as const,setPersonType:noop,regimenFiscal:'601 - General de Ley Personas Morales',setRegimenFiscal:noop,
  currentYear:2025,setCurrentYear:noop,currentPeriod:10,setCurrentPeriod:noop,
  isRfcValid:true,rfcModulo11:null,showModulo11Breakdown:false,setShowModulo11Breakdown:noop,
  setBypassRfcCheckDigit:noop,onClearModulo11Error:noop,xmlCandidates:[],activeXmlRole:null,onXmlLoaded:noop,onSelectXmlCandidate:noop
};
const workspace={workspace:{id:'despacho',name:'Mis empresas',ownerEmail:'propietario@example.invalid'},
 onRenameWorkspace:async()=>{},onOpenNewCompanyWizard:noop,onCompanyRestored:noop};
export const choices=[{id:'editar',label:'Editar',onSelect:noop},{id:'baja',label:'Dar de baja',disabled:true,onSelect:noop}];
const modal={...dialog,title:'Diálogo de prueba',titleId:'titulo-prueba'};
export const states={
  acceso:<AuthModal {...dialog} initialMode="signin"/>,
  registro:<AuthModal {...dialog}/>,
  sesion:<AuthActiveSessionPanel user={user} loading={false} onNavigateToDashboard={noop} onSignOut={noop}/>,
  aviso:<AuthAlertBanner message={{type:'error',text:'Datos incompletos'}}/>,
  ayuda:<AuthFooterTrust mode="forgot"/>,
  crear:<CompanyOnboardingWizardModal {...dialog} onCompanyCreated={noop}/>,
  contacto:<WhatsAppOnboardingModal {...dialog} initialPhone="+520000000000"/>,
  vacio:<WhatsAppOnboardingModal {...dialog}/>,
  moral:<WizardStep1Identity {...identity}/>,
  fisica:<WizardStep1Identity {...identity} personType="FISICA" regimenFiscal="605" isRfcValid={false}/>,
  acciones:<DropdownMenu items={choices} triggerLabel="Empresa"/>,
  opciones:<DropdownMenu items={choices} disabled surface="dark"/>,
  formulario:<FormField label="Razón social" htmlFor="empresa" hint="Según constancia" required><Input id="empresa"/></FormField>,
  oscura:<FormField label="Oficina" htmlFor="oficina" surface="dark" error="Necesario"><Select id="oficina"/></FormField>,
  observacion:<Textarea aria-label="Notas"/>,
  filtros:<ClearFiltersButton onClick={noop}/>,
  cuadro:<ModalShell {...modal}>Mensaje</ModalShell>,
  atencion:<ModalShell {...modal} busy role="alertdialog" surface="dark" footer="Acciones" subtitle="Espera">Ocupado</ModalShell>,
  despacho:<WorkspaceEmptyView {...workspace}/>,
  lectura:<WorkspaceEmptyView {...workspace} isReadOnly/>,
  sinDespacho:<WorkspaceEmptyView {...workspace} workspace={null}/>,
  clave:<ResetPasswordView/>
};
