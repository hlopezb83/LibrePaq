import { readPolizaComponent } from './polizas-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../src/lib/decimal-input';
import { appendBlankDraftMovement } from '../src/views/polizas/polizaDirtyCheck';
import { buildPolizasToolsMenuItems } from '../src/views/polizas/PolizasToolsMenuItems';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Ronda 19 Ola 2 — Pólizas Contables UX', () => {
  test('1. [UI-C01 & UI-M03] decimal-input helpers + PolizaMovementAmountCells migration', () => {
    expect(sanitizeDecimalInput('$12,450.50')).toBe('12450.50');
    expect(sanitizeDecimalInput('  $ 1,234.567 ')).toBe('1234.56');
    expect(formatDecimalOnBlur('$12,450.5')).toBe('12450.50');
    expect(parseDecimalDraft('$12,450.50')).toBe(12450.5);

    const next = appendBlankDraftMovement(
      [{ _rowId: 'r1', accountId: 'a1', referencia: 'FAC-1', concepto: 'Renta', cargo: 100, abono: 0 }],
      [],
      'Fallback'
    );
    expect(next).toHaveLength(2);
    expect(next[1]!.cargo).toBe(0);
    expect(next[1]!.abono).toBe(0);
    expect(next[1]!.referencia).toBe('FAC-1');

    const src = readPolizaComponent('src/views/polizas/PolizaMovementAmountCells.tsx');
    expect(src).toContain('type="text"');
    expect(src).toContain('inputMode="decimal"');
    expect(src).not.toContain('type="number"');
    expect(src).toContain('sanitizeDecimalInput');
    expect(src).toContain('formatDecimalOnBlur');
    expect(src).toContain('onPaste');
    expect(src).toContain('toFixed(2)');
    expect(src).toContain('isBalanced');
    expect(src).toContain('appendBlankDraftMovement');
  });

  test('2. [UI-C07] useDraftPolizaMovements wraps resolveFiscalAccount in try/catch with toast.warning', () => {
    const src = readPolizaComponent('src/views/polizas/useDraftPolizaMovements.ts');
    expect(src).toContain('tryResolveAccount');
    expect(src).toContain('try {');
    expect(src).toContain('catch');
    expect(src).toContain('toast.warning');
    expect(src).toContain("accountId: defaultAcc?.id ?? ''");
    expect(src).toContain("accountId: ivaAcc?.id ?? ''");
    expect(src).toContain("return acc?.id ?? ''");
  });

  test('3. [UI-A03 & UI-B02 & UI-B03] PolizaEditorModal, PolizaEditorFooter & PolizaCardMovementsTable', () => {
    const modalSrc = readPolizaComponent('src/views/polizas/PolizaEditorModal.tsx');
    expect(modalSrc).toContain('pendingQuickTemplate');
    expect(modalSrc).toContain('computeIsDirty()');
    expect(modalSrc).toContain('[role="alertdialog"] button');

    const footerSrc = readPolizaComponent('src/views/polizas/PolizaEditorFooter.tsx');
    expect(footerSrc).toContain('Captura al menos dos partidas mayores a $0.00');
    expect(footerSrc).toContain('handleSaveTemplate');
    expect(footerSrc).toContain('try {');

    const tableSrc = readSrc('src/views/polizas/PolizaCardMovementsTable.tsx');
    expect(tableSrc).toContain('businessSegments');
    expect(tableSrc).toContain('segmentsById.get(mov.businessSegmentId)');
    expect(tableSrc).toContain('`${seg.code} — ${seg.name}`');
  });

  test('4. [UI-A11 & UI-M03] PolizasView, FilterBar, CardItem, HeaderActions & ToolsMenuItems', () => {
    const viewSrc = readPolizaComponent('src/views/PolizasView.tsx');
    expect(viewSrc).toContain('periodLocksMap');
    expect(viewSrc).toContain("m.periodScope !== 'CURRENT'");
    expect(viewSrc).toContain('periodLocksMap[pol.periodo]');

    const filterSrc = readPolizaComponent('src/views/polizas/PolizasFilterBar.tsx');
    expect(filterSrc).toContain("id: 'ORDEN'");

    const cardSrc = readPolizaComponent('src/views/polizas/PolizaCardItem.tsx');
    expect(cardSrc).toContain("pol.tipo === 'ORDEN'");
    expect(cardSrc).toContain("'purple'");

    const headerSrc = readPolizaComponent('src/views/polizas/PolizasHeaderActions.tsx');
    expect(headerSrc).toContain('wasClosePendingRef');
    expect(headerSrc).toContain('if (!isCloseYearPending) setConfirmCloseYear(false)');

    const toolsSrc = readSrc('src/views/polizas/PolizasToolsMenuItems.tsx');
    expect(toolsSrc).not.toContain('<div>');
    expect(toolsSrc).toContain('<span className="block">');

    const items = buildPolizasToolsMenuItems({
      currentYear: 2026,
      currentPeriod: 10,
      isReadOnlyClient: false,
      isWriteBlocked: false,
      isCloseYearBlocked: false,
      isCloseYearPending: false,
      hasPolizasToExport: true,
      onExportCsv: () => {},
      onOpenTemplatesModal: () => {},
      onOpenImportModal: () => {},
      onOpenAsambleaModal: () => {},
      onOpenPedimentoModal: () => {},
      onRequestCloseYear: () => {}
    });
    expect(items.length).toBeGreaterThanOrEqual(5);
  });

  test('5. [UI-A10 & UI-A03 & UI-M03] PolizaImportModal, PedimentoEditorModal, PolizaTemplatesModal & SavedList', () => {
    const importSrc = readPolizaComponent('src/views/polizas/PolizaImportModal.tsx');
    expect(importSrc).toContain('isCheckingLocks');
    expect(importSrc).toContain('importedKeys');
    expect(importSrc).toContain('importErrors');
    expect(importSrc).toContain('AlertBanner');

    const pedSrc = readPolizaComponent('src/views/polizas/PedimentoEditorModal.tsx');
    expect(pedSrc).toContain('deferClose={true}');
    expect(pedSrc).toContain('confirmDiscard');
    expect(pedSrc).toContain('InlineConfirm');

    const tplModalSrc = readPolizaComponent('src/views/polizas/PolizaTemplatesModal.tsx');
    expect(tplModalSrc).toContain('deferClose={true}');
    expect(tplModalSrc).toContain('confirmDiscard');
    expect(tplModalSrc).toContain('<option value="ORDEN">ORDEN</option>');

    const tplRowSrc = readSrc('src/views/polizas/PolizaTemplateRow.tsx');
    expect(tplRowSrc).toContain('AccountPickerCombobox');
    expect(tplRowSrc).toContain('sanitizeDecimalInput');

    const savedListSrc = readSrc('src/views/polizas/PolizaTemplatesSavedList.tsx');
    expect(savedListSrc).toContain('wasDeletingRef');
    expect(savedListSrc).toContain('if (!deletingId) setConfirmDeleteId(null)');
  });

  test('6. Line count <= 350 and 0 `: any` across all modified/created src/ files', () => {
    const ownedSrcFiles = [
      'src/views/polizas/PolizaMovementAmountCells.tsx',
      'src/views/polizas/useDraftPolizaMovements.ts',
      'src/views/polizas/PolizaEditorModal.tsx',
      'src/views/polizas/PolizaEditorFooter.tsx',
      'src/views/polizas/PolizaCardMovementsTable.tsx',
      'src/views/PolizasView.tsx',
      'src/views/polizas/PolizasLoadingSkeleton.tsx',
      'src/views/polizas/PolizasFilterBar.tsx',
      'src/views/polizas/PolizasHeaderActions.tsx',
      'src/views/polizas/PolizaCardItem.tsx',
      'src/views/polizas/PolizasToolsMenuItems.tsx',
      'src/views/polizas/PolizaImportModal.tsx',
      'src/views/polizas/PedimentoEditorModal.tsx',
      'src/views/polizas/PolizaTemplatesModal.tsx',
      'src/views/polizas/PolizaTemplateRow.tsx',
      'src/views/polizas/PolizaTemplatesSavedList.tsx'
    ];

    for (const file of ownedSrcFiles) {
      const content = readSrc(file);
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });
});
