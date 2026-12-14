import { readView } from './vistas-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildLedgerPeriodSuffix } from '../src/components/account-ledger/useAccountLedger';
import { toFriendlyErrorMessage } from '../src/lib/friendly-error';
import type { Poliza, PolizaTemplate } from '../src/shared/types';
import { CatalogoHeaderBar } from '../src/views/catalogo/CatalogoHeaderBar';
import { parsePolizasUrlSearch } from '../src/views/polizas/filterPolizas';
import { PolizaCardItem } from '../src/views/polizas/PolizaCardItem';
import { PolizaEditorFooter } from '../src/views/polizas/PolizaEditorFooter';
import {
  countMovementsMissingAccount,
  isPolizaPeriodLockedForScope,
  resolveDraftTargetPeriod
} from '../src/views/polizas/polizaEditorHelpers';
import { PolizaEditorSubtitle } from '../src/views/polizas/PolizaEditorTitleBar';
import { formatMovementAmountDisplay } from '../src/views/polizas/PolizaMovementAmountCells';
import {
  stripTemplateDraftIds,
  toTemplateDraftRows
} from '../src/views/polizas/polizaTemplateHelpers';
import { PolizaTemplatesSavedList } from '../src/views/polizas/PolizaTemplatesSavedList';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const OWNED_MODIFIED_FILES = [
  'src/components/account-picker/AccountPickerCombobox.tsx',
  'src/components/account-ledger/AccountLedgerModal.tsx',
  'src/components/account-ledger/useAccountLedger.ts',
  'src/views/PolizasView.tsx',
  'src/views/polizas/AsambleaTraspasoModal.tsx',
  'src/views/polizas/PolizaCardItem.tsx',
  'src/views/polizas/PolizaEditorConfirmBanners.tsx',
  'src/views/polizas/PolizaEditorFooter.tsx',
  'src/views/polizas/PolizaEditorHeader.tsx',
  'src/views/polizas/PolizaEditorModal.tsx',
  'src/views/polizas/PolizaEditorTitleBar.tsx',
  'src/views/polizas/PolizaImportModal.tsx',
  'src/views/polizas/PolizaMovementAmountCells.tsx',
  'src/views/polizas/PolizaMovementRow.tsx',
  'src/views/polizas/PolizaTemplateRow.tsx',
  'src/views/polizas/PolizaTemplatesModal.tsx',
  'src/views/polizas/PolizaTemplatesSavedList.tsx',
  'src/views/polizas/filterPolizas.ts',
  'src/views/polizas/polizaEditorHelpers.ts',
  'src/lib/services/poliza-import-formats.ts',
  'src/views/polizas/polizaTemplateHelpers.ts',
  'src/views/polizas/usePolizasDataQueries.ts',
  'src/views/polizas/usePolizasManager.ts',
  'src/views/polizas/usePolizasMutations.ts',
  'src/views/polizas/usePolizasSearchFilters.ts',
  'src/views/CatalogoCuentasView.tsx',
  'src/views/catalogo/CatalogoCsvImportPreviewModal.tsx',
  'src/views/catalogo/CatalogoHeaderBar.tsx',
  'src/views/catalogo/ReclassifyAccountModal.tsx',
  'src/views/catalogo/useCatalogoKeyboardNavigation.ts',
  'src/views/catalogo/useCatalogoManager.ts'
] as const;

const SAMPLE_POLIZA: Poliza = {
  id: 'pol-1',
  companyId: 'comp-1',
  ejercicio: 2026,
  periodo: 11,
  folio: 42,
  tipo: 'EGRESO',
  fecha: '2026-11-15',
  concepto: 'Pago de honorarios profesionales',
  origin: 'MANUAL',
  cfdiUuid: '11111111-1111-1111-1111-111111111111',
  cfdiUuids: [
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    '33333333-3333-3333-3333-333333333333',
    '44444444-4444-4444-4444-444444444444'
  ],
  isBalanced: true,
  totalCargos: 1160,
  totalAbonos: 1160,
  movements: [],
  createdAt: '2026-11-15T00:00:00Z'
};

describe('Ronda 23 Ola 2 — Pólizas, Catálogo, AccountPicker y Auxiliar Contable', () => {
  test('0. Todos los archivos src/ modificados o creados cumplen <= 350 líneas y cero `: any`', () => {
    for (const file of OWNED_MODIFIED_FILES) {
      const content = readSrc(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('1. [UI-02] AccountPickerCombobox usa FloatingPortal root en dialog, Tab confirma cuando difiere de value y title={displayValue}', () => {
    const src = readView('src/components/account-picker/AccountPickerCombobox.tsx', 'useListaDeCuentas.ts#useListaDeCuentas', 'SelectorCuenta');
    expect(src).toContain("containerRef.current?.closest('dialog') ?? undefined");
    expect(src).toContain('<FloatingPortal root={portalRoot}>');
    expect(src).toContain('selected && selected.id !== value');
    expect(src).toContain('title={displayValue}');
  });

  test('2. [UI-09] Protección contra pérdida de borrador en plantillas rápidas, pre-pólizas, CFDI y cambio de empresa/periodo', () => {
    const modalSrc = readPolizaComponent('src/views/polizas/PolizaEditorModal.tsx');
    expect(modalSrc).toContain('handleRequestQuickTemplate');
    expect(modalSrc).toContain('handleRequestSavedTemplate');
    expect(modalSrc).toContain('handleRequestPrimaryCfdi');
    expect(modalSrc).toContain('PolizaEditorConfirmBanners');

    const managerSrc = readPolizaComponent('src/views/polizas/usePolizasManager.ts') + '\n' + readSrc('src/views/polizas/usePolizaEditorActions.ts');
    expect(managerSrc).toContain('usePolizasContextSync');
    expect(managerSrc).toContain('pendingCfdiOverwriteUuid');
    expect(managerSrc).toContain('!options?.confirmed && isDraftDirtyRef.current');
    expect(managerSrc).toContain('Borrador descartado por cambio de empresa');
  });

  test('3. [UI-15] Candado SAT por periodo en scope != CURRENT y empty state de error en AsambleaTraspasoModal', () => {
    expect(
      isPolizaPeriodLockedForScope({
        periodScope: 'YTD',
        periodo: 11,
        isPeriodLocked: true,
        periodLocksMap: { 11: false, 12: true }
      })
    ).toBe(false);

    expect(
      isPolizaPeriodLockedForScope({
        periodScope: 'YTD',
        periodo: 12,
        isPeriodLocked: false,
        periodLocksMap: { 11: false, 12: true }
      })
    ).toBe(true);

    expect(
      resolveDraftTargetPeriod({
        editingPolizaId: null,
        editingPolizaPeriodo: null,
        fecha: '2026-11-15',
        currentYear: 2026,
        currentPeriod: 12
      })
    ).toBe(11);

    const managerSrc = readPolizaComponent('src/views/polizas/usePolizasManager.ts') + '\n' + readSrc('src/views/polizas/usePolizaEditorActions.ts');
    expect(managerSrc).toContain('isPolizaPeriodLockedForScope');
    expect(managerSrc).toContain('isEditorPeriodLocked');

    const mutationsSrc = readPolizaComponent('src/views/polizas/usePolizasMutations.ts');
    expect(mutationsSrc).toContain('isPolizaPeriodLockedForScope');

    const asambleaSrc = readPolizaComponent('src/views/polizas/AsambleaTraspasoModal.tsx');
    expect(asambleaSrc).toContain('isError');
    expect(asambleaSrc).toContain('refetch');
    expect(asambleaSrc).toContain('EmptyState');
    expect(asambleaSrc).toContain('Reintentar');
    expect(asambleaSrc).toContain('toFriendlyErrorMessage');
  });

  test('4. [UI-11/UI-19] toFriendlyErrorMessage en Pólizas/Catálogo, Ctrl+Enter con requestSubmit y aviso de renglones sin cuenta', () => {
    const friendly = toFriendlyErrorMessage(
      new Error('Failed to fetch'),
      'Fallback'
    );
    expect(friendly).toContain('conexión');

    for (const file of [
      'src/views/PolizasView.tsx',
      'src/views/polizas/usePolizasMutations.ts',
      'src/views/polizas/PolizaTemplatesModal.tsx',
      'src/views/polizas/PolizaImportModal.tsx',
      'src/views/CatalogoCuentasView.tsx',
      'src/views/catalogo/useCatalogoManager.ts',
      'src/views/catalogo/ReclassifyAccountModal.tsx'
    ]) {
      const src = file.startsWith('src/views/polizas/') || file === 'src/views/PolizasView.tsx' ? readPolizaComponent(file)
        : file === 'src/views/CatalogoCuentasView.tsx' ? readView(file, 'CatalogoPrincipal')
        : file.endsWith('/ReclassifyAccountModal.tsx') ? readView(file, 'useReclasificarMovimientos.ts#useReclasificarMovimientos')
        : readView(file, 'useBorradorCuenta.ts#useBorradorCuenta', 'useArchivoCatalogo.ts#useArchivoCatalogo');
      expect(src).toContain('toFriendlyErrorMessage');
    }

    const importSrc = readPolizaComponent('src/views/polizas/PolizaImportModal.tsx');
    expect(importSrc).toContain('try {');
    expect(importSrc).toContain('await file.arrayBuffer()');
    expect(importSrc).toContain('confirmDiscard');
    expect(importSrc).toContain('InlineConfirm');

    const modalSrc = readPolizaComponent('src/views/polizas/PolizaEditorModal.tsx');
    expect(modalSrc).toContain("document.getElementById('poliza-form') as HTMLFormElement | null)?.requestSubmit()");

    expect(
      countMovementsMissingAccount([
        { accountId: '', referencia: 'R1', concepto: 'Sin cuenta', cargo: 500, abono: 0 },
        { accountId: 'acc-1', referencia: 'R1', concepto: 'Con cuenta', cargo: 0, abono: 500 },
        { accountId: '', referencia: 'R2', concepto: 'Cero', cargo: 0, abono: 0 }
      ])
    ).toBe(1);

    const footerHtml = renderToStaticMarkup(
      createElement(PolizaEditorFooter, {
        isBalanced: true,
        totalCargos: 500,
        totalAbonos: 500,
        difference: 0,
        missingAccountCount: 1,
        isPendingSave: false,
        isPeriodLocked: false,
        editingPolizaId: null,
        submitButtonRef: { current: null },
        autoBalanceDifference: () => {},
        onCancel: () => {}
      })
    );
    expect(footerHtml).toContain('1 renglón con importe sin cuenta');
  });

  test('5. [Quick Wins #5/#6/#10 + UI-22/23/25] Formato es-MX, CopyableChip, Auxiliar->Pólizas, Catálogo, Reclassify, Plantillas y titles', () => {
    expect(formatMovementAmountDisplay(1450000)).toBe('1,450,000.00');
    expect(formatMovementAmountDisplay(0)).toBe('');

    const amountCellsSrc = readPolizaComponent('src/views/polizas/PolizaMovementAmountCells.tsx');
    expect(amountCellsSrc).toContain('e.currentTarget');
    expect(amountCellsSrc).toContain('.select()');
    expect(amountCellsSrc).toContain('appendBlankDraftMovement(prev, affectableAccounts, concepto)');

    const cardHtml = renderToStaticMarkup(
      createElement(PolizaCardItem, {
        pol: SAMPLE_POLIZA,
        isExpanded: false,
        compactMode: true,
        isExactMatch: false,
        isPeriodLocked: false,
        copiedPolizaId: null,
        confirmDeleteId: null,
        onToggleExpand: () => {},
        onCopyPoliza: () => {},
        onDuplicate: () => {},
        onEdit: () => {},
        onConfirmDelete: () => {},
        onCancelDelete: () => {},
        onRequestDelete: () => {},
        onOpenLedger: () => {}
      })
    );
    expect(cardHtml).toContain('Copiar folio EGRESO #42');
    expect(cardHtml).toContain('title="CFDIs adicionales: 44444444-4444-4444-4444-444444444444"');

    const ledgerModalSrc = readView('src/components/account-ledger/AccountLedgerModal.tsx', 'VistaAuxiliar', 'FiltrosAuxiliar');
    expect(ledgerModalSrc).toContain('disabled={isFetching || isExporting}');
    const ledgerHookSrc = readView('src/components/account-ledger/useAccountLedger.ts', 'useDescargaAuxiliar.ts#useDescargaAuxiliar');
    expect(ledgerHookSrc).toContain("toast.success(");
    expect(ledgerHookSrc).toContain("periodo: String(entry.periodo)");
    expect(buildLedgerPeriodSuffix(1, 3)).toBe('P01-P03');

    const parsedSearch = parsePolizasUrlSearch({
      search: 'EGRESO #42',
      scope: 'RANGE',
      periodo: '11'
    });
    expect(parsedSearch).toEqual({
      urlSearchParam: 'EGRESO #42',
      isNewRequested: false,
      urlPeriodScope: 'RANGE',
      urlPeriodo: 11
    });
    const searchFiltersSrc = readSrc('src/views/polizas/usePolizasSearchFilters.ts');
    expect(searchFiltersSrc).toContain('urlPeriodScope');
    expect(searchFiltersSrc).toContain('urlPeriodo');

    const emptyCatalogHtml = renderToStaticMarkup(
      createElement(CatalogoHeaderBar, {
        csvImportRef: { current: null },
        filteredCount: 0,
        onImportCsv: () => {},
        onExportCsv: () => {},
        onOpenCreateModal: () => {}
      })
    );
    expect(emptyCatalogHtml).toContain('disabled=""');
    expect(emptyCatalogHtml).toContain('No hay cuentas visibles para exportar');

    const navSrc = readView('src/views/catalogo/useCatalogoKeyboardNavigation.ts', 'atajosFila.ts#manejarFila');
    expect(navSrc).toContain('isRowButton && isArrowKey');
    expect(navSrc).toContain('tr[id^="acc-row-"]');

    const reclassifySrc = readView('src/views/catalogo/ReclassifyAccountModal.tsx', 'Reclasificacion', 'useReclasificarMovimientos.ts#useReclasificarMovimientos');
    expect(reclassifySrc).toContain('useSubmitLock');
    expect(reclassifySrc).toContain('lockedPeriodsInRange');

    const draftRows = toTemplateDraftRows([
      { accountCode: '601-01-001', concepto: 'Renta', cargoFixed: 100, abonoFixed: 0 }
    ]);
    expect(draftRows[0]?.id).toBeTruthy();
    expect(stripTemplateDraftIds(draftRows)[0]).not.toHaveProperty('id');

    const tplSrc = readPolizaComponent('src/views/polizas/PolizaTemplatesModal.tsx');
    expect(tplSrc).toContain('key={row.id}');
    expect(tplSrc).toContain('prevCompanyIdRef');
    expect(tplSrc).toContain('pendingEditTemplate');

    const subtitleHtml = renderToStaticMarkup(
      createElement(PolizaEditorSubtitle, {
        activeCompany: {
          id: 'c1',
          name: 'Empresa Muy Larga S.A. de C.V.',
          rfc: 'EML010101AAA',
          currentYear: 2026,
          currentPeriod: 11,
          regimenFiscal: '601',
          codigoPostal: '06600',
          maskFormat: 'XXX-XX-XXX',
          createdAt: '2026-01-01T00:00:00Z'
        },
        currentYear: 2026,
        currentPeriod: 11
      })
    );
    expect(subtitleHtml).toContain('title="Empresa Muy Larga S.A. de C.V."');

    const savedTpl: PolizaTemplate = {
      id: 't1',
      companyId: 'c1',
      name: 'Renta',
      tipo: 'EGRESO',
      conceptoDefault: 'Pago de renta mensual corporativa',
      movementsJson: [],
      createdAt: '2026-01-01T00:00:00Z'
    };
    const savedListHtml = renderToStaticMarkup(
      createElement(PolizaTemplatesSavedList, {
        templates: [savedTpl],
        isWriteBlocked: false,
        onUse: () => {},
        onEdit: () => {},
        onDelete: () => {}
      })
    );
    expect(savedListHtml).toContain('title="Pago de renta mensual corporativa"');

    const importModalSrc = readPolizaComponent('src/views/polizas/PolizaImportModal.tsx');
    expect(importModalSrc).toContain('title={pol.concepto}');

    const catPreviewSrc = readView('src/views/catalogo/CatalogoCsvImportPreviewModal.tsx', 'VistaImportacion', 'CambiosDelCatalogo');
    expect(catPreviewSrc).toContain('title={r.name}');
  });
});
