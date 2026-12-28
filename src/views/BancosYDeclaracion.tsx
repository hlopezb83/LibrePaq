import { ConsultaEstado } from './fiscal-bancos/ConsultaEstado';
import { McpProposalsLink } from './librecarga/McpProposalsLink';
import { BankPreview, FiscalInbox } from './fiscal-bancos/RevisionDocumental';
import { ConsultaDocumental } from './librecarga/RecepcionBancaria';
import { VALID_DIOT_OPERACIONES } from '../shared/engine/diot-txt';
import type { DiotTipoOperacion } from '../shared/types/fiscal-annual.types';
import { ConciliacionBancosTab } from './fiscal-bancos/ConciliacionBancosTab';
import { DiotDeclaracionTab } from './fiscal-bancos/DiotDeclaracionTab';
import type { useVistaFiscal } from './DiotBancosView';

export function BancosYDeclaracion(estado: ReturnType<typeof useVistaFiscal>) {
  const pilot2027 = !!estado.permissions?.bank;
  const blocked = estado.verifyMode && !pilot2027 && !estado.permissions?.legacy;
  const { preview, showBankPreview } = estado;
  const scope={actor:estado.reviewActor,company:estado.activeCompanyId,year:estado.currentYear??estado.reconData?.ejercicio??0,month:estado.currentPeriod??estado.reconData?.periodo??0,account:estado.effectiveBankId};
  const identity=JSON.stringify(scope);
  const {
    openLedger, addBankModalRef, csvInputRef, setActiveTab, setClassifySupplierRequest,
    setSelectedBankId, copiedBatch, setCopiedBatch, bFecha, setBFecha, bRef, setBRef, bDesc,
    setBDesc, bTipo, setBTipo, bMonto, setBMonto, bankAccounts, effectiveBankId, reconData,
    isLoadingRecon, isErrorRecon, errorRecon, refetchRecon, diotData, isLoadingDiot,
    isErrorDiot, refetchDiot, isPeriodLocked, isPartnerPortal, isReadOnlyClient,
    autoMatchMutation, createPolizaFromBankMutation, unmatchBankLineMutation,
    addBankLineMutation, activeBankLineId, isCsvUploading, handleCsvFile, handleCsvUpload,
    handleDownloadDiotTxt, handleExportDiotCsv, reconFormula, handleAddBankLineSubmit,
    safeActiveTab
  } = estado;
  if (estado.localBank && !isPartnerPortal && safeActiveTab === 'CONCILIACION') {
    return <div role="region" aria-label="Consulta bancaria" className="min-w-0 max-w-full">
      <ConsultaEstado key={JSON.stringify([estado.localBank, scope.company, scope.actor])}
        activeMonth={scope.month} activeYear={scope.year} raw={estado.localBank} company={scope.company} actor={scope.actor}
        support={estado.supportBank && estado.verifyMode} returnToReceipt={estado.returnToReceipt}
        allowed={pilot2027 && !isReadOnlyClient} accessError={estado.accessError || (!!estado.permissions && !pilot2027) || isReadOnlyClient || !estado.verifyMode} />
    </div>;
  }
  return (
    <>
      {/* PESTAÑA 1: CONCILIACIÓN BANCARIA */}
      {!isPartnerPortal && safeActiveTab === 'CONCILIACION' && (
        <div role="tabpanel" id="fb-panel-CONCILIACION" aria-labelledby="fb-tab-CONCILIACION" className="min-w-0 max-w-full">
          <McpProposalsLink label="Propuestas de IA" />
          {estado.accessError && <p role="alert">No se pudo verificar el acceso a la revisión.</p>}
          {pilot2027 && !isReadOnlyClient && scope.actor && scope.year > 0 && scope.month > 0 &&
            <ConsultaDocumental scope={{ company: scope.company, actor: scope.actor, year: scope.year, month: scope.month }} />}
          {pilot2027 && estado.permissions?.bank && scope.year>0 && scope.month>=1 && scope.month<=12 && !isReadOnlyClient && !isPeriodLocked && <>
            {estado.permissions.review && <FiscalInbox key={'f'+identity} scope={scope} refresh={()=>void refetchRecon()}/>}
            {preview===identity&&effectiveBankId&&<BankPreview key={identity} scope={scope} refresh={()=>void refetchRecon()}/>}
          </>}
          <ConciliacionBancosTab key={identity} actor={scope.actor}
            statementScope={pilot2027 && scope.year>0 && scope.month>=1 && scope.month<=12 && !isReadOnlyClient &&
              effectiveBankId ? scope : undefined}
            effectiveBankId={effectiveBankId}
            setSelectedBankId={setSelectedBankId}
            bankAccounts={bankAccounts}
            onOpenLedger={openLedger}
            csvInputRef={csvInputRef}
            onCsvUpload={handleCsvUpload}
            onCsvFile={(file) => handleCsvFile(file)}
            isCsvUploading={isCsvUploading}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient || blocked}
            addBankModalRef={addBankModalRef}
            requiresReview={pilot2027}
            onAutoMatch={() => blocked ? undefined : pilot2027 ? showBankPreview(preview===identity?"":identity) : autoMatchMutation.mutate()}
            isAutoMatchPending={autoMatchMutation.isPending}
            isLoadingRecon={isLoadingRecon}
            isErrorRecon={isErrorRecon}
            errorRecon={errorRecon}
            onRetryRecon={() => void refetchRecon()}
            reconData={reconData}
            reconFormula={reconFormula}
            onCreatePolizaFromBank={(id) => createPolizaFromBankMutation.mutate(id)}
            isCreatePolizaPending={createPolizaFromBankMutation.isPending}
            onUnmatchBankLine={(id) => unmatchBankLineMutation.mutate(id)}
            isUnmatchPending={unmatchBankLineMutation.isPending}
            activeBankLineId={activeBankLineId}
            bFecha={bFecha}
            setBFecha={setBFecha}
            bRef={bRef}
            setBRef={setBRef}
            bDesc={bDesc}
            setBDesc={setBDesc}
            bTipo={bTipo}
            setBTipo={setBTipo}
            bMonto={bMonto}
            setBMonto={setBMonto}
            onAddBankLineSubmit={handleAddBankLineSubmit}
            isAddBankLinePending={addBankLineMutation.isPending}
          />
        </div>
      )}

      {/* PESTAÑA 2: DECLARACIÓN DIOT */}
      {!isPartnerPortal && safeActiveTab === 'DIOT' && (
        <div role="tabpanel" id="fb-panel-DIOT" aria-labelledby="fb-tab-DIOT">
          <DiotDeclaracionTab
            isLoadingDiot={isLoadingDiot}
            diotData={diotData}
            isErrorDiot={isErrorDiot}
            onRetryDiot={() => void refetchDiot()}
            onExportDiotCsv={handleExportDiotCsv}
            onDownloadDiotTxt={handleDownloadDiotTxt}
            copiedBatch={copiedBatch}
            setCopiedBatch={setCopiedBatch}
            onClassifySupplier={(row) => {
              setClassifySupplierRequest({
                rfc: row.rfc,
                nombre: row.nombre,
                tipoTercero: row.tipoTercero === '05' || row.tipoTercero === '15' ? row.tipoTercero : '04',
                tipoOperacion: VALID_DIOT_OPERACIONES.has(row.tipoOperacion as DiotTipoOperacion)
                  ? (row.tipoOperacion as DiotTipoOperacion)
                  : '85'
              });
              setActiveTab('PADRON_RFC');
            }}
          />
        </div>
      )}
    </>
  );
}
