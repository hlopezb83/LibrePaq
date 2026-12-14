import {spyOn} from 'bun:test';
import * as backend from '../src/lib/supabase';
import * as auth from '../src/context/AuthContext';
import {render} from './fiscal-bancos-render';
import {fiscalClient} from './fiscal-bancos-escenarios';
import type {AdminCompanySummary,AdminUserSummary,AdminPlatformAlert,AdminAuditLogEntry,AdminPlatformMetrics,PlatformRole} from '../src/shared/admin-types';
import {SuperAdminView} from '../src/views/SuperAdminView';
import {SuperAdminAdsAttributionTable} from '../src/views/admin/SuperAdminAdsAttributionTable';
import {SuperAdminAlertsPanel} from '../src/views/admin/SuperAdminAlertsPanel';
import {SuperAdminAuditTab} from '../src/views/admin/SuperAdminAuditTab';
import {SuperAdminBroadcastTab} from '../src/views/admin/SuperAdminBroadcastTab';
import {SuperAdminCompaniesTab} from '../src/views/admin/SuperAdminCompaniesTab';
import {SuperAdminCompanyDrawer} from '../src/views/admin/SuperAdminCompanyDrawer';
import {SuperAdminMetricsCards} from '../src/views/admin/SuperAdminMetricsCards';
import {SuperAdminQuotaCard} from '../src/views/admin/SuperAdminQuotaCard';
import {SuperAdminUsersTab} from '../src/views/admin/SuperAdminUsersTab';

export const noop=()=>{};
const createdAt='2026-01-05T00:00:00Z';
export const users:AdminUserSummary[]=(['google_ads','utm','organic_or_direct'] as const).map((source,i)=>({
  id:'u'+i,acquisitionSource:source,email:'user'+i+'@example.test',fullName:'Usuario '+i,workspaceId:'ws',provider:'email',createdAt,
  isSuperAdmin:i===2,companiesCount:i,status:i===1?'SUSPENDIDO':'ACTIVO',gclid:i===0?'demo':undefined,
  utmCampaign:i===1?'campaña':undefined,utmTerm:i===1?'fiscal':undefined,platformRole:i===2?'SUPERADMIN':'NONE',
}));
export const companies:AdminCompanySummary[]=users.map((u,i)=>({
  id:'e'+i,rfc:'AAA010101AA'+i,name:'Empresa '+i,currentYear:2026,currentPeriod:10,codigoPostal:'64000',createdAt,
  regimenFiscal:'601',userId:u.id,userWorkspaceId:u.workspaceId,userEmail:u.email,userFullName:u.fullName,ownerType:i===2?'demo':'user',
  polizasCount:i,cfdisCount:i*2,hasFiel:i===1,fielValidTo:i===1?'2030-06-30':null,
}));
export const alerts:AdminPlatformAlert[]=users.map((u,i)=>({
  id:'al'+i,code:'demo',severity:i===0?'critical':i===1?'warning':'info',category:i===1?'quota_limit':'fiel_expiry',
  title:'Alerta '+i,message:'Prueba',targetType:i===0?'company':'workspace',targetId:i?'ws':'e0',
  status:i===0?'open':i===1?'acknowledged':'resolved',metadata:{rfc:companies[i]?.rfc},
  detectedAt:createdAt,resolvedAt:i===2?createdAt:null,resolvedBy:i===2?u.id:null,
}));
export const logs:AdminAuditLogEntry[]=['upsert_workspace_quota','start_support_impersonation','DELETE','crear'].map((action,i)=>({
  id:'audit'+i,actorUserId:'u1',actorEmail:'audit@example.test',action,targetType:'company',targetId:'e0',metadata:{rfc:'AAA010101AA0',before:1,after:3},createdAt,
}));
export const metrics: AdminPlatformMetrics={
  totalUsers:3,newUsers7d:1,newUsers30d:2,totalCompanies:3,activeCompaniesCount:2,companiesWithFielCount:1,
  totalPolizas:5,totalCfdis:4,satErrors7d:2,supabaseConnected:true,googleAdsActive:false,satSoapOnline:true,lastSyncIso:createdAt,
};
export const quota={workspaceId:'ws',planTier:'PRO',maxCompanies:9,maxCfdisPerMonth:1000,maxStorageMb:1024,updatedAt:createdAt};
export const detail={company:companies[0],accountsCount:20,polizasCount:7,cfdisCount:9,bankLinesCount:3,hasFiel:true,
  fielValidTo:'2030-06-30',fielNumeroSerie:'0000',isCurrentPeriodLocked:true,lastPolizaAt:createdAt,lastCfdiDate:createdAt};
export const message={id:'b',type:'info',title:'Comunicado demo',message:'Texto de prueba',active:true,createdAt,updatedAt:createdAt};
export const listing={total:50,page:1,pageSize:20,totalPages:3,onQueryChange:noop,isLoading:false};
export const alertProps={alerts,statusFilter:'ALL' as const,onStatusFilterChange:noop,isLoading:false,isScanning:false,isMutatingId:null,onScan:noop,
  onUpdateStatus:noop,onInspectCompanyRfc:noop,onInspectWorkspace:noop};

export function adminClient(){
  const q=fiscalClient();
  q.setQueryData(['admin-workspace-quota','ws'],quota);
  q.setQueryData(['admin-company-detail','e0'],detail);
  q.setQueryData(['platform-broadcast'],message);
  return q;
}
export function panels(mode:'loading'|'empty'|'blocked'|'data'){
  const isLoading=mode==='loading';
  const limited=mode==='blocked';
  const blank=isLoading||mode==='empty';
  const page={...listing,isLoading,isFetching:isLoading,onRetry:noop,isError:limited};
  const role=limited?'SUPPORT_READONLY':'SUPERADMIN';
  return {
    ads:<SuperAdminAdsAttributionTable users={blank?[]:users} companies={companies} isLoading={isLoading} isError={limited} onRetry={noop}/>,
    alerts:<SuperAdminAlertsPanel {...alertProps} alerts={blank?[]:alerts} isLoading={isLoading} canManage={!limited}/>,
    audit:<SuperAdminAuditTab {...page} logs={blank?[]:logs} query={{search:'audit',action:'set_user_role'}}/>,
    broadcast:<SuperAdminBroadcastTab canManage={!limited}/>,
    companies:<SuperAdminCompaniesTab {...page} companies={blank?[]:companies} users={users} platformRole={role}
      query={{search:'demo',ownerType:'user',fielFilter:'WITHOUT_FIEL'}} onDeleteCompany={noop}/>,
    detail:<SuperAdminCompanyDrawer companyId="e0" platformRole={role} onClose={noop} onDeleteCompany={noop}/>,
    metrics:<SuperAdminMetricsCards isLoading={isLoading} isError={limited} metrics={blank?undefined:metrics} onRefresh={noop}
      onNavigateTab={noop} onNavigateFielCompanies={noop}/>,
    quota:<SuperAdminQuotaCard workspaceId="ws" canEdit={!limited}/>,
    users:<SuperAdminUsersTab {...page} users={blank?[]:users} canManageQuotas={!limited} query={{status:'ACTIVO',role:'NONE',search:'user'}}
      onToggleUserStatus={noop} onChangeUserRole={noop} onViewUserCompanies={noop}/>,
  };
}

export function adminPage(tab:string,role:PlatformRole='SUPERADMIN',loading=false,cloud=true){
  const online=spyOn(backend,'isCloudBackendActive').mockReturnValue(cloud);
  const original=auth.useAuth;
  const spy=spyOn(auth,'useAuth').mockImplementation(()=>({
    ...original(),isSuperAdmin:role==='SUPERADMIN',platformRole:role,hasAdminAccess:role!=='NONE',loading,
  }));
  try{return render(<SuperAdminView/>,false,adminClient(),'/admin?tab='+tab);}
  finally{spy.mockRestore();online.mockRestore();}
}
