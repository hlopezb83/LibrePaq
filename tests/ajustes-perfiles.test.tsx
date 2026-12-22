import { useToast } from '../src/context/ToastContext';
import { exercise } from './fiscal-bancos-transiciones';
import { useEquipoDespacho } from '../src/views/ajustes/AjustesEquipoTab';
import { EquipoDespacho } from '../src/views/ajustes/EquipoDespacho';
import { AccountingRulesCard, useReglasContables } from '../src/views/ajustes/AccountingRulesCard';
import { useSegmentosNegocio, BusinessSegmentsCard } from '../src/views/ajustes/BusinessSegmentsCard';
import { FormularioReglasContables } from '../src/views/ajustes/FormularioReglasContables';
import { FormularioSegmentos } from '../src/views/ajustes/FormularioSegmentos';
import { queryKeys } from '../src/lib/query-keys';
import type { AccountingRuleRecord } from '../src/shared/types/accounting-rules.types';
import { expect, test } from 'bun:test';
import { render } from './fiscal-bancos-render';
import { company } from './fiscal-bancos-escenarios';
import { reportData } from './reportes-escenarios';
import { AjustesView } from '../src/views/AjustesView';
import { AjustesBitacoraCard } from '../src/views/ajustes/AjustesBitacoraCard';
import { AjustesEquipoMemberRow } from '../src/views/ajustes/AjustesEquipoMemberRow';
import { ContpaqMigrationWizardModal } from '../src/views/ajustes/ContpaqMigrationWizardModal';
import type { WorkspaceMemberRecord } from '../src/shared/types/despacho-rbac.types';

const {client}=reportData();
const noop=()=>{};
const email='auxiliar@example.invalid';
const member:WorkspaceMemberRecord={
  id:'a1',workspaceId:'test',userId:null,email,role:'AUXILIAR',status:'INVITADO',
  invitedBy:'propietario',createdAt:'2025-10-02',updatedAt:'2025-10-03',
};
const log={
  id:'10',companyId:company.id,actorUserId:'user',actorEmail:email,action:'CREATE',entityType:'poliza',
  entityId:'p1',metadata:{periodo:10,ejercicio:2025,validado:true},createdAt:'2025-10-08T17:00:00Z',
};
const normalize=(s:string)=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();

for (const locked of [false,true]) {
  test('Pestañas de configuración por perfil de lectura ' + locked,()=>{
    for (const tab of ['directorio','empresa','efirma','fiscal','respaldos','equipo','atajos','integraciones']) {
      const html=render(<AjustesView/>,locked,client(),'/ajustes?tab='+tab);
      const plain=normalize(html);
      expect(plain).toContain('Configuración y Ajustes');
      const labels:Record<string,string>={
        directorio:'Directorio de Empresas Registradas',empresa:locked?'Modo Solo lectura':'Ficha y Régimen Fiscal',
        efirma:'Estado de la e.firma',fiscal:locked?'parámetros fiscales están bloqueados':'Cálculo de Pagos Provisionales',
        respaldos:'Respaldar Empresa Completa',equipo:'Equipo del Despacho',atajos:'Guía de Atajos de Teclado',
        integraciones:'Directorio de Empresas Registradas',
      };
      expect(plain).toContain(labels[tab]!);
    }
  });
  test('Edición de equipo, bitácora y asistente de migración por perfil ' + locked,()=>{
    const base={member,companies:[company],canManageTeam:!locked,isEditing:false,
      editingCompanyIds:[company.id],setEditingCompanyIds:noop,onStartEditCompanies:noop,
      onCancelEditCompanies:noop,onSaveCompanies:noop,isSavingCompanies:false,onChangeRole:noop,
      isChangingRole:false,confirmRevokeId:null,setConfirmRevokeId:noop,onConfirmRevoke:noop,
      isRevoking:false,copiedMemberId:null,onCopyInstructions:noop};
    const screens={
      edicion:<AjustesEquipoMemberRow {...base} variant="card" isEditing={!locked}/>,
      tabla:<table><tbody><AjustesEquipoMemberRow {...base} variant="table" confirmRevokeId={member.id}/></tbody></table>,
      baja:<AjustesEquipoMemberRow {...base} variant="card" member={{...member,status:'REVOCADO'}}/>,
      bitacora:<AjustesBitacoraCard activeCompany={company} auditLogs={[log]} isLoading={false} onRefresh={noop}/>,
      asistente:<ContpaqMigrationWizardModal isOpen companyId={company.id} companyName={company.name}
        onClose={noop} currentYear={2025} currentPeriod={10}/>,
    };
    for(const [tab,view] of Object.entries(screens)) {
      const plain=normalize(render(view,locked,client()));
      expect(plain.length).toBeGreaterThan(0);
      expect(plain).toContain(tab==='asistente'?'Importar Catálogo':email);
      if(tab==='bitacora')expect(plain).toContain('Periodo: 10 · Ejercicio: 2025');
      if(tab==='baja')expect(plain).toContain('Revocado');
    }
  });
}

test('Los catálogos distinguen ausencia de datos, carga, fallo y registros existentes',()=>{
  const companyId=company.id;
  const rule: AccountingRuleRecord={
    id:'r1',companyId,name:'Venta al extranjero',matchRfc:'XEXX010101000',matchClaveProdServ:null,
    matchUsoCfdi:null,direction:'EMITIDO',operationAccountCode:'401',counterAccountCode:'105',
    deductiblePct:100,priority:1,autoLearned:false,createdAt:'2025-10-02',updatedAt:'2025-10-02'
  };
  const segment={companyId,code:'TER',name:'Terrestre',isActive:true,id:'s1'};
  for(const records of [false,true]){
    const q=client();
    q.setQueryData(queryKeys.accountingRules(companyId),records?[rule]:[]);
    q.setQueryData(['business-segments',company.id],records?[segment]:[]);
    const html=render(<><AccountingRulesCard companyId={companyId}/><BusinessSegmentsCard companyId={companyId}/></>,false,q);
    expect(html).toContain(records?rule.name:'Sin reglas contables');
    if(records)expect(html).toContain(segment.name);
  }
  const failure={isLoading:false,isError:true,error:new Error('Consulta sin conexión')};
  const [rules]=exercise(()=>useReglasContables({companyId}),[]);
  const [segments]=exercise(()=>useSegmentosNegocio({companyId}),[]);
  expect(render(<FormularioReglasContables {...rules!} {...failure}/>)).toContain(failure.error.message);
  expect(render(<FormularioSegmentos {...segments!} {...failure}/>)).toContain(failure.error.message);
  expect(render(<FormularioSegmentos {...segments!} isLoading={false} segments={[segment]}
    confirmDeleteId={segment.id}/>)).toContain(segment.name);
});

test('Equipo oculta los miembros al cliente y evita ediciones desde soporte',()=>{
  const [team]=exercise(()=>useEquipoDespacho({companies:[company],activeCompany:company,toast:useToast()}),[]);
  const memberView={...team!,members:[member],membersLoading:false,workspaceCompanies:[company],inviteRole:'CLIENTE_LECTURA' as const};
  const owner=render(<EquipoDespacho {...memberView} fiscalOwner="owner" canManageTeam lastAuthorized={{email,role:member.role}}/>);
  expect(owner).toContain('Acceso autorizado');
  expect(owner).toContain('Permisos del expediente fiscal');
  expect(owner).toContain('obligatorio seleccionar');
  const clientView=render(<EquipoDespacho {...memberView} isReadOnlyClientRole canManageTeam={false}/>);
  expect(clientView).not.toContain(email);
  expect(clientView).toContain('no está visible');
  const support=render(<EquipoDespacho {...memberView} isSupportImpersonation canManageTeam={false}/>);
  expect(support).toContain('Modo soporte de solo lectura');
  expect(support).not.toContain('Permisos del expediente fiscal');
  expect(clientView).not.toContain('Permisos del expediente fiscal');
  expect(support).not.toContain('obligatorio seleccionar');
});
