import { readComponent } from './componentes-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { SHORTCUT_DATABASE } from '../src/components/keyboard-shortcuts/shortcutDatabase';
import type { Account } from '../src/shared/types';
import { PolizaShortcutsPopover } from '../src/views/polizas/PolizaEditorTitleBar';
import { appendBlankDraftMovement } from '../src/views/polizas/polizaDirtyCheck';
import { PolizasAdvancedFilterRow } from '../src/views/polizas/PolizasAdvancedFilterRow';
import { PolizasFilterBar } from '../src/views/polizas/PolizasFilterBar';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Palette — Micro-UX y Ergonomía en Pólizas Contables', () => {
  it('appendBlankDraftMovement hereda referencia y concepto del renglón previo', () => {
    const accounts: Account[] = [
      {
        id: 'acc-1',
        companyId: 'c1',
        code: '102-01-001',
        name: 'Bancos',
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        parentCode: '102-01',
        satGroupCode: '102.01',
        currency: 'MXN',
        isAffectable: true,
        initialBalance: 0
      }
    ];
    const next = appendBlankDraftMovement(
      [
        {
          _rowId: 'r1',
          accountId: 'acc-1',
          referencia: 'FAC-99',
          concepto: 'Pago proveedor',
          cargo: 100,
          abono: 0
        }
      ],
      accounts,
      'Concepto general'
    );
    expect(next).toHaveLength(2);
    expect(next[1]?.referencia).toBe('FAC-99');
    expect(next[1]?.concepto).toBe('Pago proveedor');
    expect(next[1]?.cargo).toBe(0);
    expect(next[1]?.abono).toBe(0);
  });

  it('el filtro por rango ofrece los trece periodos en ambos extremos y respeta la selección', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <PolizasAdvancedFilterRow periodScope="RANGE" setPeriodScope={noop} minAmount="" maxAmount=""
        periodFrom={3} periodTo={13} setPeriodFrom={noop} setPeriodTo={noop} />
    );
    const options = Array.from(html.matchAll(/<option value="(\d+)"( selected="")?>([^<]+)<\/option>/g));
    expect(options).toHaveLength(26);
    expect(options.filter(o => o[2]).map(o => o[3])).toEqual(['P03 Mar', 'P13 Aju']);
    expect(options.slice(0, 13).map(o => o[1])).toEqual(options.slice(13).map(o => o[1]));
  });

  it('PolizasFilterBar incluye hintKey="/" y aria-keyshortcuts="/" en el buscador', () => {
    const html = renderToStaticMarkup(
      <PolizasFilterBar
        currentYear={2026}
        currentPeriod={11}
        polizas={[]}
        filteredPolizas={[]}
        filterTipo="ALL"
        setFilterTipo={() => {}}
        originFilter="ALL"
        setOriginFilter={() => {}}
        searchQuery=""
        setSearchQuery={() => {}}
        compactMode={false}
        setCompactMode={() => {}}
        filteredTotals={{ cargos: 0, abonos: 0 }}
        isPeriodLocked={false}
        onNewPoliza={() => {}}
        onExportCsv={() => {}}
        onCloseYear={() => {}}
        isCloseYearPending={false}
      />
    );
    expect(html).toContain('id="polizas-search"');
    expect(html).toContain('aria-keyshortcuts="/"');
    expect(html).toContain('>/<');
  });

  it('PolizaShortcutsPopover, PolizaMovementAmountCells, PolizaEditorModal y shortcutDatabase cumplen contratos UX', () => {
    const titleBarHtml = renderToStaticMarkup(<PolizaShortcutsPopover editingPolizaId={null} />);
    expect(titleBarHtml).toContain('Ver atajos rápidos de teclado CONTPAQi');

    const titleBarSrc = readSrc('src/views/polizas/PolizaEditorTitleBar.tsx');
    expect(titleBarSrc).toContain('right-0 top-full');
    expect(titleBarSrc).not.toContain('left-0 sm:left-auto');
    expect(titleBarSrc).toContain('<Kbd>Insert</Kbd>');

    const amountCellsSrc = readSrc('src/views/polizas/PolizaMovementAmountCells.tsx');
    expect(amountCellsSrc).toContain('onLastRowSubmitFocus()');

    const editorModalSrc = readSrc('src/views/polizas/PolizaEditorModal.tsx');
    expect(editorModalSrc).toContain("e.key === 'Insert'");

    const cardItemSrc = readComponent('src/views/polizas/PolizaCardItem.tsx');
    expect(cardItemSrc).toContain('2xl:flex-row');

    const searchShortcut = SHORTCUT_DATABASE.find((s) => s.id === 'p-search');
    expect(searchShortcut?.keys).toEqual(['/']);
    const tplShortcut = SHORTCUT_DATABASE.find((s) => s.id === 'p-asientos-tipo');
    expect(tplShortcut?.description).toContain('Gasto 16%');
    expect(tplShortcut?.description).toContain('Venta PPD 16%');
  });
});
