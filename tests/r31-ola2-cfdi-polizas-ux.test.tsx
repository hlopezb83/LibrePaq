import { readView } from './vistas-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { readVaultComponent } from './cfdi-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Account, Poliza } from '../src/shared/types';
import { CfdiTerceroCell } from '../src/views/cfdi/CfdiTableCells';
import { CfdiTable } from '../src/views/cfdi/CfdiTable';
import { PolizaCardActions } from '../src/views/polizas/PolizaCardActions';
import { PolizaCardMovementsTable } from '../src/views/polizas/PolizaCardMovementsTable';
import { PolizaEditorFooter } from '../src/views/polizas/PolizaEditorFooter';
import { PolizaEditorHeader } from '../src/views/polizas/PolizaEditorHeader';
import { PolizaMovementAmountCells } from '../src/views/polizas/PolizaMovementAmountCells';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const OWNED_SRC_FILES = [
  'src/views/AddCfdiView.tsx',
  'src/views/cfdi/CfdiContabilizarModal.tsx',
  'src/views/cfdi/CfdiTable.tsx',
  'src/views/cfdi/CfdiTableCells.tsx',
  'src/views/cfdi/useCfdiColumns.tsx',
  'src/views/cfdi/useAddCfdiManager.ts',
  'src/views/cfdi/CfdiSimulatorModal.tsx',
  'src/views/cfdi/useCfdiSimulatorForm.ts',
  'src/views/PolizasView.tsx',
  'src/views/polizas/PolizaCardItem.tsx',
  'src/views/polizas/PolizaCardActions.tsx',
  'src/views/polizas/PolizaCardMovementsTable.tsx',
  'src/views/polizas/PolizaEditorModal.tsx',
  'src/views/polizas/PolizaEditorHeader.tsx',
  'src/views/polizas/PolizaEditorFooter.tsx',
  'src/views/polizas/PolizaMovementsTable.tsx',
  'src/views/polizas/PolizaMovementRow.tsx',
  'src/views/polizas/PolizaMovementAmountCells.tsx',
  'src/views/polizas/usePolizasMutations.ts'
];

const SAMPLE_POLIZA: Poliza = {
  id: 'pol-1',
  companyId: 'comp-1',
  ejercicio: 2026,
  periodo: 1,
  tipo: 'DIARIO',
  folio: 12,
  fecha: '2026-01-15',
  concepto: 'Provisión de servicios',
  totalCargos: 1160,
  totalAbonos: 1160,
  isBalanced: true,
  cfdiUuid: null,
  origin: 'MANUAL',
  createdAt: '2026-01-15T12:00:00Z',
  movements: [
    {
      id: 'm-1',
      polizaId: 'pol-1',
      accountId: 'acc-1',
      accountCode: '601-01-001',
      accountName: 'Gastos Generales',
      referencia: 'FAC-1',
      concepto: 'Servicio',
      cargo: 1000,
      abono: 0,
      cfdiUuid: '11111111-2222-4333-8444-555555555555'
    },
    {
      id: 'm-2',
      polizaId: 'pol-1',
      accountId: 'acc-2',
      accountCode: '205-01-001',
      accountName: 'Proveedores',
      referencia: 'FAC-1',
      concepto: 'Servicio',
      cargo: 0,
      abono: 1160,
      cfdiUuid: null
    }
  ]
};

describe('R31 Ola 2 — CFDI y Pólizas UX', () => {
  it('1. [UX-CR-01] AddCfdiView reenvía allowOverAppliedCredit y CfdiContabilizarModal usa texto contable claro', () => {
    const addView = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');
    const modal = readVaultComponent('CfdiContabilizarModal');

    expect(addView).toContain("...(opts?.allowOverAppliedCredit === true ? { allowOverAppliedCredit: true } : {})");
    expect(modal).toContain('Confirmo aplicar la Nota de Crédito aunque supere el saldo relacionado');
    expect(modal).not.toContain('(allowOverAppliedCredit)');
  });

  it('2. [UX-AL-04/05 + UX-ME-05/07/09] Bóveda CFDI: error sanitizado, empty state por periodo, xl:sticky, Razón Social min-w-0, focus-visible y ZIP guard', () => {
    const addView = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');
    const columns = readVaultComponent('useCfdiColumns');
    const manager = readSrc('src/views/cfdi/useCfdiUploadAndExport.ts');

    expect(addView).toContain("toFriendlyErrorMessage(error, 'Error de conexión con el servidor contable.')");
    expect(addView).toContain('totalPeriodCfdisCount={total}');
    expect(addView).toContain("index ? (periodScope === 'ALL' ? index.year : index.month) : scopedCfdis.length");
    expect(columns).toContain('focus-visible:outline-2 focus-visible:outline-blue-700');
    expect(manager).toContain('if (isExportingZip) return;');
    expect(manager).toContain("toast.error('Error al exportar ZIP'");

    const emptyVaultHtml = renderToStaticMarkup(
      <CfdiTable
        filteredCfdis={[]}
        totalPeriodCfdisCount={0}
        isLoading={false}
        selectedCfdiIds={new Set()}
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
        filteredTotals={{ subtotal: 0, iva: 0, retenciones: 0, total: 0 }}
        tab="PENDING"
        hasActiveFilters={true}
        hasSecondaryFilters={false}
      />
    );
    expect(emptyVaultHtml).toContain('Bóveda sin comprobantes en este periodo');
    expect(emptyVaultHtml).not.toContain('¡Al corriente!');

    const upToDateHtml = renderToStaticMarkup(
      <CfdiTable
        filteredCfdis={[]}
        totalPeriodCfdisCount={3}
        isLoading={false}
        selectedCfdiIds={new Set()}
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
        filteredTotals={{ subtotal: 0, iva: 0, retenciones: 0, total: 0 }}
        tab="PENDING"
        hasActiveFilters={true}
        hasSecondaryFilters={false}
      />
    );
    expect(upToDateHtml).toContain('¡Al corriente!');

    const tableSrc = readVaultComponent('CfdiTable');
    expect(tableSrc).toContain('xl:sticky xl:right-0');

    const cellHtml = renderToStaticMarkup(
      <CfdiTerceroCell
        row={{
          id: 'c1',
          companyId: 'comp-1',
          uuid: '11111111-1111-4111-8111-111111111111',
          serie: 'A',
          folio: '1',
          fecha: '2026-01-10',
          direction: 'RECIBIDO',
          tipoComprobante: 'I',
          emisorRfc: 'AAA010101AAA',
          emisorNombre: 'Proveedor Muy Largo SA de CV',
          receptorRfc: 'BBB010101BBB',
          receptorNombre: 'Mi Empresa',
          subtotal: 100,
          descuento: 0,
          ivaTrasladado: 16,
          isrRetenido: 0,
          ivaRetenido: 0,
          total: 116,
          moneda: 'MXN',
          tipoCambio: 1,
          metodoPago: 'PUE',
          formaPago: '03',
          usoCfdi: 'G03',
          claveProdServ: '84111506',
          conceptoPrincipal: 'Servicios',
          statusSat: 'VIGENTE',
          polizaId: null,
          xmlRaw: '<cfdi:Comprobante />'
        }}
        copiedUuid={null}
        handleCopyUuid={() => {}}
      />
    );
    expect(cellHtml).toContain('min-w-0');
    expect(cellHtml).toContain('max-w-full');
  });

  it('3. [UX-ME-04] Simulador CFDI limpia tipoCambioDraft al cambiar moneda y valida subtotal > 0', () => {
    const simForm = readVaultComponent('useCfdiSimulatorForm');
    const simHelpers = readSrc('src/views/cfdi/cfdiSimulatorHelpers.ts');
    const simAmounts = readSrc('src/views/cfdi/CfdiSimulatorAmountsSection.tsx');
    const simModal = readVaultComponent('CfdiSimulatorModal');

    expect(simForm).toContain('const handleMonedaChange');
    expect(simForm).toContain('setTipoCambioDraft(null)');
    expect(simHelpers).toContain('El subtotal debe ser mayor a $0.00.');
    expect(simAmounts).toContain('onMonedaChange(e.target.value)');
    expect(simModal).toContain('fieldErrors={fieldErrors}');
  });

  it('4. [UX-AL-01 + UX-ME-05 + QW10] Revertir evalúa isCurrentPeriodLocked, UUID copiable y lock en mutaciones', () => {
    const polizasView = readPolizaComponent('src/views/PolizasView.tsx');
    const mutations = readPolizaComponent('src/views/polizas/usePolizasMutations.ts');

    expect(polizasView).toContain('isCurrentPeriodLocked={m.isPeriodLocked}');
    expect(mutations).toContain('reversePolizaLock = useSubmitLock()');
    expect(mutations).toContain('pedimentoLock = useSubmitLock()');

    // Póliza de mes cerrado (isPeriodLocked=true) pero periodo activo abierto (isCurrentPeriodLocked=false)
    const actionsHtml = renderToStaticMarkup(
      <PolizaCardActions
        pol={SAMPLE_POLIZA}
        isWriteBlocked={true}
        isReadOnlyClient={false}
        isPeriodLocked={true}
        isCurrentPeriodLocked={false}
        currentPeriod={11}
        copiedPolizaId={null}
        confirmDeleteId={null}
        onCopyPoliza={() => {}}
        onDuplicate={() => {}}
        onConfirmReverse={() => {}}
        onEdit={() => {}}
        onConfirmDelete={() => {}}
        onCancelDelete={() => {}}
        onRequestDelete={() => {}}
      />
    );
    expect(actionsHtml).toMatch(/aria-label="Generar Póliza Inversa \(Reversión\) de DIARIO #12"(?![^>]*disabled)/);

    const movTableHtml = renderToStaticMarkup(
      <PolizaCardMovementsTable pol={SAMPLE_POLIZA} onOpenLedger={() => {}} />
    );
    expect(movTableHtml).toContain('Copiar UUID CFDI 11111111-2222-4333-8444-555555555555');
    expect(movTableHtml).toContain('focus-visible:outline-2');
  });

  it('5. [UX-AL-06 + UX-AL-07] Editor bloquea guardar con missingAccountCount > 0, respeta isPeriodLocked y apila USD/T.C.', () => {
    const footerHtml = renderToStaticMarkup(
      <PolizaEditorFooter
        isBalanced={true}
        totalCargos={1000}
        totalAbonos={1000}
        difference={0}
        missingAccountCount={1}
        isPendingSave={false}
        isPeriodLocked={false}
        editingPolizaId={null}
        submitButtonRef={{ current: null }}
        autoBalanceDifference={() => {}}
        onCancel={() => {}}
      />
    );
    expect(footerHtml).toContain('disabled=""');
    expect(footerHtml).toContain('1 renglón con importe sin cuenta contable');

    const headerLockedHtml = renderToStaticMarkup(
      <PolizaEditorHeader
        editingPolizaId={null}
        currentYear={2026}
        currentPeriod={11}
        isPeriodLocked={true}
        tipo="DIARIO"
        setTipo={() => {}}
        fecha="2026-11-15"
        setFecha={() => {}}
        concepto="Test"
        setConcepto={() => {}}
        conceptoInputRef={{ current: null }}
        onConceptoEnter={() => {}}
        cfdiUuids={[]}
        pendingCfdis={[]}
        handleSelectCfdiForForm={() => {}}
        handleAddCfdiUuid={() => {}}
        handleRemoveCfdiUuid={() => {}}
        formError={null}
        isDateDifferentPeriod={false}
        applyQuickTemplate={() => {}}
      />
    );
    expect(headerLockedHtml).toContain('disabled=""');

    const usdAccount: Account = {
      id: 'acc-usd',
      companyId: 'comp-1',
      code: '102-02-001',
      name: 'Bancos USD',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      parentCode: '102-02',
      satGroupCode: '102.02',
      currency: 'USD',
      isAffectable: true,
      initialBalance: 0
    };
    const amountCellsHtml = renderToStaticMarkup(
      <table>
        <tbody>
          <tr>
            <PolizaMovementAmountCells
              isPeriodLocked={true}
              idx={0}
              mov={{
                _rowId: 'r1',
                accountId: 'acc-usd',
                referencia: 'REF',
                concepto: 'USD',
                cargo: 2000,
                abono: 0,
                cargoMe: 100,
                tipoCambio: 20
              }}
              movementsCount={2}
              isLastRow={false}
              difference={0}
              affectableAccounts={[usdAccount]}
              accountRefs={{ current: [] }}
              cargoRefs={{ current: [] }}
              abonoRefs={{ current: [] }}
              setMovements={() => {}}
              applyBalanceToRow={() => {}}
              onRowFocus={() => {}}
              onDeleteRow={() => {}}
              autoBalanceDifference={() => {}}
              onLastRowSubmitFocus={() => {}}
            />
          </tr>
        </tbody>
      </table>
    );
    expect(amountCellsHtml).toContain('flex flex-col gap-1');
    expect(amountCellsHtml).not.toContain('grid-cols-2');
    expect(amountCellsHtml).toContain('disabled=""');

    const editorModalSrc = readSrc('src/views/polizas/PolizaEditorModal.tsx');
    expect(editorModalSrc).toContain('missingAccountCount === 0');
    expect(editorModalSrc).toContain('!editingPolizaId && !isPeriodLocked');
  });

  it('6. Reglas estrictas: todos los archivos en src/ <= 350 líneas y 0 any explícitos', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = readSrc(file);
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b|as\s+any\b/);
    }
  });
});
