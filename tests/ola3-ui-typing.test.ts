import { readView } from './vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  addSearchSchema,
  adminSearchSchema,
  ajustesSearchSchema,
  cuentasSearchSchema,
  fiscalBancosSearchSchema,
  polizasSearchSchema,
  readSearchParam,
  reportesSearchSchema
} from '../src/routerSearchSchemas';
import { filterNavItemsForRole } from '../src/components/shell/AppShellSidebar';
import { APP_SHELL_NAV_ITEMS } from '../src/components/shell/appShellNavItems';
import { AccountEditorModal } from '../src/views/catalogo/AccountEditorModal';
import { isCloudBackendActive } from '../src/lib/supabase';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Ola 3 Worker 4 — UI, Modals, Router Zod, Context Boundary & Database Typing', () => {
  it('1. Unifica modales globales vía UIModalContext sin polling setTimeout ni filterNavItemsForRole desfasado', () => {
    const appShellSrc = readView('src/components/AppShell.tsx', 'MarcoAplicacion', 'EspacioDeTrabajo', 'useAccesosGlobales.ts#useAccesosGlobales');
    const modalsSrc = readView('src/components/shell/AppShellModals.tsx', 'DialogosGlobales');
    const uiModalSrc = readSrc('src/context/UIModalContext.tsx');

    expect(uiModalSrc).toContain('openCommandPalette');
    expect(appShellSrc).not.toContain('hasOpenedShortcuts');
    expect(appShellSrc).not.toContain('attempt < 80');
    expect(appShellSrc).not.toContain('setTimeout(() => focusSafe');
    expect(appShellSrc).toMatch(/filterNavItemsForRole\([\s\S]*?effectiveCompanyRole/);
    expect(modalsSrc).toContain('mountedModals');
    expect(modalsSrc).toContain('isShortcutsOpen');
    expect(modalsSrc).toContain('isWizardOpen');
    expect(modalsSrc).toContain('isSwitcherOpen');
    expect(modalsSrc).toContain('isAuthOpen');
    expect(modalsSrc).toContain('isCommandPaletteOpen');

    const contadorNav = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false, 'CONTADOR');
    expect(contadorNav.some((i) => i.to === '/despacho')).toBe(false);
    const socioNav = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false, 'SOCIO');
    expect(socioNav.some((i) => i.to === '/despacho')).toBe(true);
  });

  it('2. Esquemas Zod por ruta validan y normalizan search params y eliminan casts y window.location/history', () => {
    expect(addSearchSchema.parse({ sat: 'open', openSat: true, extra: 'x' })).toEqual({
      sat: 'open',
      openSat: 'true'
    });
    expect(polizasSearchSchema.parse({ search: 'DIARIO #1', nueva: '"true"', periodo: 10 })).toEqual({
      search: 'DIARIO #1',
      nueva: 'true',
      periodo: '10'
    });
    expect(cuentasSearchSchema.parse({ tab: 'ACTIVO', search: '102' })).toEqual({
      tab: 'ACTIVO',
      search: '102'
    });
    expect(fiscalBancosSearchSchema.parse({ tab: 'DIA17' })).toEqual({ tab: 'DIA17' });
    expect(reportesSearchSchema.parse({ tab: 'ENTREGABLES', dossier: '"true"' })).toEqual({
      tab: 'ENTREGABLES',
      dossier: 'true'
    });
    expect(ajustesSearchSchema.parse({ tab: 'efirma' })).toEqual({ tab: 'efirma' });
    expect(adminSearchSchema.parse({ tab: 'companies', q: 'ACME' })).toEqual({
      tab: 'companies',
      q: 'ACME'
    });
    expect(readSearchParam({ tab: '"BALANZA"' }, 'tab')).toBe('BALANZA');

    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    expect(routerSrc).not.toContain('validateStringSearch');
    expect(routerSrc).toContain('validateSearch: addSearchSchema');
    expect(routerSrc).toContain('validateSearch: polizasSearchSchema');
    expect(routerSrc).toContain('validateSearch: cuentasSearchSchema');
    expect(routerSrc).toContain('validateSearch: fiscalBancosSearchSchema');
    expect(routerSrc).toContain('validateSearch: reportesSearchSchema');
    expect(routerSrc).toContain('validateSearch: ajustesSearchSchema');
    expect(routerSrc).toContain('validateSearch: adminSearchSchema');

    const despachoRouteSrc = readSrc('src/views/despacho/DespachoMonitorRoutePage.tsx');
    expect(despachoRouteSrc).toContain("void navigate({ to: '/ajustes', search: { tab: 'efirma' } })");

    const reportesViewSrc = readView('src/views/ReportesView.tsx', 'EstadoDeReportes', 'InformesContables');
    expect(reportesViewSrc).toContain("safeActiveTab === 'RESULTADOS'");
    expect(reportesViewSrc).toContain("safeActiveTab === 'BALANCE'");
    expect(reportesViewSrc).toContain("safeActiveTab === 'FLUJOS_CAPITAL'");

    const authModalSrc = readView('src/components/auth/AuthModal.tsx', 'PanelDeAcceso');
    expect(authModalSrc).not.toContain('window.location.assign');
    expect(authModalSrc).toContain("void navigate({ to: '/' })");

    const companyCtxSrc = readView('src/context/CompanyContext.tsx', 'useSeleccionEmpresa.ts#useSeleccionEmpresa');
    expect(companyCtxSrc).not.toContain('window.history.replaceState');
    expect(companyCtxSrc).toContain('useNavigate');

    const noCastTargets = [
      'src/views/dashboard/DashboardAuditBar.tsx',
      'src/views/dashboard/DashboardClientPortalSection.tsx',
      'src/views/dashboard/DashboardClosingCycle.tsx',
      'src/views/dashboard/DashboardHeaderBar.tsx',
      'src/views/dashboard/DashboardKpisGrid.tsx',
      'src/views/dashboard/DashboardRecentPolizasTable.tsx',
      'src/views/dashboard/DashboardTieoutDetail.tsx',
      'src/views/ajustes/DespachoMonitorPanel.tsx',
      'src/views/cfdi/useCfdiColumns.tsx',
      'src/views/fiscal-bancos/useDiotBancosManager.ts',
      'src/views/reportes/useReportesManager.ts'
    ];
    for (const file of noCastTargets) {
      expect(readSrc(file)).not.toContain('as unknown as Record<string, string>');
    }
  });

  it('3. src/context/ no importa lib/supabase directamente y delega en src/lib/cloud-auth.ts', () => {
    const contextDir = resolve(process.cwd(), 'src/context');
    const files = readdirSync(contextDir).filter((f) => /\.(ts|tsx)$/.test(f));
    for (const f of files) {
      const content = readFileSync(join(contextDir, f), 'utf8');
      expect(content).not.toMatch(/from\s+['"][^'"]*lib\/supabase/);
    }
    const cloudAuthSrc = readSrc('src/lib/cloud-auth.ts');
    expect(cloudAuthSrc).toContain('fetchCloudUserAccessRow');
    expect(cloudAuthSrc).toContain('resolveCloudClientDespachoName');
  });

  it('4. Database types, isCloudBackendActive con 127.0.0.1, eliminación de as unknown as, setterStore y prop drilling', () => {
    const supabaseSrc = readSrc('src/lib/supabase.ts');
    expect(supabaseSrc).toContain('createClient<Database>');
    expect(supabaseSrc).toContain("window.location.hostname !== '127.0.0.1'");

    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {
        location: { hostname: '127.0.0.1', search: '' }
      };
      expect(isCloudBackendActive()).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }

    const typedSupabaseFiles = [
      'src/lib/supabase/supabase-account-ledger.ts',
      'src/lib/supabase/supabase-annual-tax.ts',
      'src/lib/supabase/supabase-backup-accounts.ts',
      'src/lib/supabase/supabase-backup-mappers.ts',
      'src/lib/supabase/supabase-cfdi.ts',
      'src/lib/supabase/supabase-inventory.ts',
      'src/lib/supabase/supabase-polizas-reclassify.ts',
      'src/lib/supabase/supabase-reports-dashboard.ts',
      'src/lib/supabase/supabase-segments-templates.ts'
    ];
    for (const file of typedSupabaseFiles) {
      expect(readSrc(file)).not.toContain('as unknown as');
    }

    const fiscalParamsSrc = readSrc('src/views/ajustes/useAjustesFiscalParams.ts');
    expect(fiscalParamsSrc).not.toContain('setterStore');

    const groupedHtml = renderToStaticMarkup(
      createElement(AccountEditorModal, {
        dialogRef: createRef<HTMLDialogElement>(),
        isOpen: false,
        draftState: {
          editingAccountId: null,
          formError: null,
          parentCode: '',
          code: '102-01-001',
          name: 'Bancos MN',
          satGroupCode: '102.01',
          type: 'ACTIVO',
          nature: 'DEUDORA',
          currency: 'MXN',
          initialBalanceRaw: '0'
        },
        context: {
          parentAccounts: [],
          accounts: [],
          isSaving: false
        },
        actions: {
          setParentCode: () => {},
          setCode: () => {},
          setName: () => {},
          setSatGroupCode: () => {},
          setType: () => {},
          setNature: () => {},
          setLevel: () => {},
          setInitialBalanceRaw: () => {},
          suggestNextCodeForParent: () => '102-01-001',
          onClose: () => {},
          onSave: () => {}
        }
      })
    );
    expect(groupedHtml).toContain('id="account-editor-form"');

    expect(readSrc('src/views/PolizasView.tsx')).toContain('buildPolizaEditorGroups');
    expect(readView('src/views/CatalogoCuentasView.tsx', 'CatalogoPrincipal')).toContain('draftState={{');
  });

  it('5. Todos los archivos src/ propios/modificados cumplen <= 350 líneas y 0 : any / as any', () => {
    const ownedFiles = [
      'src/context/UIModalContext.tsx',
      'src/components/AppShell.tsx',
      'src/components/shell/AppShellModals.tsx',
      'src/components/command-palette/CommandPaletteModal.tsx',
      'src/router.tsx',
      'src/routerSearchSchemas.ts',
      'src/views/despacho/DespachoMonitorRoutePage.tsx',
      'src/views/dashboard/DashboardAuditBar.tsx',
      'src/views/dashboard/DashboardClientPortalSection.tsx',
      'src/views/dashboard/DashboardClosingCycle.tsx',
      'src/views/dashboard/DashboardHeaderBar.tsx',
      'src/views/dashboard/DashboardKpisGrid.tsx',
      'src/views/dashboard/DashboardRecentPolizasTable.tsx',
      'src/views/dashboard/DashboardTieoutDetail.tsx',
      'src/views/ajustes/DespachoMonitorPanel.tsx',
      'src/views/cfdi/useCfdiColumns.tsx',
      'src/views/fiscal-bancos/useDiotBancosManager.ts',
      'src/views/reportes/useReportesManager.ts',
      'src/components/shell/AppShellSidebar.tsx',
      'src/components/shell/useAppShellDocumentTitle.ts',
      'src/views/ajustes/useAjustesState.ts',
      'src/views/ReportesView.tsx',
      'src/components/auth/AuthModal.tsx',
      'src/context/CompanyContext.tsx',
      'src/lib/cloud-auth.ts',
      'src/context/authHelpers.ts',
      'src/context/AuthContext.tsx',
      'src/context/useCompanyEffectiveRole.ts',
      'src/lib/database.types.ts',
      'src/lib/database-tables.types.ts',
      'src/lib/database-tables-extra.types.ts',
      'src/lib/database-rpcs.types.ts',
      'src/lib/supabase.ts',
      'src/lib/supabase/supabase-account-ledger.ts',
      'src/lib/supabase/supabase-annual-tax.ts',
      'src/lib/supabase/supabase-backup-accounts.ts',
      'src/lib/supabase/supabase-backup-mappers.ts',
      'src/lib/supabase/supabase-cfdi.ts',
      'src/lib/supabase/supabase-edge-helper.ts',
      'src/lib/supabase/supabase-inventory.ts',
      'src/lib/supabase/supabase-polizas.ts',
      'src/lib/supabase/supabase-polizas-cfdi-helpers.ts',
      'src/lib/supabase/supabase-polizas-reclassify.ts',
      'src/lib/supabase/supabase-reports-dashboard.ts',
      'src/lib/supabase/supabase-segments-templates.ts',
      'src/views/ajustes/useAjustesFiscalParams.ts',
      'src/views/PolizasView.tsx',
      'src/views/polizas/poliza-editor.types.ts',
      'src/views/polizas/PolizaEditorModal.tsx',
      'src/views/CatalogoCuentasView.tsx',
      'src/views/catalogo/account-editor.types.ts',
      'src/views/catalogo/AccountEditorModal.tsx'
    ];
    for (const file of ownedFiles) {
      const content = readSrc(file);
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    }
  });
});
