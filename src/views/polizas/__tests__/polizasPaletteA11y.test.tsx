import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { PolizaCardActions } from '../PolizaCardActions';
import { PolizaCardItem } from '../PolizaCardItem';
import { PolizaMovementsTable } from '../PolizaMovementsTable';
import { PolizasAdvancedFilterRow } from '../PolizasAdvancedFilterRow';
import { PolizasFilterBar } from '../PolizasFilterBar';
import { SAMPLE_ACCOUNTS, SAMPLE_POLIZA } from './ejemplosPaleta';

describe('Palette Pólizas — Micro-UX, WCAG AA & Keyboard Ergonomics', () => {
  test('PolizaCardActions incluye aria-label y target táctil móvil en botones de revisión', () => {
    const draftHtml = renderToStaticMarkup(
      <PolizaCardActions
        pol={SAMPLE_POLIZA}
        isWriteBlocked={false}
        isReadOnlyClient={false}
        isPeriodLocked={false}
        copiedPolizaId={null}
        confirmDeleteId={null}
        onCopyPoliza={() => {}}
        onDuplicate={() => {}}
        onEdit={() => {}}
        onConfirmDelete={() => {}}
        onCancelDelete={() => {}}
        onRequestDelete={() => {}}
        onTransitionReviewStatus={() => {}}
      />
    );
    expect(draftHtml).toContain('aria-label="Enviar a revisión póliza EGRESO #47"');
    expect(draftHtml).toContain('aria-label="Aprobar póliza EGRESO #47"');
    expect(draftHtml).toContain('min-h-[36px] min-w-[36px]');

    const approvedHtml = renderToStaticMarkup(
      <PolizaCardActions
        pol={{ ...SAMPLE_POLIZA, reviewStatus: 'APROBADA' }}
        isWriteBlocked={false}
        isReadOnlyClient={false}
        isPeriodLocked={false}
        copiedPolizaId={null}
        confirmDeleteId={null}
        onCopyPoliza={() => {}}
        onDuplicate={() => {}}
        onEdit={() => {}}
        onConfirmDelete={() => {}}
        onCancelDelete={() => {}}
        onRequestDelete={() => {}}
        onTransitionReviewStatus={() => {}}
      />
    );
    expect(approvedHtml).toContain('aria-label="Devolver a borrador póliza EGRESO #47"');
  });

  test('PolizaCardItem enlaza aria-controls en modo compacto y evita salto de línea en código de cuenta', () => {
    const html = renderToStaticMarkup(
      <PolizaCardItem
        pol={SAMPLE_POLIZA}
        isExpanded={true}
        compactMode={true}
        isExactMatch={false}
        isPeriodLocked={false}
        copiedPolizaId={null}
        confirmDeleteId={null}
        onToggleExpand={() => {}}
        onCopyPoliza={() => {}}
        onDuplicate={() => {}}
        onEdit={() => {}}
        onConfirmDelete={() => {}}
        onCancelDelete={() => {}}
        onRequestDelete={() => {}}
        onOpenLedger={() => {}}
      />
    );
    expect(html).toContain('aria-controls="poliza-movements-pol-1"');
    expect(html).toContain('aria-label="Ocultar 2 partidas de póliza EGRESO #47"');
    expect(html).toContain('id="poliza-movements-pol-1"');
    expect(html).toContain('whitespace-nowrap');
  });

  test('PolizasAdvancedFilterRow vincula aria-describedby al error y muestra botón de limpieza de rango', () => {
    const html = renderToStaticMarkup(
      <PolizasAdvancedFilterRow
        currentPeriod={12}
        periodScope="CURRENT"
        setPeriodScope={() => {}}
        periodFrom={1}
        periodTo={12}
        minAmount="5000"
        setMinAmount={() => {}}
        maxAmount="1000"
        setMaxAmount={() => {}}
      />
    );
    expect(html).toContain('aria-describedby="polizas-amount-range-error"');
    expect(html).toContain('id="polizas-amount-range-error"');
    expect(html).toContain('aria-label="Limpiar rango de montos"');
  });

  test('PolizasFilterBar y PolizaMovementsTable exponen atajos Alt+C, F4 e Insert con regiones vivas', () => {
    const filterHtml = renderToStaticMarkup(
      <PolizasFilterBar
        currentYear={2026}
        currentPeriod={12}
        polizas={[SAMPLE_POLIZA]}
        filteredPolizas={[SAMPLE_POLIZA]}
        filterTipo="ALL"
        setFilterTipo={() => {}}
        originFilter="ALL"
        setOriginFilter={() => {}}
        searchQuery=""
        setSearchQuery={() => {}}
        compactMode={false}
        setCompactMode={() => {}}
        filteredTotals={{ cargos: 35200, abonos: 35200 }}
        isPeriodLocked={false}
        onNewPoliza={() => {}}
        onExportCsv={() => {}}
        onCloseYear={() => {}}
        isCloseYearPending={false}
      />
    );
    expect(filterHtml).toContain('aria-keyshortcuts="Alt+C"');
    expect(filterHtml).toContain('>Alt+C</kbd>');

    const emptyRefs = { current: [] };
    const tableHtml = renderToStaticMarkup(
      <PolizaMovementsTable
        movements={[
          {
            _rowId: 'r-1',
            accountId: 'acc-1',
            referencia: 'REF-01',
            concepto: 'Test',
            cargo: 100,
            abono: 0
          }
        ]}
        setMovements={() => {}}
        accounts={SAMPLE_ACCOUNTS}
        affectableAccounts={SAMPLE_ACCOUNTS}
        concepto="Test"
        difference={100}
        totalCargos={100}
        totalAbonos={0}
        accountRefs={emptyRefs}
        referenciaRefs={emptyRefs}
        conceptoRefs={emptyRefs}
        cargoRefs={emptyRefs}
        abonoRefs={emptyRefs}
        addIva16Line={() => {}}
        autoBalanceDifference={() => {}}
        applyBalanceToRow={() => {}}
        onLastRowSubmitFocus={() => {}}
      />
    );
    expect(tableHtml).toContain('aria-keyshortcuts="F4"');
    expect(tableHtml).toContain('aria-keyshortcuts="Insert"');
    expect(tableHtml).toContain('>F4</kbd>');
    expect(tableHtml).toContain('>Insert</kbd>');
    expect(tableHtml).toContain('aria-live="polite"');
  });
});
