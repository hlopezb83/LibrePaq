import { AuthProvider } from '../src/context/AuthContext';
import { spyOn } from 'bun:test';
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as CompanyContext from '../src/context/CompanyContext';
import { ToastProvider } from '../src/context/ToastContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { company,base,diot,fiscalClient } from './fiscal-bancos-escenarios';
import { ActivosFijosTab } from '../src/views/fiscal-bancos/ActivosFijosTab';
import { ConciliacionBancosTab } from '../src/views/fiscal-bancos/ConciliacionBancosTab';
import { CxcCxpTab } from '../src/views/fiscal-bancos/CxcCxpTab';
import { DiotDeclaracionTab } from '../src/views/fiscal-bancos/DiotDeclaracionTab';
import { InpcCatalogModal } from '../src/views/fiscal-bancos/InpcCatalogModal';
import { InventarioCostoTab } from '../src/views/fiscal-bancos/InventarioCostoTab';
import { NominaImssTab } from '../src/views/fiscal-bancos/NominaImssTab';
import { PadronProveedoresTab } from '../src/views/fiscal-bancos/PadronProveedoresTab';
import { PapelDia17Tab } from '../src/views/fiscal-bancos/PapelDia17Tab';

const noop = () => {};
const companyId = company.id;
export function render(element: ReactNode, locked=false, client=fiscalClient(), route='/') {
  const context = spyOn(CompanyContext,'useCompany').mockReturnValue({
    companies:[company], activeCompany:company,activeCompanyId:companyId,
    effectiveCompanyRole: locked ? null : 'OWNER',isReadOnlyClient:locked,isReadOnlySupportMode:false,
    isRoleResolving:false,isUpdatingPeriod:false,isLoading:false,canManageFiscalConfig:!locked,
    workspace:null,renameWorkspace:async()=>{},setActiveCompanyId:noop,updatePeriod:noop,
  });
  try {
    const router=createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:[route]})});
    return renderToStaticMarkup(<RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <UIModalProvider><ToastProvider><AuthProvider>{element}</AuthProvider></ToastProvider></UIModalProvider>
      </QueryClientProvider>
    </RouterContextProvider>);
  } finally { client.clear();context.mockRestore(); }
}

const bank: import('react').ReactElement<ComponentProps<typeof ConciliacionBancosTab>> = <ConciliacionBancosTab effectiveBankId={SAMPLE_ACCOUNT.id} setSelectedBankId={noop}
    bankAccounts={base.accounts} onOpenLedger={noop} csvInputRef={{current:null}} onCsvUpload={noop}
    isPeriodLocked={false} addBankModalRef={{current:null}} onAutoMatch={noop} isAutoMatchPending={false}
    isLoadingRecon={false} reconData={SAMPLE_RECON} reconFormula={{
      cargosBancoNoRegistrados:250, depositosBancoNoRegistrados:0,
      cargosContablesEnTransito:0, abonosContablesEnTransito:250, saldoConciliadoEstimado:1000,
    }} onCreatePolizaFromBank={noop}
    isCreatePolizaPending={false} onUnmatchBankLine={noop} isUnmatchPending={false}
    bFecha="2025-10-02" setBFecha={noop} bRef="" setBRef={noop} bDesc="" setBDesc={noop}
    bTipo="CARGO" setBTipo={noop} bMonto={0} setBMonto={noop} onAddBankLineSubmit={noop} isAddBankLinePending={false} />;
export const panels = {
  activos:<ActivosFijosTab {...base} />,
  bancos:bank,
  cartera:<CxcCxpTab activeCompanyId={companyId} currentYear={base.year} currentPeriod={base.period}/>,
  diot:<DiotDeclaracionTab isLoadingDiot={false} diotData={diot} onExportDiotCsv={noop} onDownloadDiotTxt={noop}/>,
  inpc:<InpcCatalogModal isOpen companyId={companyId} activeYear={base.year} onClose={noop} />,
  inventario:<InventarioCostoTab {...base}/>,
  nomina:<NominaImssTab activeCompanyId={companyId} currentYear={base.year} currentPeriod={base.period} company={company} />,
  padron:<PadronProveedoresTab {...base}/>,
  cierre:<PapelDia17Tab {...base}/>,
};


export function screenState<T>(screen: () => T): T {
  const states: T[] = [];
  function Capture() {
    states.push(screen());
    return null;
  }
  render(<Capture/>);
  const first = states[0];
  if (!first) throw Error('No se obtuvo el estado del panel');
  return first;
}

export function bankProps(): ComponentProps<typeof ConciliacionBancosTab> {
  return panels.bancos.props;
}
