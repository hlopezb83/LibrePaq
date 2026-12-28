import { Check, Code2, Copy, Download, ExternalLink, FileCode2, FileText, Printer, Scale, Sparkles } from 'lucide-react';
import { Button, IconButton, ModalShell, TabBar, getButtonClasses, type TabBarItem } from '../../../components/ui';
import { LibreCargaPdfButton } from '../../../components/LibreCargaPdfButton';
import { CfdiFacturaTab } from './CfdiFacturaTab';
import { CfdiPolizaTab } from './CfdiPolizaTab';
import { CfdiXmlTab } from './CfdiXmlTab';
import { RepSustituto } from '../RepSustituto';
import type { useInspectorCfdi } from './CfdiInvoicePreviewModal';
import type { PreviewTabId } from './CfdiInvoicePreviewModal';
import { c150, c24, c35 } from '../../../components/ui/cls';

const PREVIEW_TABS: ReadonlyArray<TabBarItem<PreviewTabId>> = [
  { id: 'FACTURA', label: 'Factura SAT', icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'POLIZA', label: 'Póliza Contable', icon: <Scale className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'XML', label: 'Nodos XML', icon: <Code2 className="w-3.5 h-3.5" aria-hidden="true" /> }
];

export function InspectorCfdiContenido(estado: ReturnType<typeof useInspectorCfdi>) {
  const {
    cfdi, isReadOnlyClient, onClose, onContabilizar, onDownloadXml, isWriteBlocked,
    fromLibreCarga, dialogRef, activeTab, setActiveTab, copiedText, isLoadingXml, xmlError,
    setXmlRetryCount, isDownloadingXml, setIsDownloadingXml, effectiveCfdi, copyToClipboard,
    emisorRfcCheck, receptorRfcCheck, autoPlan, tipoLabel, satVerifUrl,
    isContabilizarDisabled, contabilizarTitle
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(cfdi)}
      onClose={onClose}
      usePortal={true}
      maxWidth="4xl"
      titleId="cfdi-preview-title"
      icon={<FileCode2 className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title={fromLibreCarga
        ? cfdi?.libreCargaReversed ? "Documento extranjero sin CFDI · Revertido" : "Documento extranjero sin CFDI"
        : "Inspector y Visor de CFDI 4.0"}
      subtitle={
        effectiveCfdi ? (
          <span className="inline-flex items-center gap-1.5 font-mono">
            <span className="truncate">{fromLibreCarga ? "Referencia" : "UUID"}: {effectiveCfdi.uuid.slice(0, 18)}...</span>
            <IconButton
              size="sm"
              variant="ghost"
              onClick={() => copyToClipboard(effectiveCfdi.uuid, 'UUID')}
              title={fromLibreCarga ? "Copiar referencia completa" : "Copiar UUID completo"}
              ariaLabel={fromLibreCarga ? "Copiar referencia completa" : "Copiar UUID completo"}
              className="text-slate-600 hover:text-blue-700"
              icon={
                copiedText === 'UUID' ? (
                  <Check className={c150} aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )
              }
            />
            <span className="sr-only" aria-live="polite">
              {copiedText === 'UUID' ? 'UUID copiado al portapapeles' : ''}
            </span>
          </span>
        ) : undefined
      }
      closeLabel="Cerrar vista previa"
      dialogClassName="print:[&>header]:hidden print:[&>div]:p-0"
      bodyClassName="scrollable-panel"
      headerExtra={
        effectiveCfdi ? (
          <div className={c35}>
          {fromLibreCarga && !isReadOnlyClient && <LibreCargaPdfButton key={effectiveCfdi.id} company={effectiveCfdi.companyId} source={{document:effectiveCfdi.id}} reference={effectiveCfdi.folio}/>}
          {!fromLibreCarga && <a
            href={satVerifUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Verificar validez fiscal directamente en el portal del SAT"
            aria-label="Verificar CFDI en portal del SAT (abre en nueva pestaña)"
            className={getButtonClasses('secondary', 'sm')}
          >
            <ExternalLink className={c24} aria-hidden="true" />
            <span>SAT</span>
            <span className="sr-only">(abre en nueva pestaña)</span>
          </a>}

          {onDownloadXml && !fromLibreCarga && (
            <IconButton
              variant="export"
              size="sm"
              loading={isDownloadingXml}
              onClick={async () => {
                if (isDownloadingXml) return;
                setIsDownloadingXml(true);
                try {
                  await onDownloadXml(effectiveCfdi);
                } finally {
                  setIsDownloadingXml(false);
                }
              }}
              title="Descargar archivo XML original"
              ariaLabel="Descargar XML original"
              icon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
            />
          )}

          <IconButton
            variant="secondary"
            size="sm"
            onClick={() => {
              if (activeTab !== 'FACTURA') {
                setActiveTab('FACTURA');
                requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
              } else {
                window.print();
              }
            }}
            title="Imprimir representación impresa"
            ariaLabel="Imprimir factura"
            icon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
          />

          {!effectiveCfdi.polizaId && !effectiveCfdi.repSustituto && onContabilizar && (
            <Button
              variant="primary"
              size="sm"
              disabled={isContabilizarDisabled}
              title={contabilizarTitle}
              onClick={() => {
                if (isContabilizarDisabled) return;
                onClose();
                onContabilizar(effectiveCfdi);
              }}
              aria-label="Contabilizar comprobante y generar póliza"
              leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Contabilizar
            </Button>
          )}
        </div>
        ) : undefined
      }
      headerTabs={
        effectiveCfdi ? (
          <TabBar
            tabs={fromLibreCarga ? PREVIEW_TABS.filter(t=>t.id!=='XML').map(t=>t.id==='FACTURA'?{...t,label:'Documento'}:t) : PREVIEW_TABS}
            activeId={activeTab}
            onSelect={setActiveTab}
            className="cfdi-preview-tabs"
            idPrefix="cfdi-prev-tab-"
            ariaLabel="Vistas del comprobante CFDI"
            panelId={`cfdi-prev-panel-${activeTab}`}
          />
        ) : undefined
      }
    >
      {effectiveCfdi && activeTab === 'FACTURA' && (
        <div role="tabpanel" id="cfdi-prev-panel-FACTURA" aria-labelledby="cfdi-prev-tab-FACTURA">
          <RepSustituto row={effectiveCfdi} detail bankReview={!!estado.bankTab} onOpen={onClose} />
          <CfdiFacturaTab
            cfdi={effectiveCfdi}
            tipoLabel={tipoLabel}
            emisorRfcCheck={emisorRfcCheck}
            receptorRfcCheck={receptorRfcCheck}
            isLoadingXml={isLoadingXml}
          />
        </div>
      )}

      {effectiveCfdi && activeTab === 'POLIZA' && (
        <div role="tabpanel" id="cfdi-prev-panel-POLIZA" aria-labelledby="cfdi-prev-tab-POLIZA">
          <CfdiPolizaTab bankReview={!!estado.bankTab}
            cfdi={effectiveCfdi}
            autoPlan={autoPlan}
            projectionError={estado.projectionError}
            isWriteBlocked={isWriteBlocked}
            onContabilizar={isWriteBlocked ? undefined : onContabilizar}
            onClose={onClose}
          />
        </div>
      )}

      {effectiveCfdi && activeTab === 'XML' && (
        <div role="tabpanel" id="cfdi-prev-panel-XML" aria-labelledby="cfdi-prev-tab-XML">
          <CfdiXmlTab
            cfdi={effectiveCfdi}
            copiedText={copiedText}
            copyToClipboard={copyToClipboard}
            isLoadingXml={isLoadingXml}
            xmlError={xmlError}
            onRetryXml={() => setXmlRetryCount((c) => c + 1)}
          />
        </div>
      )}
    </ModalShell>
  );
}
