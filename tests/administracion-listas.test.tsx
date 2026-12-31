import { expect, test } from 'bun:test';
import { createRootRoute, createMemoryHistory, createRouter, RouterContextProvider } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ToastProvider } from '../src/context/ToastContext';
import { SuperAdminAuditTab } from '../src/views/admin/SuperAdminAuditTab';
import { SuperAdminCompaniesTab } from '../src/views/admin/SuperAdminCompaniesTab';
import { SuperAdminUsersTab } from '../src/views/admin/SuperAdminUsersTab';
import { companies, listing, logs, users } from './administracion-escenarios';
import { conPantalla } from './piloto-dom';

function view(panel: ReactNode) {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/admin'] }) });
  return <RouterContextProvider router={router}><ToastProvider>{panel}</ToastProvider></RouterContextProvider>;
}

test('Las listas administrativas vacías restablecen los mismos filtros en móvil y escritorio', async () => {
  await conPantalla(async p => {
    const calls: unknown[] = [];
    const page = { ...listing, onQueryChange: (next: unknown) => { calls.push(next); } };
    const query = { page: 3, pageSize: 20, search: 'demo' };
    for (const [panel, changes, count] of [
      [<SuperAdminCompaniesTab {...page} companies={[]} query={{ ...query, ownerType: 'demo', fielFilter: 'WITH_FIEL' }} />,
        { ownerType: 'ALL', fielFilter: 'ALL' }, 3],
      [<SuperAdminUsersTab {...page} users={[]} query={{ ...query, status: 'ACTIVO', role: 'NONE' }} />,
        { status: 'ALL', role: 'ALL' }, 3],
      [<SuperAdminAuditTab {...page} logs={[]} query={{ ...query, action: 'DELETE', targetType: 'company' }} />,
        { action: 'DELETE', targetType: '' }, 2]
    ] as const) {
      await p.render(view(panel));
      const buttons = [...p.root.querySelectorAll('button')].filter(b => /^(Limpiar filtros|Limpiar todo|Restablecer filtros)$/.test(b.textContent.trim()));
      expect(buttons).toHaveLength(count);
      for (const button of buttons) await p.click(button);
      expect(calls.splice(0)).toEqual(Array(count).fill({ ...query, page: 1, search: '', ...changes }));
    }
  });
});

test('La bitácora comparte la selección y copia únicamente el destino. Los directorios copian correo y RFC', async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copies: string[] = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    userAgent: 'Prueba', clipboard: { writeText: async (text: string) => { copies.push(text); } }
  } });
  try {
    await conPantalla(async p => {
      const value: Record<string, unknown> = {};
      value.self = value;
      const entries = [{ ...logs[0]!, metadata: { before: false, after: 0, extra: '', other: null, list: [1, 2] } },
        { ...logs[1]!, targetId: null, metadata: {} },
        { ...logs[2]!, action: 'CREATE', metadata: { value } }];
      await p.render(view(<SuperAdminAuditTab {...listing} logs={entries} query={{}} />));
      const expand = (id: string) => p.click(p.root.querySelector('[aria-controls="' + id + '"]')!);
      await expand('audit-mobile-meta-audit0');
      for (const id of ['audit-mobile-meta-audit0', 'audit-meta-audit0']) {
        const detail = p.root.querySelector('#' + id)!;
        expect([...detail.querySelectorAll('dd')].map(d => d.textContent)).toEqual(['false', '0', '[1,2]']);
        await p.click(detail.querySelector('button')!);
        expect(detail.textContent).toContain('ID copiado');
      }
      await expand('audit-meta-audit0');
      expect(p.root.querySelector('#audit-mobile-meta-audit0')).toBeNull();
      await expand('audit-meta-audit1');
      expect(p.root.textContent).toContain('Sin metadatos adicionales registrados.');
      expect(p.root.querySelector('#audit-mobile-meta-audit1 button')).toBeNull();
      await expand('audit-mobile-meta-audit2');
      expect(p.root.querySelector('#audit-meta-audit2 dd')?.textContent).toBe('[Objeto]');
      for (const [panel, label] of [
        [<SuperAdminUsersTab {...listing} users={users} query={{}} />, 'Copiar correo user0@example.test'],
        [<SuperAdminCompaniesTab {...listing} companies={companies} users={users} query={{}} />, 'Copiar RFC AAA010101AA0']
      ] as const) {
        await p.render(view(panel));
        const controls = p.root.querySelectorAll('[aria-label="' + label + '"]');
        expect(controls).toHaveLength(2);
        for (const button of controls) await p.click(button);
      }
      expect(copies).toEqual(['e0', 'e0', 'user0@example.test', 'user0@example.test', 'AAA010101AA0', 'AAA010101AA0']);
    });
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
