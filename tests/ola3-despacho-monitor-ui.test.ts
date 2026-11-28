import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { APP_SHELL_NAV_ITEMS } from '../src/components/shell/appShellNavItems';
import {
  computeOverallClientTrafficLight,
  type DespachoClientHealthRow
} from '../src/lib/supabase/supabase-despacho-monitor-cloud';
import { router } from '../src/router';
import { DespachoMonitorTable } from '../src/views/ajustes/DespachoMonitorTable';

describe('Ola 3 Despacho Monitor RPC, UI & /despacho Route', () => {
  test('1. computeOverallClientTrafficLight flags EFOS 69-B as ROJO and 0 monthly CFDIs as AMARILLO', () => {
    expect(
      computeOverallClientTrafficLight({
        fielStatus: 'VIGENTE',
        pendingCfdisCount: 0,
        monthCfdisCount: 12,
        efosAlertsCount: 1,
        pendingBankLinesCount: 0,
        periodLockStatus: 'ABIERTO',
        dia17Ready: true
      })
    ).toBe('ROJO');

    expect(
      computeOverallClientTrafficLight({
        fielStatus: 'VIGENTE',
        pendingCfdisCount: 0,
        monthCfdisCount: 0,
        efosAlertsCount: 0,
        pendingBankLinesCount: 0,
        periodLockStatus: 'ABIERTO',
        dia17Ready: true
      })
    ).toBe('AMARILLO');

    expect(
      computeOverallClientTrafficLight({
        fielStatus: 'VIGENTE',
        pendingCfdisCount: 0,
        monthCfdisCount: 5,
        efosAlertsCount: 0,
        pendingBankLinesCount: 0,
        periodLockStatus: 'ABIERTO',
        dia17Ready: true
      })
    ).toBe('VERDE');
  });

  test('2. DespachoMonitorTable renders EFOS 69-B badge, monthly CFDI count, and ISR/IVA/Retenciones Día 17', () => {
    const row: DespachoClientHealthRow = {
      companyId: 'c1',
      companyName: 'EMPRESA DEMO SA',
      rfc: 'EDE200101AB1',
      regimenFiscal: '601',
      ejercicio: 2026,
      periodo: 10,
      periodLockStatus: 'ABIERTO',
      pendingCfdisCount: 0,
      monthCfdisCount: 8,
      efosAlertsCount: 2,
      pendingBankLinesCount: 0,
      hasSavedTaxParams: true,
      ivaNetoAPagar: 16_000,
      isrNetoAPagar: 12_500,
      isrRetenidoPorPagar: 1_500,
      ivaRetenidoPorPagar: 1_000,
      dia17Ready: true,
      fielStatus: 'VIGENTE',
      fielValidTo: '2028-01-01',
      fielDaysRemaining: 365,
      overallTrafficLight: 'ROJO'
    };

    const html = renderToStaticMarkup(
      createElement(DespachoMonitorTable, {
        rows: [row],
        activeCompanyId: 'c1',
        onSelectCompany: () => {},
        onDrillDown: () => {},
        renderOverallPill: (s) => createElement('span', null, s),
        renderFielBadge: (s) => createElement('span', null, s)
      })
    );

    expect(html).toContain('Mes: 8');
    expect(html).toContain('69-B: 2');
    expect(html).toContain('ISR');
    expect(html).toContain('IVA');
    expect(html).toContain('Ret');
  });

  test('3. APP_SHELL_NAV_ITEMS and router register /despacho', () => {
    const nav = APP_SHELL_NAV_ITEMS.find((i) => i.to === '/despacho');
    expect(nav).toBeDefined();
    expect(nav?.label).toContain('Monitor Despacho');

    expect(Boolean((router.routesByPath as Record<string, unknown>)['/despacho'])).toBe(true);
  });
});
