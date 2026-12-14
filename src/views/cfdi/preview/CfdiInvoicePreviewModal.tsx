import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Printer,
  Scale,
  Sparkles
} from 'lucide-react';
import {
  Button,
  IconButton,
  ModalShell,
  TabBar,
  getButtonClasses,
  type TabBarItem
} from '../../../components/ui';
import { apiClient } from '../../../lib/api-client';
import { buildAutoPolizaPlan, validateRfcModulo11 } from '../../../shared/accounting-engine';
import { parseCfdiPreview } from '../../../shared/cfdi-preview-parser';
import type { Account, CfdiDocument } from '../../../shared/types';
import {
  buildCfdiSatVerifUrl,
  getCfdiContabilizarDisabledReason,
  getCfdiTipoLabel,
  isCfdiNonContabilizable
} from '../../../lib/services/cfdi-display.helpers';
import { LibreCargaPdfButton } from '../../../components/LibreCargaPdfButton';
import { hasLibreCargaPdf } from '../../../lib/librecarga/acceso';
import { CfdiFacturaTab } from './CfdiFacturaTab';
import { CfdiPolizaTab } from './CfdiPolizaTab';
import { CfdiXmlTab } from './CfdiXmlTab';

interface CfdiInvoicePreviewModalProps {
  cfdi: CfdiDocument | null;
  accounts?: readonly Account[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onClose: () => void;
  onContabilizar?: (cfdi: CfdiDocument) => void;
  onDownloadXml?: (cfdi: CfdiDocument) => void | Promise<void>;
}

type PreviewTabId = 'FACTURA' | 'POLIZA' | 'XML';

const PREVIEW_TABS: ReadonlyArray<TabBarItem<PreviewTabId>> = [
  { id: 'FACTURA', label: 'Factura SAT', icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'POLIZA', label: 'Póliza Contable', icon: <Scale className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'XML', label: 'Nodos XML', icon: <Code2 className="w-3.5 h-3.5" aria-hidden="true" /> }
];

export function CfdiInvoicePreviewModal({
  cfdi,
  accounts = [],
  isPeriodLocked = false,
  isReadOnlyClient = false,
  onClose,
  onContabilizar,
  onDownloadXml
}: CfdiInvoicePreviewModalProps) {
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const fromLibreCarga = hasLibreCargaPdf(cfdi);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeTab, setActiveTab] = useState<PreviewTabId>('FACTURA');
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [fetchedXml, setFetchedXml] = useState<{ id: string; xml: string } | null>(null);
  const [isLoadingXml, setIsLoadingXml] = useState(false);
  const [xmlError, setXmlError] = useState<string | null>(null);
  const [xmlRetryCount, setXmlRetryCount] = useState(0);
  const [isDownloadingXml, setIsDownloadingXml] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (cfdi) {
      setActiveTab('FACTURA');
    }
  }, [cfdi]);

  useEffect(() => {
    if (!cfdi || cfdi.xmlRaw || fromLibreCarga) {
      setFetchedXml(null);
      setIsLoadingXml(false);
      setXmlError(null);
      return;
    }
    let cancelled = false;
    setIsLoadingXml(true);
    setXmlError(null);
    void apiClient
      .getCfdiXml(cfdi.id)
      .then((xml) => {
        if (!cancelled && xml) setFetchedXml({ id: cfdi.id, xml });
      })
      .catch((err) => {
        if (!cancelled) {
          setXmlError(err instanceof Error ? err.message : 'Error al cargar el XML original desde la Bóveda Digital.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingXml(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cfdi?.id, cfdi?.xmlRaw, xmlRetryCount, fromLibreCarga]);

  const effectiveCfdi = useMemo(
    () =>
      !cfdi
        ? null
        : !cfdi.xmlRaw && fetchedXml?.id === cfdi.id
        ? { ...cfdi, xmlRaw: fetchedXml.xml }
        : cfdi,
    [cfdi, fetchedXml]
  );

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedText(label);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedText(null), 2000);
  };

  const emisorRfcCheck = useMemo(
    () => (effectiveCfdi ? validateRfcModulo11(effectiveCfdi.emisorRfc) : null),
    [effectiveCfdi?.emisorRfc]
  );
  const receptorRfcCheck = useMemo(
    () => (effectiveCfdi ? validateRfcModulo11(effectiveCfdi.receptorRfc) : null),
    [effectiveCfdi?.receptorRfc]
  );
  const preview = useMemo(
    () => (effectiveCfdi ? parseCfdiPreview(effectiveCfdi) : null),
    [effectiveCfdi]
  );

  const autoPlan = useMemo(() => {
    if (!effectiveCfdi || !accounts || accounts.length === 0) return null;
    try {
      return buildAutoPolizaPlan(effectiveCfdi, accounts);
    } catch {
      return null;
    }
  }, [effectiveCfdi, accounts]);

  const tipoLabel = effectiveCfdi ? getCfdiTipoLabel(effectiveCfdi.tipoComprobante) : '';
  const satVerifUrl = buildCfdiSatVerifUrl({
    uuid: effectiveCfdi?.uuid ?? '',
    emisorRfc: effectiveCfdi?.emisorRfc ?? '',
    receptorRfc: effectiveCfdi?.receptorRfc ?? '',
    tipoComprobante: effectiveCfdi?.tipoComprobante ?? 'I',
    total: effectiveCfdi?.total ?? 0,
    sello: preview?.timbre.selloCfd
  });
  const isNonContabilizable = Boolean(effectiveCfdi && isCfdiNonContabilizable(effectiveCfdi));
  const isContabilizarDisabled = isWriteBlocked || isNonContabilizable;
  const contabilizarTitle = effectiveCfdi
    ? (getCfdiContabilizarDisabledReason(effectiveCfdi, { isReadOnlyClient, isPeriodLocked }) ??
      'Contabilizar comprobante y generar póliza')
    : undefined;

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
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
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
          <div className="flex flex-wrap items-center gap-1.5">
          {fromLibreCarga && !isReadOnlyClient && <LibreCargaPdfButton key={effectiveCfdi.id} company={effectiveCfdi.companyId} source={{document:effectiveCfdi.id}} reference={effectiveCfdi.folio}/>}
          {!fromLibreCarga && <a
            href={satVerifUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Verificar validez fiscal directamente en el portal del SAT"
            aria-label="Verificar CFDI en portal del SAT (abre en nueva pestaña)"
            className={getButtonClasses('secondary', 'sm')}
          >
            <ExternalLink className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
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

          {!effectiveCfdi.polizaId && onContabilizar && (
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
            idPrefix="cfdi-prev-tab-"
            ariaLabel="Vistas del comprobante CFDI"
            panelId={`cfdi-prev-panel-${activeTab}`}
          />
        ) : undefined
      }
    >
      {effectiveCfdi && activeTab === 'FACTURA' && (
        <div role="tabpanel" id="cfdi-prev-panel-FACTURA" aria-labelledby="cfdi-prev-tab-FACTURA">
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
          <CfdiPolizaTab
            cfdi={effectiveCfdi}
            autoPlan={autoPlan}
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
