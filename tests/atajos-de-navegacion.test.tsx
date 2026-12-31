import { expect, mock, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { UIModalProvider } from '../src/context/UIModalContext';
import { ToastProvider } from '../src/context/ToastContext';
import { useAppShellKeyboard } from '../src/components/shell/useAppShellKeyboard';
import { APP_SHELL_NAV_ITEMS, PERSONAL_605_NAV_ITEMS, SUPERADMIN_NAV_ITEMS } from '../src/components/shell/appShellNavItems';
import { usePolizasKeyboardShortcuts } from '../src/views/polizas/usePolizasKeyboardShortcuts';
import { AjustesDirectorioTab } from '../src/views/ajustes/AjustesDirectorioTab';
import { BalanzaTab } from '../src/views/reportes/BalanzaTab';
import { conPantalla } from './piloto-dom';
import { company } from './fiscal-bancos-escenarios';

const noop = () => {};
const alt = { altKey: true };
function press(key: string, mods: KeyboardEventInit = {}) {
  return !window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true, ...mods }));
}

function Polizas() {
  usePolizasKeyboardShortcuts({
    dialogRef: { current: null }, isNewRequested: false, isLoadingAccounts: false,
    isLoadingPeriodLock: false, isWriteBlocked: false, accountsCount: 1, openNewPolizaModal: noop
  });
  return <input id="polizas-search" />;
}

const directory = <AjustesDirectorioTab companies={[]} activeCompany={null} setActiveCompanyId={noop}
  deleteCompanyMutation={{ mutate: noop, isPending: false }} confirmDeleteCompany={false}
  setConfirmDeleteCompany={noop} onConfigureFicha={noop} toast={{ success: noop, error: noop }} />;
const balance = <BalanzaTab company={{ ...company, id: '' }} ejercicio={2026} periodo={10}
  mesNombre="Octubre" trialBalance={[]} onSelectAccount={noop} />;

for (const [id, panel, f3] of [
  ['balanza-search-input', balance, false], ['directorio-company-search', directory, true], ['polizas-search', <Polizas />, true]
] as const) {
  test('Los atajos seleccionan el texto sin interrumpir otra captura en ' + id, () => conPantalla(async ({ root, render }) => {
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
    await render(<RouterContextProvider router={router}>
      <UIModalProvider><ToastProvider><textarea />{panel}<dialog /></ToastProvider></UIModalProvider>
    </RouterContextProvider>);
    const search = root.querySelector<HTMLInputElement>('#' + id)!;
    const field = root.querySelector('textarea')!;
    const dialog = root.querySelector('dialog')!;
    search.value = 'importe';
    for (const key of ['/', 'F']) {
      field.focus();
      expect(press(key, key === '/' ? {} : alt)).toBe(false);
      expect(document.activeElement).toBe(field);
      search.setSelectionRange(2, 2);
      field.blur();
      expect(press(key, key === '/' ? {} : alt)).toBe(true);
      expect(document.activeElement).toBe(search);
      expect([search.selectionStart, search.selectionEnd]).toEqual([0, 7]);
    }
    field.focus();
    expect(press('F3')).toBe(f3);
    expect(document.activeElement).toBe(f3 ? search : field);
    field.focus();
    field.blur();
    expect(press('/', { ctrlKey: true })).toBe(false);
    expect(press('f', { altKey: true, metaKey: true })).toBe(false);
    dialog.open = true;
    expect(press('/')).toBe(false);
    expect(press('F3')).toBe(false);
    await render(null);
    const remaining = document.body.appendChild(document.createElement('input'));
    remaining.id = id;
    expect(press('/')).toBe(false);
    expect(document.activeElement).not.toBe(remaining);
  }));
}

function Shell(props: Parameters<typeof useAppShellKeyboard>[0]) {
  useAppShellKeyboard(props);
  return <textarea />;
}

test('La barra respeta captura, ventanas abiertas, empresa y permisos al usar atajos', () => conPantalla(async ({ root, render }) => {
  const all = mock(noop);
  const nav = mock((_target: { to: string; search?: Record<string, string> }) => {}), empty = mock((_label: string) => {});
  const period = mock((_delta: number) => {}), sidebar = mock((_next: boolean | ((previous: boolean) => boolean)) => {});
  const dialogs = ['ayuda', 'buscar', 'empresa'].map(() => ({ current: document.createElement('dialog') }));
  for (const ref of dialogs) document.body.appendChild(ref.current);
  const props = {
    shortcutsDialogRef: dialogs[0]!, cmdDialogRef: dialogs[1]!, switcherDialogRef: dialogs[2]!,
    openShortcutsModal: mock(noop), openCommandPaletteModal: mock(noop), openCompanySwitcherModal: mock(noop),
    closeShortcutsModal: mock(noop), closeCommandPaletteModal: mock(noop), closeCompanySwitcherModal: mock(noop),
    closeAllModals: all, setSidebarCollapsed: sidebar, navItems: APP_SHELL_NAV_ITEMS, navigate: nav,
    stepPeriod: period, activeCompany: company, onEmptyModuleShortcut: empty
  };
  await render(<Shell {...props} />);
  const ctrl = { ctrlKey: true };
  for (const [key, mods, ref, show, hide] of [
    ['F1', {}, dialogs[0]!, props.openShortcutsModal, props.closeShortcutsModal],
    ['?', {}, dialogs[0]!, props.openShortcutsModal, props.closeShortcutsModal],
    ['k', ctrl, dialogs[1]!, props.openCommandPaletteModal, props.closeCommandPaletteModal],
    ['E', { metaKey: true }, dialogs[2]!, props.openCompanySwitcherModal, props.closeCompanySwitcherModal]
  ] as const) {
    show.mockClear();
    hide.mockClear();
    expect(press(key, mods)).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    const other = dialogs.find(dialog => dialog !== ref)!;
    other.current.open = true;
    expect(press(key, mods)).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    expect(hide).not.toHaveBeenCalled();
    other.current.open = false;
    ref.current.open = true;
    expect(press(key, mods)).toBe(true);
    expect(hide).toHaveBeenCalledTimes(1);
    expect(ref.current.open).toBe(true);
    expect(press('2', alt)).toBe(false);
    ref.current.open = false;
  }
  expect(nav).not.toHaveBeenCalled();
  expect(press('z', ctrl)).toBe(false);
  const input = root.querySelector('textarea')!;
  input.focus();
  for (const key of ['?', 'e', 'b']) expect(press(key, key === '?' ? {} : ctrl)).toBe(false);
  expect(press('PageUp', alt)).toBe(false);
  input.blur();
  expect(press('b', ctrl)).toBe(true);
  expect(sidebar).toHaveBeenCalledTimes(1);
  const toggle = sidebar.mock.calls[0]![0];
  expect(typeof toggle === 'function' && toggle(false)).toBe(true);
  expect(typeof toggle === 'function' && toggle(true)).toBe(false);
  for (const key of ['PageUp', '[', 'PageDown', ']']) expect(press(key, alt)).toBe(true);
  expect(period.mock.calls.flat()).toEqual([-1, -1, 1, 1]);
  for (const items of [APP_SHELL_NAV_ITEMS, PERSONAL_605_NAV_ITEMS, SUPERADMIN_NAV_ITEMS]) {
    expect(items.map(item => item.shortcut)).toEqual(items.map((_, i) => 'Alt+' + (i + 1)));
  }
  await render(<Shell {...props} activeCompany={null} />);
  expect(press('3', alt)).toBe(true);
  expect(empty).toHaveBeenCalledWith('Pólizas Contables');
  expect(nav).toHaveBeenCalledWith({ to: '/' });
  await render(<Shell {...props} navItems={SUPERADMIN_NAV_ITEMS} isOwner disableCommandPalette />);
  expect(press('2', alt)).toBe(true);
  expect(nav.mock.calls.at(-1)).toEqual([{ to: '/admin', search: { tab: 'users' } }]);
  expect(all).toHaveBeenCalledTimes(2);
  expect(press('PageDown', alt)).toBe(false);
  for (const key of ['k', 'e']) expect(press(key, ctrl)).toBe(false);
  await render(<Shell {...props} isPublicPage />);
  expect(press('F1')).toBe(false);
  expect(press('2', alt)).toBe(false);
}));
