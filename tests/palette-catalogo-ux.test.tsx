import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AccountWithBalance } from '../src/shared/types';
import { CatalogoFilterBar } from '../src/views/catalogo/CatalogoFilterBar';
import { CatalogoHeaderBar } from '../src/views/catalogo/CatalogoHeaderBar';
import { CatalogoKeyboardShortcutsBar } from '../src/views/catalogo/CatalogoKeyboardShortcutsBar';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const SAMPLE_ACCOUNT: AccountWithBalance = {
  id: 'acc-102-01',
  companyId: 'comp-1',
  code: '102-01-001',
  name: 'BBVA Bancomer Cuenta Operativa Empresarial',
  type: 'ACTIVO',
  nature: 'DEUDORA',
  level: 3,
  parentCode: '102-01',
  satGroupCode: '102.01',
  currency: 'MXN',
  isAffectable: true,
  initialBalance: 1000,
  initialBalanceComputed: 1000,
  periodCharges: 500,
  periodCredits: 200,
  finalBalance: 1300
};

describe('Palette — Micro-UX, Accesibilidad y Teclado en Catálogo de Cuentas (/cuentas)', () => {
  it('CatalogoKeyboardShortcutsBar expone live region y acciones rápidas de 1 clic para la cuenta seleccionada', () => {
    const html = renderToStaticMarkup(
      <CatalogoKeyboardShortcutsBar
        selectedAccount={SAMPLE_ACCOUNT}
        isWriteBlocked={false}
        onOpenLedger={() => {}}
        onOpenEditModal={() => {}}
        onOpenCreateSubaccount={() => {}}
        onClearSelection={() => {}}
      />
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Abrir Libro Mayor de 102-01-001');
    expect(html).toContain('Editar cuenta seleccionada 102-01-001');
    expect(html).toContain('Crear subcuenta bajo 102-01-001');
    expect(html).toContain('Quitar selección de cuenta (Esc)');
  });

  it('CatalogoKeyboardShortcutsBar oculta acciones de edición cuando isWriteBlocked es true', () => {
    const html = renderToStaticMarkup(
      <CatalogoKeyboardShortcutsBar
        selectedAccount={SAMPLE_ACCOUNT}
        isWriteBlocked={true}
        onOpenLedger={() => {}}
        onOpenEditModal={() => {}}
        onOpenCreateSubaccount={() => {}}
        onClearSelection={() => {}}
      />
    );
    expect(html).toContain('Abrir Libro Mayor de 102-01-001');
    expect(html).not.toContain('Editar cuenta seleccionada');
    expect(html).not.toContain('Crear subcuenta bajo');
  });

  it('CatalogoFilterBar alinea controles desde xl y expone aria-keyshortcuts="F3 /"', () => {
    const html = renderToStaticMarkup(
      <CatalogoFilterBar
        globalFilter=""
        setGlobalFilter={() => {}}
        expandAllNodes={() => {}}
        collapseToMayor={() => {}}
        levelFilter="ALL"
        setLevelFilter={() => {}}
        filteredCount={10}
        totalCount={10}
        selectedType="ALL"
        setSelectedType={() => {}}
        typeFilters={[{ id: 'ALL', label: 'Todas las Cuentas' }]}
        quickFilter="ALL"
        setQuickFilter={() => {}}
        quickFilterCounts={{
          ALL: 10,
          AFFECTABLE: 7,
          ACTIVE_BALANCE: 4,
          WITH_MOVEMENTS: 3,
          RED_BALANCES: 0
        }}
        filteredSummaryTotals={{ countAffectable: 7, cargos: 1000, abonos: 1000 }}
      />
    );
    expect(html).toContain('aria-keyshortcuts="F3 /"');
    expect(html).toContain('xl:flex-row');
  });

  it('CatalogoHeaderBar y useCatalogoColumns cumplen accesibilidad y targets >= 24px', () => {
    const headerHtml = renderToStaticMarkup(
      <CatalogoHeaderBar
        csvImportRef={{ current: null }}
        filteredCount={10}
        onImportCsv={() => {}}
        onExportCsv={() => {}}
        onOpenReclassify={() => {}}
        onOpenCreateModal={() => {}}
      />
    );
    expect(headerHtml).toContain('aria-label="Seleccionar archivo CSV, TXT CONTPAQi o XML Anexo 24"');
    expect(headerHtml).toContain('aria-keyshortcuts="Alt+N"');
    expect(headerHtml).toContain('Reclasificar movimientos');

    const columnsSrc = readSrc('src/views/catalogo/useCatalogoColumns.tsx');
    expect(columnsSrc).toContain('min-h-[24px] inline-flex items-center');
  });
});
