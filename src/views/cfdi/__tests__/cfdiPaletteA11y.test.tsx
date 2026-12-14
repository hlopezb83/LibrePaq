import { readVaultComponent } from '../../../../tests/cfdi-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CfdiDocument } from '../../../shared/types';
import { CfdiBatchActionBar } from '../CfdiBatchActionBar';
import { CfdiFilterBar } from '../CfdiFilterBar';
import { CfdiTable } from '../CfdiTable';

const SAMPLE_CFDI: CfdiDocument = {
  id: 'cfdi-1',
  companyId: 'comp-1',
  uuid: '11111111-2222-4333-8444-555555555555',
  serie: 'FAC',
  folio: '101',
  fecha: '2026-12-05',
  direction: 'EMITIDO',
  tipoComprobante: 'I',
  metodoPago: 'PUE',
  formaPago: '03',
  emisorRfc: 'CEJ2106158A0',
  emisorNombre: 'Comercializadora Ejemplo S.A. de C.V.',
  receptorRfc: 'GIN940315SAT',
  receptorNombre: 'Grupo Industrial del Norte S.A. de C.V.',
  conceptoPrincipal: 'Servicios profesionales',
  subtotal: 1000,
  descuento: 0,
  ivaTrasladado: 160,
  isrRetenido: 0,
  ivaRetenido: 0,
  total: 1160,
  moneda: 'MXN',
  tipoCambio: 1,
  claveProdServ: '84111500',
  usoCfdi: 'G03',
  xmlRaw: '',
  statusSat: 'VIGENTE',
  polizaId: null,
  createdAt: '2026-12-05T12:00:00Z'
};

describe('Palette CFDI ADD — Micro-UX, WCAG AA & Keyboard Ergonomics', () => {
  test('CfdiFilterBar expone aria-keyshortcuts="/ F3", tira de atajos y botón móvil accesible', () => {
    const html = renderToStaticMarkup(
      <CfdiFilterBar
        periodScope="CURRENT"
        setPeriodScope={() => {}}
        currentPeriod={12}
        currentYear={2026}
        countInCurrentPeriod={1}
        totalCfdisCount={1}
        tab="ALL"
        searchQuery=""
        setSearchQuery={() => {}}
        tipoFilter="ALL"
        setTipoFilter={() => {}}
        metodoFilter="ALL"
        setMetodoFilter={() => {}}
        statusSatFilter="ALL"
        setStatusSatFilter={() => {}}
        formaPagoFilter="ALL"
        setFormaPagoFilter={() => {}}
        filteredCount={1}
        onResetFilters={() => {}}
      />
    );

    expect(html).toContain('aria-keyshortcuts="/ F3"');
    expect(html).toContain('Atajos de teclado disponibles en la Bóveda ADD');
    expect(html).toContain('<kbd');
    expect(html).toContain('Espacio');
    expect(html).toContain('Enter');
    expect(html).toContain('aria-label="Filtros avanzados"');
  });

  test('CfdiTable omite aria-sort="none", marca aria-selected y usa anillo -outline-offset-2 en filas', () => {
    const html = renderToStaticMarkup(
      <CfdiTable
        filteredCfdis={[SAMPLE_CFDI]}
        totalPeriodCfdisCount={1}
        isLoading={false}
        selectedCfdiIds={new Set(['cfdi-1'])}
        toggleSelectAll={() => {}}
        toggleSelectOne={() => {}}
        copiedUuid={null}
        handleCopyUuid={() => {}}
        onPreviewInvoice={() => {}}
        onOpenContabilizarModal={() => {}}
        onOpenXmlViewer={() => {}}
        onVerifySat={() => {}}
        isVerifySatPending={false}
        confirmDeleteCfdiId={null}
        setConfirmDeleteCfdiId={() => {}}
        onConfirmDelete={() => {}}
        isDeletePending={false}
        isPeriodLocked={false}
        filteredTotals={{ subtotal: 1000, iva: 160, retenciones: 0, total: 1160 }}
        sortField="fecha"
        sortDir="desc"
        onToggleSort={() => {}}
      />
    );

    expect(html).toContain('aria-sort="descending"');
    expect(html).not.toContain('aria-sort="none"');
    expect(html).toContain('aria-description="Ordenable"');

    const tableSrc = readVaultComponent('CfdiTable');
    expect(tableSrc).toContain('aria-selected={isSelected}');
    expect(tableSrc).toContain('focus-visible:-outline-offset-2');
    expect(tableSrc).toContain('Espacio para seleccionar, Enter para ver XML');
  });

  test('AddCfdi605View usa scope="col" y contraste WCAG AA >= 4.5:1', () => {
    const src605 = readFileSync(resolve(process.cwd(), 'src/views/cfdi/AddCfdi605View.tsx'), 'utf8');
    expect(src605).toContain('<th scope="col"');
    expect(src605).not.toContain('text-slate-400');
    expect(src605).not.toContain('text-slate-500');
  });

  test('CfdiBatchActionBar muestra insignia <Kbd>Esc</Kbd> y aria-label claro en Deseleccionar', () => {
    const html = renderToStaticMarkup(
      <CfdiBatchActionBar
        selectedCfdiIds={new Set(['cfdi-1'])}
        onClearSelection={() => {}}
        isBatchContabilizarPending={false}
        onBatchContabilizarSelected={() => {}}
        isBatchDeletePending={false}
        onBatchDeleteSelected={() => {}}
        isPeriodLocked={false}
      />
    );

    expect(html).toContain('Deseleccionar 1 comprobante (Escape)');
    expect(html).toContain('>Esc</kbd>');
  });
});
