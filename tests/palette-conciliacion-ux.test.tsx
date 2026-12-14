import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider } from '../src/context/ToastContext';
import type { BankReconciliationResponse, ReconciliationFormulaData } from '../src/shared/types';
import { BankBookMovementsTable } from '../src/views/fiscal-bancos/BankBookMovementsTable';
import { BankStatementTable } from '../src/views/fiscal-bancos/BankStatementTable';
import { ConciliacionArithmeticCard } from '../src/views/fiscal-bancos/ConciliacionArithmeticCard';
import { ConciliacionToolbar } from '../src/views/fiscal-bancos/ConciliacionToolbar';
import { matchesConciliacionQuery } from '../src/views/fiscal-bancos/useConciliacionFilters';

const ROOT = process.cwd();

const SAMPLE_RECON: BankReconciliationResponse = {
  account: {
    id: 'acc-bank-1',
    companyId: 'comp-1',
    code: '102-01-001',
    name: 'BBVA Cuenta Principal MXN',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    parentCode: '102-01',
    satGroupCode: '102.01',
    currency: 'MXN',
    isAffectable: true,
    initialBalance: 100000,
    initialBalanceComputed: 100000,
    periodCharges: 50000,
    periodCredits: 14500,
    finalBalance: 135500
  },
  ejercicio: 2026,
  periodo: 12,
  summary: {
    saldoInicialLibros: 100000,
    saldoFinalLibros: 135500,
    totalDepositosBanco: 0,
    totalRetirosBanco: 14500,
    movimientosConciliados: 0,
    movimientosPendientesBanco: 1,
    movimientosPendientesLibros: 1
  },
  statementLines: [
    {
      id: 'line-1',
      companyId: 'comp-1',
      accountId: 'acc-bank-1',
      ejercicio: 2026,
      periodo: 12,
      fecha: '2026-12-10',
      referencia: 'SPEI-8821',
      descripcion: 'Pago Proveedor Acero del Norte SA',
      cargoBanco: 14500,
      abonoBanco: 0,
      matchedMovementId: null,
      matchedPolizaFolio: null
    }
  ],
  bookMovements: [
    {
      movementId: 'mov-1',
      polizaId: 'pol-1',
      polizaFolio: 'EGR-14',
      fecha: '2026-12-10',
      referencia: 'SPEI-8821',
      concepto: 'Pago factura F-301 Acero del Norte',
      cargoContable: 0,
      abonoContable: 14500,
      isMatched: false
    }
  ]
};

const SAMPLE_FORMULA: ReconciliationFormulaData = {
  cargosBancoNoRegistrados: 14500,
  depositosBancoNoRegistrados: 0,
  cargosContablesEnTransito: 0,
  abonosContablesEnTransito: 14500,
  saldoConciliadoEstimado: 121000
};

describe('Palette — Conciliación Bancaria Micro-UX, WCAG AA y Teclado', () => {
  test('1. matchesConciliacionQuery filtra por referencia, folio de póliza, concepto y monto numérico', () => {
    expect(matchesConciliacionQuery('spei-8821', ['SPEI-8821', 'Pago Proveedor', 14500])).toBe(true);
    expect(matchesConciliacionQuery('egr-14', ['EGR-14', 'Acero'])).toBe(true);
    expect(matchesConciliacionQuery('14500', ['SPEI-8821', 14500])).toBe(true);
    expect(matchesConciliacionQuery('$14,500.00', ['SPEI-8821', 14500])).toBe(true);
    expect(matchesConciliacionQuery('no-existe', ['SPEI-8821', 'Pago Proveedor', 14500])).toBe(false);
  });

  test('2. ConciliacionToolbar incluye buscador "/" y menú compacto "Más acciones" en móvil/tablet', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <ConciliacionToolbar
          effectiveBankId="acc-bank-1"
          setSelectedBankId={() => {}}
          bankAccounts={[SAMPLE_RECON.account]}
          onOpenLedger={() => {}}
          showOnlyPending={false}
          onTogglePending={() => {}}
          searchQuery=""
          onSearchChange={() => {}}
          csvInputRef={{ current: null }}
          onCsvUpload={() => {}}
          onOpenPdfImport={() => {}}
          onOpenAddLine={() => {}}
          onExportExcel={() => {}}
          onPrintPdf={() => {}}
          canExport={true}
          onProposeN1={() => {}}
          isSearchingN1={false}
          isApplyingN1={false}
          onAutoMatch={() => {}}
          isAutoMatchPending={false}
          isWriteLocked={false}
          isReadOnly={false}
        />
      </ToastProvider>
    );
    expect(html).toContain('id="conciliacion-search"');
    expect(html).toContain('aria-keyshortcuts="/"');
    expect(html).toContain('Más acciones');
    expect(html).toContain('Acciones adicionales de conciliación bancaria');
  });

  test('3. BankStatementTable y BankBookMovementsTable filtran por searchQuery, muestran Limpiar búsqueda y cues SR', () => {
    const emptyStmtHtml = renderToStaticMarkup(
      <BankStatementTable
        reconData={SAMPLE_RECON}
        isPeriodLocked={false}
        isCreatePolizaPending={false}
        onCreatePolizaFromBank={() => {}}
        isUnmatchPending={false}
        onUnmatchBankLine={() => {}}
        searchQuery="999999"
        onClearSearch={() => {}}
      />
    );
    expect(emptyStmtHtml).toContain('Sin movimientos bancarios que coincidan');
    expect(emptyStmtHtml).toContain('Limpiar búsqueda');

    const bookHtml = renderToStaticMarkup(
      <BankBookMovementsTable
        reconData={SAMPLE_RECON}
        highlightAmount={14500}
        selectedBankDirection="WITHDRAWAL"
        selectedBookMovementIds={new Set(['mov-1'])}
        onToggleBookMovement={() => {}}
      />
    );
    expect(bookHtml).toContain('(Partida seleccionada para cruce)');
    expect(bookHtml).toContain('$14,500.00');
  });

  test('4. ConciliacionArithmeticCard vincula aria-describedby="bank-balance-help" y role="status" descriptivo', () => {
    const html = renderToStaticMarkup(
      <ConciliacionArithmeticCard
        reconData={SAMPLE_RECON}
        reconFormula={SAMPLE_FORMULA}
        bankStatementFinalBalance={0}
        bankBalanceDraft=""
        hasCapturedBankBalance={false}
        onBankBalanceDraftChange={() => {}}
      />
    );
    expect(html).toContain('aria-describedby="bank-balance-help"');
    expect(html).toContain('id="bank-balance-help"');
    expect(html).toContain('Pendientes de conciliar: 1 en banco y 1 en libros');
  });

  test('5. Todos los archivos modificados o creados respetan <= 350 líneas y cero ": any"', () => {
    const files = [
      'src/views/fiscal-bancos/bankXlsxParser.ts',
      'src/views/fiscal-bancos/useConciliacionFilters.ts',
      'src/views/fiscal-bancos/ConciliacionToolbar.tsx',
      'src/views/fiscal-bancos/ConciliacionBancosTab.tsx',
      'src/views/fiscal-bancos/ConciliacionArithmeticCard.tsx',
      'src/views/fiscal-bancos/BankStatementTable.tsx',
      'src/views/fiscal-bancos/BankBookMovementsTable.tsx',
      'src/views/fiscal-bancos/BankStatementRows.tsx',
      'src/views/fiscal-bancos/BankStatementEmptyRow.tsx',
      'src/views/fiscal-bancos/BankBookRows.tsx'
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src.split('\n').length).toBeLessThanOrEqual(350);
      expect(src).not.toMatch(/:\s*any\b/);
    }
  });
});
