import { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { apiClient } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import type { SatXmlType } from '../../shared/sat-anexo24';
import { buildSatAnexo24CombinedMonthlyZip, buildSatAnexo24Zip, validateAnexo24XmlXsd } from '../../shared/sat-anexo24-zip';
import { type Anexo24UiOptions } from './Anexo24OptionsBar';
import { PanelAnexo24 } from './PanelAnexo24';
import { useEntregaOperativa } from '../../hooks/useEntregaOperativa';

interface Anexo24TabProps {
  companyId?: string;
  companyRfc: string;
  ejercicio: number;
  periodo: number;
  satXmlType: SatXmlType;
  setSatXmlType: (type: SatXmlType) => void;
  anexo24Options: Anexo24UiOptions;
  setAnexo24Options: (next: Anexo24UiOptions) => void;
  satXmlData: { xml: string; filename: string; type: string; warnings?: string[] } | undefined;
  isLoadingXml: boolean;
  isErrorXml?: boolean;
  xmlError?: unknown;
  onRetryXml?: () => void;
  onDownloadXml: () => void;
  onDownloadCombinedZip?: () => void;
}

export function useAnexo24({
  companyId,
  companyRfc,
  ejercicio,
  periodo,
  satXmlType,
  setSatXmlType,
  anexo24Options,
  setAnexo24Options,
  satXmlData,
  isLoadingXml,
  isErrorXml,
  xmlError,
  onRetryXml,
  onDownloadXml,
  onDownloadCombinedZip
}: Anexo24TabProps) {
  const toast = useToast();
  const { copiedKey, copy } = useCopyToClipboard<'xml'>(1800);
  const copiedXml = copiedKey === 'xml';
  const [downloadingCombined, setDownloadingCombined] = useState(false);

  // El servidor ya aplica balanzaLevel/omitZeroAccounts al generar BN/BC; no se re-filtra el XML en cliente.
  const { deliver } = useEntregaOperativa(companyId, ejercicio, periodo, satXmlData,
    [satXmlType,isLoadingXml,isErrorXml].join('/'));
  const effectiveXml = isLoadingXml || isErrorXml ? '' : satXmlData?.xml ?? '';

  const xsdValidation = satXmlData
    ? validateAnexo24XmlXsd(satXmlType, effectiveXml, anexo24Options)
    : { isValid: false, errors: [], warnings: [] };
  const combinedWarnings = Array.from(
    new Set([...(satXmlData?.warnings ?? []), ...xsdValidation.warnings])
  );

  const isDownloadBlocked = !effectiveXml || !xsdValidation.isValid;
  const blockedDownloadTitle = !satXmlData
    ? 'Esperando generación del archivo XML Anexo 24...'
    : xsdValidation.errors[0] || 'Corrige los errores de pre-validación XSD antes de descargar.';

  const handleCopy = () => {
    if (!effectiveXml) return;
    return deliver(() => { void copy(effectiveXml, 'xml'); });
  };

  const handleDownloadFilteredXml = () => {
    if (isDownloadBlocked) return;
    return deliver(onDownloadXml);
  };

  const handleDownloadZip = () => {
    if (!satXmlData || isDownloadBlocked || !satXmlData.filename) return;
    return deliver(() => {
      try {
        const zipRes = buildSatAnexo24Zip({
          company: { rfc: companyRfc },
          year: ejercicio,
          period: periodo,
          type: satXmlType,
          xmlResult: { ...satXmlData, xml: effectiveXml },
          tipoEnvio: anexo24Options.tipoEnvio
        });
        const zipBuffer = zipRes.zipBytes.buffer.slice(
          zipRes.zipBytes.byteOffset,
          zipRes.zipBytes.byteOffset + zipRes.zipBytes.byteLength
        ) as ArrayBuffer;
        downloadBlobFile(zipRes.zipFilename, zipBuffer, 'application/zip');
        toast.success(`Paquete ZIP SAT descargado: ${zipRes.zipFilename}`);
      } catch {
        toast.error('No se pudo empaquetar el archivo .ZIP para el SAT');
      }
    });
  };

  const handleDownloadCombinedZip = async () => {
    if (onDownloadCombinedZip) return deliver(onDownloadCombinedZip);
    if (!companyId) return;
    setDownloadingCombined(true);
    try {
      const [ctRes, bnRes] = await Promise.all([
        apiClient.getSatXml(companyId, 'catalogo', ejercicio, periodo, anexo24Options),
        apiClient.getSatXml(companyId, 'balanza', ejercicio, periodo, anexo24Options)
      ]);
      const ctVal = validateAnexo24XmlXsd('catalogo', ctRes.xml, anexo24Options);
      const bnVal = validateAnexo24XmlXsd('balanza', bnRes.xml, anexo24Options);
      if (!ctVal.isValid || !bnVal.isValid) {
        toast.error(ctVal.errors[0] || bnVal.errors[0] || 'Error XSD en CT o BN.');
        return;
      }
      const combined = buildSatAnexo24CombinedMonthlyZip({
        company: { rfc: companyRfc },
        year: ejercicio,
        period: periodo,
        ctXml: ctRes.xml,
        bnXml: bnRes.xml,
        tipoEnvio: anexo24Options.tipoEnvio
      });
      const buf = combined.zipBytes.buffer.slice(
        combined.zipBytes.byteOffset,
        combined.zipBytes.byteOffset + combined.zipBytes.byteLength
      ) as ArrayBuffer;
      await deliver(() => {
        downloadBlobFile(combined.zipFilename, buf, 'application/zip');
        toast.success(`Paquete SAT mensual descargado: ${combined.zipFilename}`);
      });
    } catch {
      toast.error('No se pudieron descargar los paquetes mensuales CT y BN.');
    } finally {
      setDownloadingCombined(false);
    }
  };

  return {
    companyId, satXmlType, setSatXmlType, anexo24Options, setAnexo24Options, satXmlData,
    isLoadingXml, isErrorXml, xmlError, onRetryXml, onDownloadCombinedZip, copiedXml,
    downloadingCombined, effectiveXml, xsdValidation, combinedWarnings, isDownloadBlocked,
    blockedDownloadTitle, handleCopy, handleDownloadFilteredXml, handleDownloadZip,
    handleDownloadCombinedZip
  };
}

export function Anexo24Tab(props: Anexo24TabProps) {
  const estado = useAnexo24(props);
  return <PanelAnexo24 {...estado} />;
}
