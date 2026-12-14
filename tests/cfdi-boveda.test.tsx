import { expect, test } from 'bun:test';
import { render, screenState } from './fiscal-bancos-render';
import { company } from './fiscal-bancos-escenarios';
import { noop,doc,selectedCfdiIds,common,modal,accounts,previewMovements,table } from './cfdi-escenarios';
import { CfdiAlertsBanners } from '../src/views/cfdi/CfdiAlertsBanners';
import { CfdiBatchActionBar } from '../src/views/cfdi/CfdiBatchActionBar';
import { CfdiBatchPreviewModal } from '../src/views/cfdi/CfdiBatchPreviewModal';
import { CfdiContabilizarModal } from '../src/views/cfdi/CfdiContabilizarModal';
import { CfdiDropzoneBar } from '../src/views/cfdi/CfdiDropzoneBar';
import { CfdiFilterBar } from '../src/views/cfdi/CfdiFilterBar';
import { CfdiSimulatorModal } from '../src/views/cfdi/CfdiSimulatorModal';
import { CfdiTable } from '../src/views/cfdi/CfdiTable';
import { useAddCfdiMutations } from '../src/views/cfdi/useAddCfdiMutations';
import { useCfdiContabilizarRules } from '../src/views/cfdi/useCfdiContabilizarRules';
import { useCfdiSimulatorForm } from '../src/views/cfdi/useCfdiSimulatorForm';

const expected:Record<string,string>={
  alertas:'factura cancelada aún tiene póliza contable registrada',lote:'comprobante CFDI seleccionado',
  previo:'Resumen de Contabilización en Lote', contabilizar:'Contabilizador Automático CFDI',
  archivos:'Bóveda Digital de Comprobantes',filtros:'Tipo SAT',extranjero:'Registro de Comprobante Extranjero',
  tabla:'Comprobantes fiscales digitales en Bóveda ADD',vacia:'Bóveda sin comprobantes en este periodo',
};

for(const locked of [false,true]){
  test('La bóveda carga comprobantes y controles con periodo bloqueado '+locked,()=>{
    const lock={isReadOnlyClient:locked,isPeriodLocked:locked};
    const views={
      alertas:<CfdiAlertsBanners {...common} {...lock} invalidExchangeRateCount={2} cancelledWithPolizaCount={1}
        onReverseCancelledPoliza={noop} onLocateInvalidExchangeRate={noop} onLocateCancelled={noop} onDismissSatBatchAlert={noop}
        onDismissBatchPartialAlert={noop} satBatchAlert={{cancelledWithPolizaCount:1,checkedCount:5,alerts:[{cfdiId:doc.id,uuid:doc.uuid}]}}
        batchPartialAlert={{title:'Incompleto',summary:'Pendiente',items:[{id:doc.id,uuid:doc.uuid,error:'Periodo cerrado'}]}}/>,
      lote:<CfdiBatchActionBar {...lock} selectedCfdiIds={selectedCfdiIds} onClearSelection={noop}
        isBatchContabilizarPending={false} onBatchContabilizarSelected={noop} isBatchDeletePending={false}
        onVerifySatBatchSelected={noop} onBatchDeleteSelected={noop} onChangeBatchGroupingMode={noop} onExportZipSelected={noop}/>,
      previo:<CfdiBatchPreviewModal {...lock} {...modal} companyId={company.id} selectedCfdis={[doc]}
        groupingMode="BY_DAY" businessSegmentId="" businessSegments={[]}/>,
      contabilizar:<CfdiContabilizarModal {...lock} {...modal} {...accounts} selectedCfdi={doc}
        previewMovements={previewMovements} allCfdis={[doc]}/>,
      archivos:<CfdiDropzoneBar {...common} {...lock} isDragging={false} setIsDragging={noop} handleDrop={noop} fileInputRef={{current:null}}
        handleFileUpload={noop} pendingCfdisCount={2} isBatchContabilizarPending={false} onBatchContabilizarPending={noop}
        showSoapFielPanel={false} setShowSoapFielPanel={noop} onExportCsv={noop} onExportZip={noop} onOpenSimulator={noop}
        onOpenSatMetadata={noop} onSoapDownloadSuccess={noop} tab="ALL" setTab={noop} totalCfdisCount={3} emitidosCount={1} recibidosCount={2}/>,
      filtros:<CfdiFilterBar {...common} periodScope="CURRENT" setPeriodScope={noop} countInCurrentPeriod={3}
        totalCfdisCount={6} tab="ALL" searchQuery="Servicios" setSearchQuery={noop} tipoFilter="I" setTipoFilter={noop}
        filteredCount={1} onResetFilters={noop} setMetodoFilter={noop} setStatusSatFilter={noop} setFormaPagoFilter={noop}/>,
      extranjero:<CfdiSimulatorModal {...modal} {...common} onSubmit={noop} isPending={locked}/>,
      tabla:<CfdiTable {...lock} {...table}/>,
      vacia:<CfdiTable {...lock} {...table} filteredCfdis={[]} hasActiveFilters={locked} onResetFilters={noop}
        onOpenSatDownload={noop} onUploadXmlClick={noop}/>,
    };
    for(const [title,view] of Object.entries(views)){
      const html=render(view,locked);
      const text=html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
      expect(text).toContain(expected[title]!);
      if(title==='lote')expect(text.includes('Concentrada por día')).toBe(!locked);
      if(title==='contabilizar')expect(text).toContain('A-100');
    }
  });
}

test('Al abrir la bóveda no se envían operaciones ni se aplican reglas automáticamente',()=>{
  const state=screenState(()=>useAddCfdiMutations({...common,isPeriodLocked:false,setConfirmDeleteCfdiId:noop,setSelectedCfdiIds:noop}));
  expect(state.autoPolizaMutation.isPending).toBe(false);
  expect(state.uploadXmlMutation.isPending).toBe(false);
  const rules=screenState(()=>useCfdiContabilizarRules({...accounts,selectedCfdi:doc,fallbackPreviewMovements:previewMovements}));
  expect(rules.isSavingRule).toBe(false);
  const foreign=screenState(()=>useCfdiSimulatorForm({...common,isOpen:true,onSubmit:noop}));
  expect(foreign.isDirty).toBe(false);
});
