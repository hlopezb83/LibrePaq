import { readView } from './vistas-codigo';
import { readFiscalPanel } from './fiscal-bancos-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { APP_SHELL_NAV_ITEMS } from '../src/components/shell/appShellNavItems';
import {
  filterNavItemsForRole,
  PARTNER_PORTAL_ALLOWED_PATHS
} from '../src/components/shell/AppShellSidebar';
import {
  FiscalBancosTabBar,
  PARTNER_ALLOWED_FISCAL_TABS,
  type FiscalBancosTabId
} from '../src/views/fiscal-bancos/FiscalBancosTabBar';
import {
  resolveEffectiveFiscalTab,
  resolveFiscalBancosTab
} from '../src/views/fiscal-bancos/useDiotBancosManager';

const readSrc = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('Ronda 26 — Ola 3: Portal del Socio (CLIENTE_LECTURA) CxC/CxP y Cédula Día 17', () => {
  test('1. AppShellSidebar permite /fiscal-bancos clonado como "Cartera y Día 17" sin mutar APP_SHELL_NAV_ITEMS', () => {
    expect(Array.from(PARTNER_PORTAL_ALLOWED_PATHS).sort()).toEqual([
      '/',
      '/fiscal-bancos',
      '/reportes'
    ]);

    const partnerNav = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, true, false);
    expect(partnerNav.map((i) => i.to)).toEqual(['/', '/fiscal-bancos', '/reportes']);
    expect(partnerNav.find((i) => i.to === '/fiscal-bancos')?.label).toBe('Cartera y Día 17');

    // Original nav items remain untouched for regular users / owners
    expect(APP_SHELL_NAV_ITEMS.find((i) => i.to === '/fiscal-bancos')?.label).toBe(
      'Bancos, DIOT y Fiscal'
    );
    expect(filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false)).toHaveLength(
      APP_SHELL_NAV_ITEMS.length
    );
    expect(filterNavItemsForRole(APP_SHELL_NAV_ITEMS, true, true)).toHaveLength(
      APP_SHELL_NAV_ITEMS.length
    );
  });

  test('2. FiscalBancosTabBar restringe a CXC_CXP y PAPEL_DIA_17 con título Solo Lectura cuando isReadOnlyClient=true', () => {
    expect(Array.from(PARTNER_ALLOWED_FISCAL_TABS).sort()).toEqual(['CXC_CXP', 'PAPEL_DIA_17']);

    const partnerHtml = renderToStaticMarkup(
      React.createElement(FiscalBancosTabBar, {
        activeTab: 'CXC_CXP',
        setActiveTab: () => {},
        isReadOnlyClient: true
      })
    );
    expect(partnerHtml).toContain('Cartera de Clientes/Proveedores e Impuestos (Solo Lectura)');
    expect(partnerHtml).toContain('CxC / CxP (PPD)');
    expect(partnerHtml).toContain('Cédula Día 17');
    expect(partnerHtml).not.toContain('Conciliación Bancos');
    expect(partnerHtml).not.toContain('DIOT (.txt)');
    expect(partnerHtml).not.toContain('Padrón 69-B');
    expect(partnerHtml).not.toContain('Activos Fijos (INPC)');
    expect(partnerHtml).not.toContain('Nómina / IMSS / ISN');
    expect(partnerHtml).not.toContain('Inventario / Costo');

    const fullHtml = renderToStaticMarkup(
      React.createElement(FiscalBancosTabBar, {
        activeTab: 'CONCILIACION',
        setActiveTab: () => {},
        isReadOnlyClient: false
      })
    );
    expect(fullHtml).toContain('Tesorería, Bancos y Cierre Fiscal');
    expect(fullHtml).toContain('Conciliación Bancos');
    expect(fullHtml).toContain('DIOT (.txt)');
    expect(fullHtml).toContain('CxC / CxP (PPD)');
    expect(fullHtml).toContain('Cédula Día 17');
  });

  test('3. resolveEffectiveFiscalTab fuerza CXC_CXP ante cualquier pestaña técnica en CLIENTE_LECTURA', () => {
    const technicalTabs: FiscalBancosTabId[] = [
      'CONCILIACION',
      'DIOT',
      'PADRON_RFC',
      'ACTIVOS_FIJOS',
      'NOMINA_IMSS',
      'INVENTARIO_COSTO'
    ];
    for (const tab of technicalTabs) {
      expect(resolveEffectiveFiscalTab(tab, true)).toBe('CXC_CXP');
      expect(resolveEffectiveFiscalTab(tab, false)).toBe(tab);
    }

    expect(resolveEffectiveFiscalTab('CXC_CXP', true)).toBe('CXC_CXP');
    expect(resolveEffectiveFiscalTab('PAPEL_DIA_17', true)).toBe('PAPEL_DIA_17');
    expect(resolveFiscalBancosTab('DIA17')).toBe('PAPEL_DIA_17');
    expect(resolveFiscalBancosTab('CXC')).toBe('CXC_CXP');
  });

  test('4. DashboardClientPortalSection, router.tsx y DiotBancosView protegen el flujo de solo lectura', () => {
    const portalSrc = readView('src/views/dashboard/DashboardClientPortalSection.tsx', 'IndicadoresFinancieros', 'AccesosCliente');
    expect(portalSrc).toContain("tab: 'CXC_CXP'");
    expect(portalSrc).toContain("tab: 'PAPEL_DIA_17'");
    expect(portalSrc).toContain('Cartera CxC / CxP');
    expect(portalSrc).toContain('Cédula Impuestos Día 17');
    expect(portalSrc).toContain('Ver Cartera CxC');
    expect(portalSrc).toContain('Ver Cartera CxP');
    expect(portalSrc).toContain('Ver Cédula Día 17');

    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    const fiscalBlock = routerSrc.slice(
      routerSrc.indexOf('const fiscalBancosRoute'),
      routerSrc.indexOf('const reportesRoute')
    );
    expect(fiscalBlock).not.toContain('withOperationalRouteGuard');

    const managerSrc = readSrc('src/views/fiscal-bancos/useDiotBancosManager.ts');
    expect(managerSrc).toContain("activeTab === 'CONCILIACION' && !isReadOnlyClient");
    expect(managerSrc).toContain("activeTab === 'DIOT' && !isReadOnlyClient");
    expect(managerSrc).toContain('isPartnerPortal: isReadOnlyClient');

    const viewSrc = readView('src/views/DiotBancosView.tsx', 'VistaFiscal', 'BancosYDeclaracion');
    expect(viewSrc).toContain('isReadOnlyClient={isPartnerPortal}');
    expect(viewSrc).toContain("!isPartnerPortal && safeActiveTab === 'CONCILIACION'");
    expect(viewSrc).toContain("!isPartnerPortal && safeActiveTab === 'DIOT'");
    expect(viewSrc).toContain("!isPartnerPortal && safeActiveTab === 'PADRON_RFC'");
    expect(viewSrc).toContain("!isPartnerPortal && safeActiveTab === 'ACTIVOS_FIJOS'");
    expect(viewSrc).toContain("!isPartnerPortal && safeActiveTab === 'NOMINA_IMSS'");
    expect(viewSrc).toContain("!isPartnerPortal && safeActiveTab === 'INVENTARIO_COSTO'");
    expect(viewSrc).toContain('isReadOnlyClient={isReadOnlyClient}');
  });

  test('5. PapelDia17Tab y CxcCxpTab bloquean escritura y conservan consulta y exportación', () => {
    const papelSrc = readFiscalPanel('PapelDia17Tab');
    expect(papelSrc).toContain('{!isReadOnly && (');
    expect(papelSrc).toContain('{!isReadOnly && confirmProvision && (');
    expect(papelSrc).toContain('isWriteLocked={isWriteLocked}');
    expect(papelSrc).toContain('isReadOnlyClient={isReadOnly}');
    expect(papelSrc).toContain('Copiar para DyP SAT');
    expect(papelSrc).toContain('Cédula y Firmas Día 17 (PDF)');

    const cxcSrc = readFiscalPanel('CxcCxpTab');
    expect(cxcSrc).toContain('isReadOnlyClient?: boolean');
    expect(cxcSrc).toContain('enabled: Boolean(activeCompanyId) && !isPartnerReadOnly');
    expect(cxcSrc).toContain('{!hasFilters && !isReadOnly && (');
    expect(cxcSrc).toContain('Excel (.XLSX)');
    expect(cxcSrc).toContain('CSV');
    expect(cxcSrc).toContain('PDF');
  });

  test('6. Todos los archivos src/ modificados cumplen <= 350 líneas y 0 `: any`', () => {
    const ownedSrc = [
      'src/components/shell/AppShellSidebar.tsx',
      'src/views/dashboard/DashboardClientPortalSection.tsx',
      'src/views/fiscal-bancos/FiscalBancosTabBar.tsx',
      'src/views/fiscal-bancos/useDiotBancosManager.ts',
      'src/views/DiotBancosView.tsx',
      'src/views/fiscal-bancos/PapelDia17Tab.tsx',
      'src/views/fiscal-bancos/CxcCxpTab.tsx',
      'src/router.tsx'
    ];
    for (const rel of ownedSrc) {
      const content = readSrc(rel);
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });
});
