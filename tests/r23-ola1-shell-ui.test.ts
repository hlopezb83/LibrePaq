import { readView } from './vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReceiptText } from 'lucide-react';
import { bringToastPortalToFront } from '../src/context/ToastContext';
import {
  Button,
  CopyableChip,
  DropdownMenu,
  IconButton,
  ModalShell
} from '../src/components/ui';
import { PeriodLockConfirmDialog } from '../src/components/shell/PeriodLockConfirmDialog';
import { ReadOnlyRoleBanner } from '../src/components/shell/ReadOnlyRoleBanner';
import { filterNavItemsForRole } from '../src/components/shell/AppShellSidebar';
import { APP_SHELL_NAV_ITEMS } from '../src/components/shell/appShellNavItems';
import { CommandPaletteResultOption } from '../src/components/command-palette/CommandPaletteResultOption';
import type { FlattenedItem } from '../src/components/command-palette/commandPaletteTypes';
import { SHORTCUT_DATABASE } from '../src/components/keyboard-shortcuts/shortcutDatabase';
import {
  KeyboardShortcutsModal,
  filterShortcutsForRole
} from '../src/components/keyboard-shortcuts/KeyboardShortcutsModal';
import { MODULE_LABELS } from '../src/components/WhatsAppSupportButton';

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Ronda 23 — Ola 1: Sistema de Diseño, Top Layer, Shell, Modales y Routing', () => {
  it('UI-01: bringToastPortalToFront re-promueve #toast-portal-popover cuando hay dialog[open]', () => {
    const calls: string[] = [];
    const fakePopover = {
      matches: (sel: string) => sel === ':popover-open',
      hidePopover: () => calls.push('hide'),
      showPopover: () => calls.push('show')
    };
    const fakeDocWithDialog = {
      getElementById: (id: string) =>
        id === 'toast-portal-popover' ? (fakePopover as unknown as HTMLElement) : null,
      querySelector: (sel: string) => (sel === 'dialog[open]' ? ({} as Element) : null)
    };
    bringToastPortalToFront(fakeDocWithDialog);
    expect(calls).toEqual(['hide', 'show']);

    const callsNoDialog: string[] = [];
    const fakeDocWithoutDialog = {
      getElementById: () =>
        ({
          matches: () => true,
          hidePopover: () => callsNoDialog.push('hide'),
          showPopover: () => callsNoDialog.push('show')
        }) as unknown as HTMLElement,
      querySelector: () => null
    };
    bringToastPortalToFront(fakeDocWithoutDialog);
    expect(callsNoDialog).toEqual([]);
  });

  it('UI-16 / UI-23: ModalShell y useDialogLightDismiss evitan doble invocación y desactivan backdrop en alertdialog/busy', () => {
    const dialogRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const alertHtml = renderToStaticMarkup(
      React.createElement(ModalShell, {
        dialogRef,
        isOpen: false,
        onClose: () => {},
        role: 'alertdialog',
        title: 'Confirmación',
        titleId: 'alert-title',
        children: React.createElement('p', null, 'Detalle')
      })
    );
    expect(alertHtml).toContain('role="alertdialog"');
    expect(alertHtml).toContain('closedby="closerequest"');

    const modalSrc = readProjectFile('src/components/ui/ModalShell.tsx');
    expect(modalSrc).toContain("const allowLightDismiss = !busy && role !== 'alertdialog';");
    expect(modalSrc).toContain('queueMicrotask(() => {');
    expect(modalSrc).toContain('handledByCancelRef.current = false;');

    const lightDismissSrc = readProjectFile('src/hooks/useDialogLightDismiss.ts');
    expect(lightDismissSrc).toContain('if (deferClose) {');
    expect(lightDismissSrc).toContain('onDismiss?.();');
    expect(lightDismissSrc).toContain('dialog.close();');
  });

  it('UI-16: DropdownMenu rastrea apertura por teclado y reposiciona en scroll/resize sin anchor positioning', () => {
    const html = renderToStaticMarkup(
      React.createElement(DropdownMenu, {
        triggerLabel: 'Acciones',
        items: [
          { id: '1', label: 'Ver póliza', onSelect: () => {} },
          { id: '2', label: 'Descargar PDF', onSelect: () => {}, tone: 'danger' }
        ]
      })
    );
    expect(html).toContain('popover="auto"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('role="menuitem"');

    const dropdownSrc = readProjectFile('src/components/ui/DropdownMenu.tsx');
    expect(dropdownSrc).toContain('openTriggerKeyRef');
    expect(dropdownSrc).toContain("e.key === 'ArrowDown' || e.key === 'ArrowUp'");
    expect(dropdownSrc).toContain("window.addEventListener('scroll', positionPopover, true)");
    expect(dropdownSrc).toContain("window.addEventListener('resize', positionPopover)");
  });

  it('UI-17 / UI-27: Button/IconButton dark contrast, CopyableChip exportado y styles.css ordenado', () => {
    const warnDarkBtn = renderToStaticMarkup(
      React.createElement(Button, { variant: 'warning', surface: 'dark' }, 'Reintentar')
    );
    expect(warnDarkBtn).toContain('bg-amber-800 hover:bg-amber-700');

    const exportDarkBtn = renderToStaticMarkup(
      React.createElement(Button, { variant: 'export', surface: 'dark' }, 'Exportar')
    );
    expect(exportDarkBtn).toContain('bg-emerald-800 hover:bg-emerald-700');

    const warnDarkIcon = renderToStaticMarkup(
      React.createElement(IconButton, { ariaLabel: 'Alerta', variant: 'warning', surface: 'dark' })
    );
    expect(warnDarkIcon).toContain('bg-amber-800 hover:bg-amber-700');

    const exportDarkIcon = renderToStaticMarkup(
      React.createElement(IconButton, { ariaLabel: 'Exportar', variant: 'export', surface: 'dark' })
    );
    expect(exportDarkIcon).toContain('bg-emerald-800 hover:bg-emerald-700');

    const chipHtml = renderToStaticMarkup(
      React.createElement(CopyableChip, { value: 'XAXX010101000' })
    );
    expect(chipHtml).toContain('XAXX010101000');

    const css = readProjectFile('src/styles.css');
    const lines = css.split(/\r?\n/);
    expect(lines[0]?.trim()).toBe('@import "tailwindcss";');
    expect(lines[1]?.trim()).toBe('@import "./styles/print.css";');
    expect(css).toContain(
      ':where(a:any-link, button, summary, input, select, textarea, [tabindex="0"]):focus-visible'
    );
    expect(css).toContain(
      '.dark-surface :where(a:any-link, button, summary, input, select, textarea, [tabindex="0"]):focus-visible'
    );
  });

  it('UI-10: PeriodLockedBanner abre PeriodLockConfirmDialog con space-y-3 y protección useSubmitLock', () => {
    const dialogRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const html = renderToStaticMarkup(
      React.createElement(PeriodLockConfirmDialog, {
        dialogRef,
        isOpen: false,
        isPeriodLocked: true,
        companyName: 'Despacho Demo SA',
        companyRfc: 'DDS200101AA1',
        period: 4,
        year: 2026,
        isPending: false,
        onCancel: () => {},
        onConfirm: () => {}
      })
    );
    expect(html).toContain('space-y-3');
    expect(html).toContain('Sí, reabrir periodo');

    const appShellSrc = readView('src/components/AppShell.tsx', 'MarcoAplicacion', 'EspacioDeTrabajo', 'useAccesosGlobales.ts#useAccesosGlobales');
    expect(appShellSrc).toContain('onReopen={() => setIsReopenConfirmOpen(true)}');
    expect(appShellSrc).toContain('<PeriodLockConfirmDialog');

    const shellDataSrc = readProjectFile('src/components/shell/useAppShellData.ts');
    expect(shellDataSrc).toContain('useSubmitLock');
    expect(shellDataSrc).toContain('periodLockSubmitLock.runLocked');
  });

  it('UI-18 / UI-23: ReadOnlyRoleBanner fiel, AppShellSidebar Alt+idx y matchMedia, useAppShellKeyboard bloquea owner', () => {
    const bannerHtml = renderToStaticMarkup(React.createElement(ReadOnlyRoleBanner));
    expect(bannerHtml).toContain(
      'Puedes consultar el tablero ejecutivo, estados financieros y descargar entregables en Excel/PDF.'
    );
    expect(bannerHtml).not.toContain('pólizas');
    expect(bannerHtml).not.toContain('XML');

    const readOnlyNav = filterNavItemsForRole(APP_SHELL_NAV_ITEMS, true, false);
    expect(readOnlyNav.map((i) => i.to)).toEqual(['/', '/fiscal-bancos', '/reportes']);

    const sidebarSrc = readView('src/components/shell/AppShellSidebar.tsx', 'BarraLateral', 'NavegacionMovil');
    expect(sidebarSrc).toContain('shortcut: `Alt+${idx + 1}`');
    expect(sidebarSrc).toContain("window.matchMedia('(min-width: 1024px)')");

    const kbSrc = readProjectFile('src/components/shell/useAppShellKeyboard.ts');
    expect(kbSrc).toContain("e.key.toLowerCase() === 'e'");
    expect(kbSrc).toContain('if (isOwner) return;');
  });

  it('UI-17 / UI-22 / UI-24 / UI-26 / UI-27: WhatsApp popover, CommandPalette, Shortcuts, Auth, Onboarding y Router', () => {
    expect(MODULE_LABELS['/despacho']).toBe('Monitor Despacho');
    const waSrc = readView('src/components/WhatsAppSupportButton.tsx', 'ContactoSoporte');
    expect(waSrc).toContain('popover="auto"');
    expect(waSrc).not.toContain('role="menu"');
    expect(waSrc).toContain('max-w-[calc(100dvw-1.5rem)]');
    expect(waSrc).toContain('aria-hidden="true"');

    const cmdItemsSrc = readView('src/components/command-palette/useCommandPaletteItems.ts', 'useResultadosContables.ts#useResultadosContables');
    expect(cmdItemsSrc).toContain('if (isReadOnlyClient || isOwner || isWorkspaceEmpty || !activeCompany) return [];');

    const cmdModalSrc = readView('src/components/command-palette/CommandPaletteModal.tsx', 'BuscadorGlobal');
    expect(cmdModalSrc).toContain('focus-visible:outline-none!');

    const badgeItem: FlattenedItem = {
      id: 'pol-1',
      category: 'POLIZAS',
      categoryTitle: 'Pólizas',
      title: 'Diario #1',
      badge: 'Cuadrada',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: ReceiptText,
      action: () => {}
    };
    const optionHtml = renderToStaticMarkup(
      React.createElement(CommandPaletteResultOption, {
        item: badgeItem,
        isSelected: false,
        buttonRef: () => {},
        onSelect: () => {},
        onHover: () => {}
      })
    );
    expect(optionHtml).toContain('bg-emerald-50 text-emerald-700 border-emerald-200');

    const navShortcut = SHORTCUT_DATABASE.find((s) => s.id === 'g-nav-modules');
    expect(navShortcut?.description).toContain('Alt+8 Monitor Despacho');

    const readOnlyShortcuts = filterShortcutsForRole(SHORTCUT_DATABASE, { isReadOnlyClient: true });
    expect(readOnlyShortcuts.some((s) => s.category === 'polizas')).toBe(false);
    expect(readOnlyShortcuts.some((s) => s.category === 'cfdi')).toBe(false);
    expect(readOnlyShortcuts.some((s) => s.category === 'cuentas')).toBe(false);

    const ownerShortcuts = filterShortcutsForRole(SHORTCUT_DATABASE, { isOwner: true });
    expect(ownerShortcuts.some((s) => s.id === 'g-empresa')).toBe(false);
    expect(ownerShortcuts.some((s) => s.id === 'g-prev-period')).toBe(false);
    expect(ownerShortcuts.some((s) => s.id === 'g-next-period')).toBe(false);

    const dialogRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const shortcutsHtml = renderToStaticMarkup(
      React.createElement(KeyboardShortcutsModal, { dialogRef, isOpen: false })
    );
    expect(shortcutsHtml).toContain('aria-label="Ir al módulo Catálogo de Cuentas: Navegar Árbol de Cuentas"');

    const authSrc = readProjectFile('src/components/auth/AuthModal.tsx');
    expect(authSrc).toContain('useSubmitLock');
    expect(authSrc).toContain('submitLock.runLocked');

    const wizardHookSrc = readProjectFile('src/components/onboarding/useCompanyOnboardingWizard.ts');
    expect(wizardHookSrc).toContain('useSubmitLock');
    expect(wizardHookSrc).toContain('submitLock.runLocked');

    const wizardModalSrc = readProjectFile('src/components/onboarding/CompanyOnboardingWizardModal.tsx');
    expect(wizardModalSrc).toContain('setConfirmDiscard(true);');
    expect(wizardModalSrc).not.toContain('setConfirmDiscard((prev) => !prev)');

    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    expect(routerSrc).toContain('defaultNotFoundComponent: NotFoundRouteFallback');
    expect(routerSrc).toContain('Página no encontrada (404)');
    expect(routerSrc).toContain('withOperationalRouteGuard(DespachoMonitorRoutePage)');
    const despachoPageSrc = readProjectFile('src/views/despacho/DespachoMonitorRoutePage.tsx');
    expect(despachoPageSrc).toContain("() => import('../ajustes/DespachoMonitorPanel')");
  });
});
