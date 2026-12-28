import { useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '../../../lib/api-client';
import { buildAddPosting } from '../../../shared/engine/add-posting';
import { validateRfcModulo11 } from '../../../shared/accounting-engine';
import { parseCfdiPreview } from '../../../shared/cfdi-preview-parser';
import type { Account, CfdiDocument } from '../../../shared/types';
import { buildCfdiSatVerifUrl, getCfdiContabilizarDisabledReason, getCfdiTipoLabel, isCfdiNonContabilizable } from '../../../lib/services/cfdi-display.helpers';
import { hasLibreCargaPdf } from '../../../lib/librecarga/acceso';
import { InspectorCfdiContenido } from './InspectorCfdiContenido';

interface CfdiInvoicePreviewModalProps {
  bankTab?: PreviewTabId;
  pilot?: boolean;
  cfdi: CfdiDocument | null;
  accounts?: readonly Account[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onClose: () => void;
  onContabilizar?: (cfdi: CfdiDocument) => void;
  onDownloadXml?: (cfdi: CfdiDocument) => void | Promise<void>;
}

export type PreviewTabId = 'FACTURA' | 'POLIZA' | 'XML';

export function useInspectorCfdi({
  cfdi, bankTab, pilot = true,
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
  const [activeTab, setActiveTab] = useState<PreviewTabId>(bankTab ?? 'FACTURA');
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
      setActiveTab(bankTab ?? 'FACTURA');
    }
  }, [cfdi, bankTab]);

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

  const { autoPlan, projectionError } = useMemo(() => {
    if (!effectiveCfdi || effectiveCfdi.repSustituto || !accounts || accounts.length === 0) return { autoPlan: null };
    try {
      return { autoPlan: buildAddPosting(effectiveCfdi, accounts, {}, pilot) };
    } catch (error) {
      return { autoPlan: null, projectionError: error instanceof Error ? error.message : undefined };
    }
  }, [effectiveCfdi, accounts, pilot]);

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

  return {
    cfdi, bankTab, isReadOnlyClient, onClose, onContabilizar, onDownloadXml, isWriteBlocked,
    fromLibreCarga, dialogRef, activeTab, setActiveTab, copiedText, isLoadingXml, xmlError,
    setXmlRetryCount, isDownloadingXml, setIsDownloadingXml, effectiveCfdi, copyToClipboard,
    emisorRfcCheck, receptorRfcCheck, autoPlan, projectionError, tipoLabel, satVerifUrl,
    isContabilizarDisabled, contabilizarTitle
  };
}

export function CfdiInvoicePreviewModal(props: CfdiInvoicePreviewModalProps) {
  const estado = useInspectorCfdi(props);
  return <InspectorCfdiContenido {...estado} />;
}
