import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  AccountWithBalance,
  BankReconciliationResponse,
  FixedAssetWithCalculation
} from '../src/shared/types';
import { ActivosFijosForm } from '../src/views/fiscal-bancos/ActivosFijosForm';
import { ActivosFijosTable } from '../src/views/fiscal-bancos/ActivosFijosTable';
import { BankBookMovementsTable } from '../src/views/fiscal-bancos/BankBookMovementsTable';
import { BankStatementTable } from '../src/views/fiscal-bancos/BankStatementTable';
import { PadronProveedoresForm } from '../src/views/fiscal-bancos/PadronProveedoresForm';
import { PapelDia17ParamsForm } from '../src/views/fiscal-bancos/PapelDia17ParamsForm';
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

const SAMPLE_RECON: BankReconciliationResponse = {
  account: SAMPLE_ACCOUNT,
  ejercicio: 2026,
  periodo: 10,
  summary: {
    saldoInicialLibros: 1000,
    saldoFinalLibros: 1000,
    totalDepositosBanco: 0,
    totalRetirosBanco: 250,
    movimientosConciliados: 0,
    movimientosPendientesBanco: 1,
    movimientosPendientesLibros: 1
  },
  statementLines: [
    {
      id: 'line-1',
      companyId: 'comp-1',
      accountId: 'acc-102-01',
      ejercicio: 2026,
      periodo: 10,
      fecha: '2026-10-05',
      referencia: 'REF-001',
      descripcion: 'Transferencia SPEI muy larga de prueba para verificar truncado en tabla bancaria',
      cargoBanco: 250,
      abonoBanco: 0,
      matchedMovementId: null,
      matchedPolizaFolio: null
    }
  ],
  bookMovements: [
    {
      movementId: 'mov-1',
      polizaId: 'pol-1',
      polizaFolio: 'E-001',
      fecha: '2026-10-05',
      referencia: 'REF-001',
      concepto: 'Pago a proveedor con concepto muy largo para verificar truncado en libros contables',
      cargoContable: 0,
      abonoContable: 250,
      isMatched: false
    }
  ]
};

const SAMPLE_ASSET: FixedAssetWithCalculation = {
  id: 'af-1',
  companyId: 'comp-1',
  codigo: 'AF-001',
  nombre: 'Equipo de cómputo portátil con nombre extenso para validar truncado y tooltip',
  categoria: 'COMPUTO_30',
  fechaAdquisicion: '2026-01-15',
  montoOriginalInversion: 30000,
  tasaAnualPct: 30,
  mesesDepreciadosPrevios: 2,
  estatus: 'ACTIVO',
  inpcAdquisicion: 138.0,
  inpcMedioPeriodo: 140.0,
  cuentaActivoCode: '156-01-001',
  cuentaDepAcumCode: '171-01-001',
  cuentaGastoDepCode: '601-01-006',
  depreciacionMensualContable: 750,
  factorActualizacionInpc: 1.0145,
  depreciacionMensualFiscalActualizada: 760.88,
  depreciacionAcumuladaTotal: 1500,
  valorNetoEnLibros: 28500,
  cfdiUuid: null,
  createdAt: '2026-01-15T00:00:00Z'
};

describe('Ronda 31 Ola 3 — Catálogo de Cuentas y Fiscal-Bancos UX', () => {
  it('[UX-AL-02] useBancosTabState elimina fallback ficticio 102-01-001 y ConciliacionBancosTab muestra EmptyState hacia /cuentas', () => {
    const hookSrc = readSrc('src/views/fiscal-bancos/useBancosTabState.ts');
    expect(hookSrc).not.toContain('_102-01-001');
    expect(hookSrc).toContain("selectedBankId || bankAccounts[0]?.id || ''");

    const tabSrc = readSrc('src/views/fiscal-bancos/ConciliacionBancosTab.tsx');
    expect(tabSrc).toContain('bankAccounts.length === 0 && !isLoadingRecon');
    expect(tabSrc).toContain("navigate({ to: '/cuentas' })");
  });

  it('[UX-AL-05] Importar69BModal y BankPdfImportModal sanitizan errores con toFriendlyErrorMessage e Importar69BModal bloquea cierre en isProcessing', () => {
    const modal69bSrc = readSrc('src/views/fiscal-bancos/Importar69BModal.tsx');
    expect(modal69bSrc).toContain('toFriendlyErrorMessage');
    expect(modal69bSrc).toContain('isBusy = isSyncing || isProcessing');
    expect(modal69bSrc).toContain('busy={isBusy}');
    expect(modal69bSrc).toContain('if (!isBusy) onClose()');

    const pdfSrc = readSrc('src/views/fiscal-bancos/BankPdfImportModal.tsx');
    expect(pdfSrc).toContain('toFriendlyErrorMessage');
  });

  it('[UX-ME-03] InlineConfirm en tablas espera onSettled antes de limpiar estado de confirmación', () => {
    const bankTableSrc = readSrc('src/views/fiscal-bancos/BankStatementTable.tsx');
    expect(bankTableSrc).toContain('onDeleteBankLine(line.id, { onSettled: () => setConfirmDeleteId(null) })');
    expect(bankTableSrc).toContain('onUnmatchBankLine(line.id, { onSettled: () => setConfirmUnmatchId(null) })');

    const assetsTableSrc = readSrc('src/views/fiscal-bancos/ActivosFijosTable.tsx');
    expect(assetsTableSrc).toContain('onDeleteAsset(asset.id, { onSettled: () => setConfirmDeleteId(null) })');

    const padronTableSrc = readSrc('src/views/fiscal-bancos/PadronProveedoresTable.tsx');
    expect(padronTableSrc).toContain('onDeleteThirdParty(tp.id, { onSettled: () => setPendingDeleteId(null) })');
  });

  it('[UX-BA-01] Tablas de bancos y activos fijos aplican max-w-[280px] truncate y title a textos largos', () => {
    const bankHtml = renderToStaticMarkup(
      <BankStatementTable
        reconData={SAMPLE_RECON}
        isPeriodLocked={false}
        isCreatePolizaPending={false}
        onCreatePolizaFromBank={() => {}}
        isUnmatchPending={false}
        onUnmatchBankLine={() => {}}
      />
    );
    expect(bankHtml).toContain('max-w-[280px] truncate');
    expect(bankHtml).toContain(`title="${SAMPLE_RECON.statementLines[0]!.descripcion}"`);

    const bookHtml = renderToStaticMarkup(<BankBookMovementsTable reconData={SAMPLE_RECON} />);
    expect(bookHtml).toContain('max-w-[280px] truncate');
    expect(bookHtml).toContain(`title="${SAMPLE_RECON.bookMovements[0]!.concepto}"`);

    const assetHtml = renderToStaticMarkup(
      <ActivosFijosTable assets={[SAMPLE_ASSET]} onDeleteAsset={() => {}} isDeleting={false} />
    );
    expect(assetHtml).toContain('max-w-[280px]');
    expect(assetHtml).toContain('truncate');
    expect(assetHtml).toContain(`title="${SAMPLE_ASSET.nombre}"`);
  });

  it('[UX-AL-08 + UX-AL-10] ActivosFijosBajaModal e InpcCatalogModal protegen cambios sin guardar y validan campos', () => {
    const bajaSrc = readSrc('src/views/fiscal-bancos/ActivosFijosBajaModal.tsx');
    expect(bajaSrc).toContain('InlineConfirm');
    expect(bajaSrc).toContain('cobroAccounts.length === 0');
    expect(bajaSrc).toContain('Bancos / Deudores (por defecto)');

    const inpcSrc = readSrc('src/views/fiscal-bancos/InpcCatalogModal.tsx');
    expect(inpcSrc).toContain('InlineConfirm');
    expect(inpcSrc).toContain('parsedInpcValue <= 0');
    expect(inpcSrc).toContain('El INPC debe ser mayor a 0.');
    expect(inpcSrc).toContain('sticky left-0 z-20');
  });

  it('[UX-ME-07] ActivosFijosForm deshabilita submit con MOI <= 0 o código/nombre vacíos; PadronProveedoresForm deshabilita con rfcError', () => {
    const disabledAssetHtml = renderToStaticMarkup(
      <ActivosFijosForm
        isEditing={false}
        isWriteLocked={false}
        lockTitle=""
        isPending={false}
        assetCode=""
        setAssetCode={() => {}}
        assetName=""
        setAssetName={() => {}}
        assetDate="2026-01-15"
        handleDateChange={() => {}}
        assetCat="COMPUTO_30"
        setAssetCat={() => {}}
        vehicleCapType="AUTO_COMBUSTION"
        setVehicleCapType={() => {}}
        assetRate="30"
        setAssetRate={() => {}}
        assetMoi="0"
        setAssetMoi={() => {}}
        mesesDepreciadosPrevios="0"
        setMesesDepreciadosPrevios={() => {}}
        assetStatus="ACTIVO"
        setAssetStatus={() => {}}
        assetInpcAdq="138"
        setAssetInpcAdq={() => {}}
        assetInpcUso="140"
        setAssetInpcUso={() => {}}
        onSubmit={() => {}}
        onCancelEdit={() => {}}
      />
    );
    expect(disabledAssetHtml).toContain('disabled=""');

    const invalidRfcHtml = renderToStaticMarkup(
      <PadronProveedoresForm
        isReadOnly={false}
        isEditing={false}
        isPending={false}
        affectableAccounts={[SAMPLE_ACCOUNT]}
        tpRfc="ABC"
        onRfcChange={() => {}}
        tpRfcRes={{ isValidFormat: false, isValidCheckDigit: false }}
        tpNombre="Proveedor Prueba"
        setTpNombre={() => {}}
        tpRol="PROVEEDOR"
        setTpRol={() => {}}
        tpTipoTercero="04"
        setTpTipoTercero={() => {}}
        tpIdFiscal=""
        setTpIdFiscal={() => {}}
        tpPais=""
        setTpPais={() => {}}
        tpJurisdiccionFiscal=""
        setTpJurisdiccionFiscal={() => {}}
        tpContrapartidaAcc="201-01-001"
        setTpContrapartidaAcc={() => {}}
        tpExpenseAcc="601-01-002"
        setTpExpenseAcc={() => {}}
        tpIvaRate={16}
        setTpIvaRate={() => {}}
        tpRegionFronteriza="NORTE"
        setTpRegionFronteriza={() => {}}
        tpDeductiblePct={100}
        setTpDeductiblePct={() => {}}
        tpOperacion="03"
        setTpOperacion={() => {}}
        tpEfos="LIMPIO"
        setTpEfos={() => {}}
        onSubmit={() => {}}
        onReset={() => {}}
      />
    );
    expect(invalidRfcHtml).toContain('Formato de RFC inválido');
    expect(invalidRfcHtml).toContain('type="submit" disabled=""');
  });

  it('[UX-ME-07 + UX-BA-03] Tabs de Activos y Padrón no marcan isDirty solo por abrir edición; PapelDia17ParamsForm usa xl:grid-cols-4 en PF General', () => {
    const activosTabSrc = readSrc('src/views/fiscal-bancos/ActivosFijosTab.tsx');
    expect(activosTabSrc).toContain('const editingAsset = fa.editingAssetId');
    expect(activosTabSrc).toContain('fa.assetName !== editingAsset.nombre');

    const padronTabSrc = readSrc('src/views/fiscal-bancos/PadronProveedoresTab.tsx');
    expect(padronTabSrc).toContain('extractThirdPartyDraft');
    expect(padronTabSrc).toContain('tpNombre !== editingDraft.nombre');

    const dia17Html = renderToStaticMarkup(
      <PapelDia17ParamsForm
        isResico={false}
        isResicoPf={false}
        isPfGeneral={true}
        isWriteLocked={false}
        lockTitle=""
        draftParams={{
          coefUtilidad: '0',
          perdidasAmortizar: '0',
          pagosPrevios: '0',
          ptuPagadaEjercicio: '0',
          ivaSaldoFavor: '0',
          ivaRetEnteradoAnt: '0',
          tcCierreUsd: '20.50'
        }}
        updateDraftField={() => {}}
        normalizeDraftField={() => {}}
        hasUnsavedParams={false}
        isSaving={false}
        onSave={() => {}}
        onReset={() => {}}
      />
    );
    expect(dia17Html).toContain('xl:grid-cols-4');
    expect(dia17Html).not.toContain('xl:grid-cols-7');
  });

  it('[UX-ME-09 + UX-BA-02] Catálogo aclara cómo abrir Libro Mayor y agrega focus-visible en filas navegables', () => {
    const headerHtml = renderToStaticMarkup(
      <CatalogoHeaderBar
        csvImportRef={{ current: null }}
        onImportCsv={() => {}}
        onExportCsv={() => {}}
        onOpenCreateModal={() => {}}
      />
    );
    expect(headerHtml).toContain('código, nombre o botón Mayor');
    expect(headerHtml).toContain('seleccionarla');

    const shortcutsHtml = renderToStaticMarkup(
      <CatalogoKeyboardShortcutsBar selectedAccount={SAMPLE_ACCOUNT} onOpenLedger={() => {}} />
    );
    expect(shortcutsHtml).toContain('código, nombre o botón Mayor');
    expect(shortcutsHtml).toContain('la fila solo selecciona');

    const tableSrc = readSrc('src/views/catalogo/CatalogoTable.tsx');
    expect(tableSrc).toContain('focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:-outline-offset-2');
  });
});
