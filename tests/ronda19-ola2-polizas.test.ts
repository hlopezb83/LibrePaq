import { readComponent } from './componentes-codigo';
import { describe, expect, spyOn, test } from 'bun:test';
import { toast } from 'sonner';
import { exercise } from './fiscal-bancos-transiciones';
import { useDraftPolizaMovements } from '../src/views/polizas/useDraftPolizaMovements';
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

    const src = readComponent('src/views/polizas/PolizaMovementAmountCells.tsx');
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
    readComponent('src/views/polizas/useDraftPolizaMovements.ts');
    const warning = spyOn(toast, 'warning').mockReturnValue('aviso');
    try {
      const [,template,,tax,balanced] = exercise(() => useDraftPolizaMovements([],1,()=>{},()=>{}), [
        s => s.applyQuickTemplate('GASTO_16'),
        s => s.setMovements([{accountId:'',referencia:'01',concepto:'Gasto',cargo:100,abono:0}]),
        s => s.addIva16Line(0),
        s => s.autoBalanceDifference()
      ]);
      expect(template!.movements.map(m=>m.accountId)).toEqual(['','','']);
      expect(tax!.movements[1]).toMatchObject({accountId:'',cargo:16,abono:0});
      expect(balanced!.movements[2]).toMatchObject({accountId:'',cargo:0,abono:116});
      expect(balanced!.isBalanced).toBe(true);
      expect(warning.mock.calls.map(([title])=>title)).toEqual([
        'Plantilla aplicada con cuentas faltantes',
        'Línea de IVA 16% agregada sin cuenta',
        'Partida de cuadre sin cuenta automática'
      ]);
    } finally { warning.mockRestore(); }
  });

  test('3. [UI-A03 & UI-B02 & UI-B03] PolizaEditorModal, PolizaEditorFooter & PolizaCardMovementsTable', () => {
    const modalSrc = readComponent('src/views/polizas/PolizaEditorModal.tsx');
    expect(modalSrc).toContain('pendingQuickTemplate');
    expect(modalSrc).toContain('computeIsDirty()');
    expect(modalSrc).toContain('[role="alertdialog"] button');

    const footerSrc = readComponent('src/views/polizas/PolizaEditorFooter.tsx');
    expect(footerSrc).toContain('Captura al menos dos partidas mayores a $0.00');
    expect(footerSrc).toContain('handleSaveTemplate');
    expect(footerSrc).toContain('try {');

    const tableSrc = readSrc('src/views/polizas/PolizaCardMovementsTable.tsx');
    expect(tableSrc).toContain('businessSegments');
    expect(tableSrc).toContain('segmentsById.get(mov.businessSegmentId)');
    expect(tableSrc).toContain('`${seg.code} — ${seg.name}`');
  });

  test('4. [UI-A11 & UI-M03] PolizasView, FilterBar, CardItem, HeaderActions & ToolsMenuItems', () => {
    const viewSrc = readComponent('src/views/PolizasView.tsx');
    expect(viewSrc).toContain('periodLocksMap');
    expect(viewSrc).toContain("m.periodScope !== 'CURRENT'");
    expect(viewSrc).toContain('periodLocksMap[pol.periodo]');

    const filterSrc = readComponent('src/views/polizas/PolizasFilterBar.tsx');
    expect(filterSrc).toContain("id: 'ORDEN'");

    const cardSrc = readComponent('src/views/polizas/PolizaCardItem.tsx');
    expect(cardSrc).toContain("pol.tipo === 'ORDEN'");
    expect(cardSrc).toContain("'purple'");

    const headerSrc = readComponent('src/views/polizas/PolizasHeaderActions.tsx');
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
    const importSrc = readComponent('src/views/polizas/PolizaImportModal.tsx');
    expect(importSrc).toContain('isCheckingLocks');
    expect(importSrc).toContain('importedKeys');
    expect(importSrc).toContain('importErrors');
    expect(importSrc).toContain('AlertBanner');

    const pedSrc = readComponent('src/views/polizas/PedimentoEditorModal.tsx');
    expect(pedSrc).toContain('deferClose={true}');
    expect(pedSrc).toContain('confirmDiscard');
    expect(pedSrc).toContain('InlineConfirm');

    const tplModalSrc = readComponent('src/views/polizas/PolizaTemplatesModal.tsx');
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
