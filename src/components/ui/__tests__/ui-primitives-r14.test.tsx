import { readView } from '../../../../tests/vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AlertBanner, Button,
  FormField,
  Input,
  KpiCard,
  ModalShell,
  RadioCard,
  SearchInput,
  SegmentedControl,
  TableShell
} from '../index';
import { PeriodLockConfirmDialog } from '../../shell/PeriodLockConfirmDialog';

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Ronda 14 — Ola 1: Hotfixes P0 y Endurecimiento de Primitivos UI', () => {
  it('PeriodLockConfirmDialog respeta isOpen={false} sin auto-apertura', () => {
    const dialogRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const closedHtml = renderToStaticMarkup(
      <PeriodLockConfirmDialog
        dialogRef={dialogRef}
        isOpen={false}
        isPeriodLocked={false}
        companyName="Demo SA"
        companyRfc="DEM010101AAA"
        period={5}
        year={2026}
        isPending={false}
        onCancel={() => {}}
        onConfirm={() => {}}
      />
    );
    expect(closedHtml).toContain('<dialog');
    expect(closedHtml).toContain('role="alertdialog"');
    expect(closedHtml).not.toContain(' open=""');

    const headerSrc = readProjectFile('src/components/shell/AppShellTopHeader.tsx');
    expect(headerSrc).toContain('isLockConfirmOpen');
    expect(headerSrc).not.toContain('lockConfirmDialogRef.current?.showModal()');
  });

  it('AppShellModals conecta isOpen real desde isModalOpen y CompanySwitcherModal usa deferClose', () => {
    const modalsSrc = readView('src/components/shell/AppShellModals.tsx','DialogosGlobales');
    expect(modalsSrc).toContain("const isWizardOpen = isModalOpen('COMPANY_WIZARD')");
    expect(modalsSrc).toContain("const isSwitcherOpen = isModalOpen('COMPANY_SWITCHER')");
    expect(modalsSrc).toContain("const isShortcutsOpen = isModalOpen('SHORTCUTS')");
    expect(modalsSrc).toContain('isOpen={isWizardOpen}');
    expect(modalsSrc).toContain('isOpen={isSwitcherOpen}');
    expect(modalsSrc).toContain('isOpen={isShortcutsOpen}');
    expect(modalsSrc).toContain("onClose={() => closeModal('COMPANY_SWITCHER')}");
    expect(modalsSrc).toContain("onClose={() => closeModal('SHORTCUTS')}");

    const switcherSrc = readView('src/components/company-switcher/CompanySwitcherModal.tsx','CambioEmpresa');
    expect(switcherSrc).toContain('deferClose={Boolean(pendingTargetCompany)}');
    expect(switcherSrc).not.toContain('isOpen={true}');
  });

  it('ModalShell auto-genera descriptionId cuando hay subtitle y usa IconButton para cerrar', () => {
    const dialogRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const html = renderToStaticMarkup(
      <ModalShell
        dialogRef={dialogRef}
        isOpen={false}
        onClose={() => {}}
        title="Modal con subtítulo"
        subtitle="Descripción automática"
        titleId="auto-desc-title"
        surface="dark"
      >
        <p>Contenido</p>
      </ModalShell>
    );
    const descMatch = html.match(/aria-describedby="([^"]+)"/);
    expect(descMatch).not.toBeNull();
    const generatedId = descMatch?.[1] ?? '';
    expect(generatedId.length).toBeGreaterThan(0);
    expect(html).toContain(`id="${generatedId}"`);
    expect(html).toContain('dark-focus-ring');
    expect(html).toContain('min-h-[44px] min-w-[44px]');
  });

  it('TableShell stickyHeader aplica max-h-[70vh] overflow-y-auto, respeta maxHeightClassName y print reset', () => {
    const defaultSticky = renderToStaticMarkup(
      <TableShell caption="Movimientos" stickyHeader>
        <tbody>
          <tr>
            <td>100</td>
          </tr>
        </tbody>
      </TableShell>
    );
    expect(defaultSticky).toContain('erp-table-region');
    expect(defaultSticky).toContain('max-h-[70vh] overflow-y-auto');

    const customSticky = renderToStaticMarkup(
      <TableShell caption="Movimientos" stickyHeader maxHeightClassName="max-h-96">
        <tbody>
          <tr>
            <td>100</td>
          </tr>
        </tbody>
      </TableShell>
    );
    expect(customSticky).toContain('max-h-96 overflow-y-auto');
    expect(customSticky).not.toContain('max-h-[70vh]');

    const css = readProjectFile('src/styles.css');
    expect(css).toContain('.erp-table-region');
    expect(css).not.toContain('.fb-tabbar-shell');
    expect(css).toContain('margin-block-start: 0.25rem;');
  });

  it('RadioCard evita doble lectura enlazando aria-labelledby y aria-describedby sin anidar descripción en <label>', () => {
    const html = renderToStaticMarkup(
      <RadioCard
        name="catalog"
        value="sat"
        checked
        onChange={() => {}}
        label="Catálogo SAT Estándar"
        description="Incluye cuentas de mayor Anexo 24."
      />
    );
    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(labelledBy).toBeDefined();
    expect(describedBy).toBeDefined();
    expect(html).toContain(`<label id="${labelledBy}"`);
    expect(html).toContain(`<p id="${describedBy}"`);
    expect(html).not.toMatch(/<label[^>]*>(?:(?!<\/label>).)*Incluye cuentas de mayor/);
  });

  it('Button surface="dark", SegmentedControl fullWidth, KpiCard w-full y AlertBanner con IconButton', () => {
    const darkBtn = renderToStaticMarkup(
      <Button variant="primary" surface="dark">
        Acción oscura
      </Button>
    );
    expect(darkBtn).toContain('dark-focus-ring');
    expect(darkBtn).toContain('bg-blue-600');

    const segFull = renderToStaticMarkup(
      <SegmentedControl
        ariaLabel="Periodo"
        fullWidth
        value="mes"
        onChange={() => {}}
        options={[
          { id: 'mes', label: 'Mes' },
          { id: 'anio', label: 'Año' }
        ]}
      />
    );
    expect(segFull).toContain('grid grid-flow-col auto-cols-fr w-full');
    expect(segFull).not.toContain('inline-flex flex-wrap');

    const kpiBtn = renderToStaticMarkup(
      <KpiCard label="Total" value="$1,200.00" onClick={() => {}} />
    );
    expect(kpiBtn).toContain('<button type="button"');
    expect(kpiBtn).toContain('w-full ');

    const bannerHtml = renderToStaticMarkup(
      <AlertBanner tone="info" onDismiss={() => {}} dismissLabel="Cerrar alerta">
        Aviso
      </AlertBanner>
    );
    expect(bannerHtml).toContain('aria-label="Cerrar alerta"');
    expect(bannerHtml).toContain('min-h-[32px] min-w-[32px]');
  });

  it('FormControls restaura :focus-visible, marca * con aria-hidden y soporta Input ref y rightAddonInteractive', () => {
    const dummyRef = { current: null } as React.RefObject<HTMLInputElement | null>;
    const html = renderToStaticMarkup(
      <FormField label="Contraseña" htmlFor="pwd-test" required>
        <Input
          id="pwd-test"
          ref={dummyRef}
          rightAddonInteractive
          rightAddon={<button type="button">Ver</button>}
        />
      </FormField>
    );
    expect(html).toContain('aria-hidden="true">*</span>');
    expect(html).toContain('<button type="button">Ver</button>');
    expect(html).not.toContain('pointer-events-none right-3');
    expect(html).not.toContain('focus-visible:outline-none');
    expect(html).not.toContain('focus:outline-none');

    const searchHtml = renderToStaticMarkup(
      <SearchInput value="iva" onChange={() => {}} placeholder="Buscar concepto..." />
    );
    expect(searchHtml).toContain('<input type="search"');
    expect(searchHtml).toContain('placeholder="Buscar concepto..."');
    expect(searchHtml).toContain('aria-label="Buscar concepto..."');
    expect(searchHtml).toContain('autoComplete="off"');
    expect(searchHtml).toContain('spellCheck="false"');
  });

  it('DropdownMenu incluye fallback beforetoggle y Bóveda CFDI corrige contraste en filas canceladas', () => {
    const dropdownSrc = readProjectFile('src/components/ui/DropdownMenu.tsx');
    expect(dropdownSrc).toContain('beforetoggle');
    expect(dropdownSrc).toContain('getBoundingClientRect');

    const tableSrc = readProjectFile('src/views/cfdi/TablaCfdiContenido.tsx');
    expect(tableSrc).not.toContain('opacity-70');
    expect(tableSrc).toContain('bg-slate-50 text-slate-600');

    const colsSrc = readProjectFile('src/views/cfdi/columnasImportesCfdi.tsx');
    expect(colsSrc).toContain('line-through decoration-slate-500 text-slate-600');

    const cellsSrc = readProjectFile('src/views/cfdi/CfdiTableCells.tsx');
    expect(cellsSrc).toContain('line-through decoration-slate-500');
  });
});
