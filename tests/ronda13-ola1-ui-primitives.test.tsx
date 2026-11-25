import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AlertBanner,
  Button,
  Checkbox,
  ClearFiltersButton,
  DropdownMenu,
  FormField,
  IconButton,
  InlineConfirm,
  Kbd,
  ModalShell,
  RadioCard,
  SearchInput,
  SectionCard,
  SegmentedControl,
  StatusBadge,
  TableShell,
  Textarea,
  type ModalShellProps
} from '../src/components/ui';
import { AccountPickerCombobox } from '../src/components/account-picker/AccountPickerCombobox';
import { AccountPickerDropdown } from '../src/components/account-picker/AccountPickerDropdown';
import { handleTablistKeyDown } from '../src/hooks/useTablistKeyboard';

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Ronda 13 — Ola 1: Tokens CSS, Primitivos UI y Accesibilidad P0', () => {
  it('styles.css corrige tokens :root, dialog:modal, tabbar [role=group] y popover progresivo', () => {
    const css = readProjectFile('src/styles.css');
    expect(css).toContain('--brand-cobalt: #1d4ed8;');
    expect(css).toContain('--brand-cobalt-hover: #1e40af;');
    expect(css).toContain('--brand-ink-muted: #475569;');
    expect(css).toContain('dialog:modal');
    expect(css).toContain('overscroll-behavior: contain;');
    expect(css).toContain('overflow: hidden;');
    expect(css).toContain('.erp-tabbar-wrap [role="group"]');
    expect(css).toContain('[popover].erp-dropdown-popover');
    expect(css).toContain('@supports (position-area: block-end)');
    expect(css).toContain('@supports not (position-area: block-end)');
    expect(css).toContain('max-inline-size: calc(100vw - 1.5rem);');
  });

  it('Button renderiza spinner automático al estar loading y soporta ref', () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" loading leftIcon={<span data-testid="plus">+</span>}>
        Guardar
      </Button>
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('animate-spin');
    expect(html).not.toContain('data-testid="plus"');
  });

  it('ModalShell evita role="dialog" redundante, omite aria-describedby sin subtitle y soporta surface="dark"', () => {
    const dummyRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const baseProps: ModalShellProps = {
      dialogRef: dummyRef,
      isOpen: false,
      onClose: () => {},
      title: 'Título modal',
      titleId: 'm-title',
      descriptionId: 'm-desc',
      children: <p>Cuerpo</p>
    };

    const lightHtml = renderToStaticMarkup(<ModalShell {...baseProps} descriptionId={undefined} />);
    expect(lightHtml).not.toContain('role="dialog"');
    expect(lightHtml).not.toContain('aria-describedby');
    expect(lightHtml).toContain('flex-wrap items-start justify-between gap-2.5');

    const externalDescHtml = renderToStaticMarkup(<ModalShell {...baseProps} />);
    expect(externalDescHtml).toContain('aria-describedby="m-desc"');

    const alertDarkHtml = renderToStaticMarkup(
      <ModalShell {...baseProps} subtitle="Detalle" role="alertdialog" surface="dark" />
    );
    expect(alertDarkHtml).toContain('role="alertdialog"');
    expect(alertDarkHtml).toContain('aria-describedby="m-desc"');
    expect(alertDarkHtml).toContain('dark-surface');

    const modalSrc = readProjectFile('src/components/ui/ModalShell.tsx');
    expect(modalSrc).toContain('dialog.showModal()');
    expect(modalSrc).toContain('dialog.close()');
    expect(modalSrc).toContain('handledByCancelRef');
  });

  it('InlineConfirm deriva tonos, usa Button con spinner y maneja Escape en el contenedor', () => {
    const html = renderToStaticMarkup(
      <InlineConfirm
        tone="warning"
        message="¿Continuar?"
        busy
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(html).toContain('bg-amber-50 border-amber-300 text-amber-950');
    expect(html).toContain('animate-spin');

    const src = readProjectFile('src/components/ui/InlineConfirm.tsx');
    expect(src).toContain('e.stopPropagation()');
    expect(src).toContain('cancelRef.current?.focus()');
    expect(src).not.toContain('window.addEventListener');
  });

  it('FormControls separa labelExtra fuera de <label>, genera ids, limpia foco doble y exporta Textarea', () => {
    const html = renderToStaticMarkup(
      <div>
        <FormField
          label="RFC"
          htmlFor="rfc-input"
          labelExtra={<button type="button">Ayuda</button>}
          hint="12 o 13 caracteres"
        >
          <Textarea id="rfc-input" rows={2} />
        </FormField>
        <ClearFiltersButton onClick={() => {}} count={2} />
      </div>
    );
    expect(html).toContain('<label for="rfc-input"');
    expect(html).toContain('</label><div class="shrink-0"><button type="button">Ayuda</button></div>');
    expect(html).not.toMatch(/<label[^>]*>(?:(?!<\/label>).)*<button/);
    expect(html).toContain('id="rfc-input-hint"');
    expect(html).toContain('text-slate-600');
    expect(html).toContain('<textarea');
    expect(html).toContain('rounded-lg');

    const src = readProjectFile('src/components/ui/FormControls.tsx');
    expect(src).not.toContain('focus-visible:outline-2');
    expect(src).toContain('disabled:text-slate-600');
  });

  it('AlertBanner usa rounded-2xl, liveMode configurable y dismiss >=32px', () => {
    const defaultDanger = renderToStaticMarkup(
      <AlertBanner tone="danger" onDismiss={() => {}}>
        Error estático
      </AlertBanner>
    );
    expect(defaultDanger).toContain('rounded-2xl');
    expect(defaultDanger).toContain('role="status"');
    expect(defaultDanger).toContain('min-h-[32px] min-w-[32px]');

    const explicitAlert = renderToStaticMarkup(
      <AlertBanner tone="danger" liveMode="alert">
        Error transitorio
      </AlertBanner>
    );
    expect(explicitAlert).toContain('role="alert"');

    const noLive = renderToStaticMarkup(
      <AlertBanner tone="info" liveMode="none">
        Aviso pasivo
      </AlertBanner>
    );
    expect(noLive).not.toContain('role=');
  });

  it('StatusBadge agrega tabular-nums en pill y tono orange', () => {
    const html = renderToStaticMarkup(
      <StatusBadge tone="orange" shape="pill">
        48h pendientes
      </StatusBadge>
    );
    expect(html).toContain('tabular-nums');
    expect(html).toContain('bg-orange-50 text-orange-800 border-orange-200');
  });

  it('handleTablistKeyDown omite pestañas disabled en ArrowRight, ArrowLeft, Home y End', () => {
    const tabs = [
      { id: 'a', disabled: true },
      { id: 'b' },
      { id: 'c', disabled: true },
      { id: 'd' }
    ] as const;
    const selected: string[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 0;

    try {
      const mkEvent = (key: string) =>
        ({ key, preventDefault: () => {} }) as unknown as React.KeyboardEvent<HTMLElement>;

      handleTablistKeyDown(mkEvent('ArrowRight'), tabs, 'b', (id) => selected.push(id), 'tab-');
      handleTablistKeyDown(mkEvent('ArrowLeft'), tabs, 'b', (id) => selected.push(id), 'tab-');
      handleTablistKeyDown(mkEvent('Home'), tabs, 'd', (id) => selected.push(id), 'tab-');
      handleTablistKeyDown(mkEvent('End'), tabs, 'b', (id) => selected.push(id), 'tab-');
    } finally {
      globalThis.requestAnimationFrame = origRaf;
    }

    expect(selected).toEqual(['d', 'd', 'b', 'd']);
  });

  it('SearchInput aplica ariaLabel a <search>, espaciado sm y contraste WCAG AA en <kbd>', () => {
    const html = renderToStaticMarkup(
      <SearchInput
        value=""
        onChange={() => {}}
        ariaLabel="Buscar pólizas"
        size="sm"
        hintKey="⌘K"
      />
    );
    expect(html).toContain('<search aria-label="Buscar pólizas"');
    expect(html).toContain('pl-8 pr-8');
    expect(html).toContain('text-slate-700');
  });

  it('Nuevos primitivos SectionCard, IconButton, SegmentedControl, TableShell, Checkbox/RadioCard, Kbd y DropdownMenu', () => {
    const sectionHtml = renderToStaticMarkup(
      <SectionCard title="Resumen" subtitle="Subtítulo" badge={<StatusBadge>OK</StatusBadge>}>
        <p>Contenido</p>
      </SectionCard>
    );
    expect(sectionHtml).toContain('<section');
    expect(sectionHtml).toContain('aria-labelledby=');
    expect(sectionHtml).toContain('bg-white rounded-2xl border border-slate-300/90');

    const iconBtnHtml = renderToStaticMarkup(
      <IconButton ariaLabel="Eliminar fila" size="lg" surface="dark" loading />
    );
    expect(iconBtnHtml).toContain('aria-label="Eliminar fila"');
    expect(iconBtnHtml).toContain('min-h-[44px] min-w-[44px]');
    expect(iconBtnHtml).toContain('dark-focus-ring');
    expect(iconBtnHtml).toContain('animate-spin');

    const segHtml = renderToStaticMarkup(
      <SegmentedControl
        ariaLabel="Vista"
        tone="dark"
        value="a"
        onChange={() => {}}
        options={[
          { id: 'a', label: 'Activos', count: 4 },
          { id: 'b', label: 'Bajas', disabled: true }
        ]}
      />
    );
    expect(segHtml).toContain('role="group"');
    expect(segHtml).toContain('aria-pressed="true"');
    expect(segHtml).toContain('tabular-nums');

    const tableHtml = renderToStaticMarkup(
      <TableShell caption="Libro diario" stickyHeader>
        <tbody>
          <tr>
            <td>101</td>
          </tr>
        </tbody>
      </TableShell>
    );
    expect(tableHtml).toContain('tabindex="0"');
    expect(tableHtml).toContain('role="region"');
    expect(tableHtml).toContain('erp-sticky-table');
    expect(tableHtml).toContain('class="visually-hidden">Libro diario</caption>');

    const emptyTableHtml = renderToStaticMarkup(
      <TableShell caption="Vacía" isEmpty emptyTitle="Sin datos">
        <tbody />
      </TableShell>
    );
    expect(emptyTableHtml).toContain('Sin datos');
    expect(emptyTableHtml).not.toContain('<table');

    const checkHtml = renderToStaticMarkup(
      <div>
        <Checkbox label="Aceptar" description="Detalle" checked onChange={() => {}} />
        <RadioCard name="opt" value="1" checked onChange={() => {}} label="Opción 1" description="Desc" />
      </div>
    );
    expect(checkHtml).toContain('accent-blue-700');
    expect(checkHtml).toContain('type="checkbox"');
    expect(checkHtml).toContain('type="radio"');
    expect(checkHtml).not.toMatch(/<label[^>]*>(?:(?!<\/label>).)*<label/);

    const menuHtml = renderToStaticMarkup(
      <div>
        <Kbd>Esc</Kbd>
        <DropdownMenu
          triggerLabel="Acciones"
          items={[{ id: '1', label: 'Exportar', onSelect: () => {} }]}
        />
      </div>
    );
    expect(menuHtml).toContain('<kbd');
    expect(menuHtml).toContain('popover="auto"');
    expect(menuHtml).toMatch(/popovertarget=/i);
    expect(menuHtml).toContain('erp-dropdown-popover');
    expect(menuHtml).not.toContain('role="menu"');
    expect(menuHtml).not.toContain('aria-haspopup');
  });

  it('AccountPickerCombobox soporta id/disabled y AccountPickerDropdown mantiene listbox con 0 resultados', () => {
    const comboHtml = renderToStaticMarkup(
      <AccountPickerCombobox
        id="acct-combo"
        disabled
        accounts={[]}
        value=""
        onChange={() => {}}
      />
    );
    expect(comboHtml).toContain('id="acct-combo"');
    expect(comboHtml).toContain('disabled=""');

    const mockVirtualizer = {
      getTotalSize: () => 0,
      getVirtualItems: () => []
    } as unknown as Parameters<typeof AccountPickerDropdown>[0]['rowVirtualizer'];

    const dropdownHtml = renderToStaticMarkup(
      <AccountPickerDropdown
        floatingRef={() => {}}
        floatingStyles={{}}
        listRef={{ current: null }}
        listboxId="lb-test"
        query="999"
        value=""
        highlightedIndex={0}
        setHighlightedIndex={() => {}}
        filteredAccounts={[]}
        rowVirtualizer={mockVirtualizer}
        onSelect={() => {}}
      />
    );
    expect(dropdownHtml).toContain('id="lb-test"');
    expect(dropdownHtml).toContain('role="listbox"');
    expect(dropdownHtml).toContain('aria-live="polite"');
    expect(dropdownHtml).toContain('text-slate-600');
  });
});
