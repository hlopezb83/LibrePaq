import { useEffect, useMemo, useState } from 'react';
import { apiClient } from '../../../lib/api-client';
import { parseCfdiPreview } from '../../../shared/cfdi-preview-parser';
import type { CfdiDocument } from '../../../shared/types';
import { buildReconstructedXmlPayload, filterXmlPreviewNodes, prettyPrintMinifiedXml } from './cfdiXmlHelpers';
import { VistaXmlContenido } from './VistaXmlContenido';

interface CfdiXmlTabProps {
  cfdi: CfdiDocument;
  copiedText: string | null;
  copyToClipboard: (text: string, label: string) => void;
  isLoadingXml?: boolean;
  xmlError?: string | null;
  onRetryXml?: () => void;
}

export function useVistaXml({
  cfdi,
  copiedText,
  copyToClipboard,
  isLoadingXml,
  xmlError,
  onRetryXml
}: CfdiXmlTabProps) {
  const [fallbackXml, setFallbackXml] = useState<{ id: string; xml: string } | null>(null);
  const [loadingSelf, setLoadingSelf] = useState(false);
  const [selfXmlError, setSelfXmlError] = useState<string | null>(null);
  const [selfRetryCount, setSelfRetryCount] = useState(0);
  const [viewMode, setViewMode] = useState<'NODES' | 'RAW'>('NODES');
  const [xmlSearch, setXmlSearch] = useState('');

  useEffect(() => {
    if (cfdi.xmlRaw || isLoadingXml !== undefined) {
      setFallbackXml(null);
      setLoadingSelf(false);
      setSelfXmlError(null);
      return;
    }
    let cancelled = false;
    setLoadingSelf(true);
    setSelfXmlError(null);
    void apiClient.getCfdiXml(cfdi.id).then((xml) => {
      if (!cancelled && xml) setFallbackXml({ id: cfdi.id, xml });
    }).catch((err) => {
      if (!cancelled) {
        setSelfXmlError(err instanceof Error ? err.message : 'Error al cargar el XML original desde la Bóveda Digital.');
      }
    }).finally(() => {
      if (!cancelled) setLoadingSelf(false);
    });
    return () => { cancelled = true; };
  }, [cfdi.id, cfdi.xmlRaw, isLoadingXml, selfRetryCount]);

  const resolvedCfdi =
    !cfdi.xmlRaw && fallbackXml?.id === cfdi.id ? { ...cfdi, xmlRaw: fallbackXml.xml } : cfdi;
  const preview = useMemo(() => parseCfdiPreview(resolvedCfdi), [resolvedCfdi]);
  const isReconstructed = !resolvedCfdi.xmlRaw;
  const loadingNow = Boolean(isLoadingXml ?? loadingSelf);
  const effectiveXmlError = xmlError ?? selfXmlError;
  const handleRetryXml = onRetryXml ?? (() => setSelfRetryCount((c) => c + 1));
  const totalRet = preview.impuestos.totalImpuestosRetenidos;
  const xmlPayload = useMemo(
    () => prettyPrintMinifiedXml(resolvedCfdi.xmlRaw || buildReconstructedXmlPayload(preview)),
    [resolvedCfdi.xmlRaw, preview]
  );

  const filteredRawXml = useMemo(() => {
    const q = xmlSearch.trim().toLowerCase();
    if (!q) return xmlPayload;
    const matched = xmlPayload.split('\n').filter((line) => line.toLowerCase().includes(q));
    return matched.length > 0
      ? matched.join('\n')
      : `<!-- Sin coincidencias para "${xmlSearch.trim()}" -->`;
  }, [xmlPayload, xmlSearch]);

  const {
    showComprobante, showEmisor, showReceptor,
    filteredConceptos, showImpuestos, showTimbre, hasAnyMatchingNode
  } = useMemo(() => filterXmlPreviewNodes(preview, xmlSearch), [preview, xmlSearch]);

  return {
    copiedText, copyToClipboard, viewMode, setViewMode, xmlSearch, setXmlSearch, preview,
    isReconstructed, loadingNow, effectiveXmlError, handleRetryXml, totalRet, xmlPayload,
    filteredRawXml, showComprobante, showEmisor, showReceptor, filteredConceptos,
    showImpuestos, showTimbre, hasAnyMatchingNode
  };
}

export function CfdiXmlTab(props: CfdiXmlTabProps) {
  const estado = useVistaXml(props);
  return <VistaXmlContenido {...estado} />;
}
