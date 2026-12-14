import {company,diot,fiscalClient} from './fiscal-bancos-escenarios';
import {SAMPLE_ACCOUNT,SAMPLE_RECON} from './fiscal-bancos-datos';
import {getGuestDemoState,resetGuestDemoState} from '../src/lib/sandbox/guest-demo-store';
import {guestDemoApi} from '../src/lib/sandbox/guest-demo-api';
import {DashboardView} from '../src/views/DashboardView';
import {DashboardAddAutomationSection} from '../src/views/dashboard/DashboardAddAutomationSection';
import {DashboardAuditBar} from '../src/views/dashboard/DashboardAuditBar';
import {DashboardOnboardingBanner} from '../src/views/dashboard/DashboardOnboardingBanner';
import {DashboardTieoutCard} from '../src/views/dashboard/DashboardTieoutCard';
import {DashboardTrendSection} from '../src/views/dashboard/DashboardTrendSection';
import {LandingHeroSection} from '../src/views/landing/LandingHeroSection';
import {LandingInteractivePreview} from '../src/views/landing/LandingInteractivePreview';
import {LandingPricingSection} from '../src/views/landing/LandingPricingSection';
import {LandingRoiCalculator} from '../src/views/landing/LandingRoiCalculator';
import {WhatsAppSupportButton} from '../src/components/WhatsAppSupportButton';
export const noop=()=>{};
export async function dashboardFixture(){
  resetGuestDemoState();
  const s=getGuestDemoState();
  const c=s.companies[0]!;
  const dashboard=await guestDemoApi.getDashboard(c.id,c.currentYear,c.currentPeriod);
  const {kpis,monthlyTrend}=dashboard;
  const pendingCfdis=s.cfdis.filter(row=>row.companyId===c.id&&!row.polizaId);
  const data={...dashboard,company,pendingCfdis};
  const bank={...SAMPLE_RECON,ejercicio:company.currentYear,periodo:company.currentPeriod};
  const accounts=[SAMPLE_ACCOUNT,{...SAMPLE_ACCOUNT,id:'otra',code:'102-01-002'}];
  const client=(loaded=true)=>{
    const q=fiscalClient();
    const key=[company.id,company.currentYear,company.currentPeriod];
    if(loaded)q.setQueryData(['dashboard',...key],data);
    q.setQueryData(['accounts',...key],accounts);
    q.setQueryData(['cfdis',company.id],pendingCfdis);
    q.setQueryData(['polizas',company.id,company.currentYear,'ALL'],dashboard.recentPolizas);
    q.setQueryData(['diot',...key],diot);
    q.setQueryData(['bank-reconciliation',company.id,accounts.map(a=>a.id),company.currentYear,company.currentPeriod],bank);
    return q;
  };
  const mes={companyYear:company.currentYear,mesActualNombre:'Octubre'};
  const empty={...mes,totalPolizasPeriodo:0,ingresosPeriodo:0};
  const audit={...mes,kpis,isBankReconciled:false,bankRec:bank,isTrialBalanced:true,
    trialBalanceSummary:undefined,pendingCfdis,isBatchAutoPolizaPending:false,onBatchAutoPoliza:noop};
  const add={pendingCfdis,isBatchPending:false,isSinglePending:false,onSingleAutoPoliza:noop,onBatchAutoPoliza:noop};
  const chart={companyYear:company.currentYear,currentPeriod:10,monthlyTrend,maxBar:250000,onUpdatePeriod:noop};
  const views={
    tablero:<DashboardView/>,guia:<DashboardOnboardingBanner {...empty}/>,
    bloqueada:<DashboardOnboardingBanner {...empty} pendingCfdisCount={2} isPeriodLocked/>,
    automatizacion:<DashboardAddAutomationSection {...add} cfdisPendientesContabilizar={10}/>,
    pendientes:<DashboardAddAutomationSection {...add} isBatchPending/>,
    limitado:<DashboardAddAutomationSection {...add} isReadOnly/>,
    sinFacturas:<DashboardAddAutomationSection {...add} pendingCfdis={[]}/>,
    alDia:<DashboardAddAutomationSection {...add} pendingCfdis={[]} cfdisTotalesPeriodo={10}/>,
    auditoria:<DashboardAuditBar {...audit} isBankRecError/>,
    conciliado:<DashboardAuditBar {...audit} isBankReconciled isReadOnly/>,
    sinBanco:<DashboardAuditBar {...audit} bankRec={undefined} isTrialBalanced={false}/>,
    cruce:<DashboardTieoutCard company={company} mesActualNombre="Octubre"/>,
    tendencia:<DashboardTrendSection {...chart}/>,
    cierre:<DashboardTrendSection {...chart} currentPeriod={13}/>,
    sinDatos:<DashboardTrendSection {...chart} monthlyTrend={[]}/>,
    sitio:<LandingHeroSection onOpenDemo={noop} onOpenAuth={noop}/>,
    tarifas:<LandingPricingSection onOpenAuth={noop}/>,
    retorno:<LandingRoiCalculator onOpenAuth={noop}/>,
    polizas:<LandingInteractivePreview activePreviewTab="polizas"/>,
    balanza:<LandingInteractivePreview activePreviewTab="balanza"/>,
    fiscal:<LandingInteractivePreview activePreviewTab="fiscal"/>,
    boveda:<LandingInteractivePreview activePreviewTab="boveda"/>,
    soporte:<WhatsAppSupportButton/>,contacto:<WhatsAppSupportButton variant="inline"/>,
  };
  return {views,client,bank,accounts,data};
}
