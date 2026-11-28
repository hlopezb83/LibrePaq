import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_SHELL_NAV_ITEMS, SUPERADMIN_NAV_ITEMS } from '../src/components/shell/appShellNavItems';
import {
  filterNavItemsForRole,
  PARTNER_PORTAL_ALLOWED_PATHS
} from '../src/components/shell/AppShellSidebar';

describe('Ola 3 — Executive Partner Portal (CLIENTE_LECTURA)', () => {
  test('filterNavItemsForRole restricts CLIENTE_LECTURA to /, /fiscal-bancos (Cartera y Día 17), and /reportes only', () => {
    const withDespacho = [
      ...APP_SHELL_NAV_ITEMS,
      {
        to: '/despacho',
        label: 'Monitor del Despacho',
        sublabel: 'Multi-empresa',
        icon: APP_SHELL_NAV_ITEMS[0]!.icon,
        shortcut: 'Alt+8'
      }
    ];
    const filtered = filterNavItemsForRole(withDespacho, true, false);
    expect(filtered.map((i) => i.to)).toEqual(['/', '/fiscal-bancos', '/reportes']);
    expect(filtered.find((i) => i.to === '/fiscal-bancos')?.label).toBe('Cartera y Día 17');
    expect(APP_SHELL_NAV_ITEMS.find((i) => i.to === '/fiscal-bancos')?.label).toBe(
      'Bancos, DIOT y Fiscal'
    );
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/')).toBe(true);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/reportes')).toBe(true);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/fiscal-bancos')).toBe(true);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/add')).toBe(false);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/polizas')).toBe(false);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/cuentas')).toBe(false);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/ajustes')).toBe(false);
    expect(PARTNER_PORTAL_ALLOWED_PATHS.has('/despacho')).toBe(false);
  });

  test('filterNavItemsForRole preserves all modules for non-readonly roles and owners', () => {
    expect(filterNavItemsForRole(APP_SHELL_NAV_ITEMS, false, false)).toHaveLength(
      APP_SHELL_NAV_ITEMS.length
    );
    expect(filterNavItemsForRole(SUPERADMIN_NAV_ITEMS, true, true)).toHaveLength(
      SUPERADMIN_NAV_ITEMS.length
    );
  });

  test('AppShell and AppShellSidebar wire Executive Partner Portal filtering and badge', () => {
    const appShellSrc = readFileSync(join(process.cwd(), 'src/components/AppShell.tsx'), 'utf8');
    const sidebarSrc = readFileSync(
      join(process.cwd(), 'src/components/shell/AppShellSidebar.tsx'),
      'utf8'
    );

    expect(appShellSrc).toContain('filterNavItemsForRole');
    expect(appShellSrc).toContain('navItems={navItems}');
    expect(sidebarSrc).toContain('Portal Ejecutivo del Socio (Solo Lectura)');
    expect(sidebarSrc).toContain('visibleNavItems.map');
  });
});
