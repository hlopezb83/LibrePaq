import { useMemo } from 'react';
import type { RfcModulo11Result } from '../../../shared/accounting-engine';
import { validateCfdi40CrossChecks } from '../../../shared/catalogs/sat-cfdi40-validation';
import { parseCfdiPreview } from '../../../shared/cfdi-preview-parser';
import { checkRfc69BStatus } from '../../../shared/sat-69b';
import type { CfdiDocument } from '../../../shared/types';
import { formatSerieFolio } from '../../../lib/services/cfdi-display.helpers';
import { DatosComprobanteContenido } from './DatosComprobanteContenido';

interface CfdiFacturaTabProps {
  cfdi: CfdiDocument;
  tipoLabel: string;
  emisorRfcCheck: RfcModulo11Result | null;
  receptorRfcCheck: RfcModulo11Result | null;
  isLoadingXml?: boolean;
}

export function useDatosComprobante({
  cfdi,
  tipoLabel,
  emisorRfcCheck,
  receptorRfcCheck,
  isLoadingXml = false
}: CfdiFacturaTabProps) {
  const counterpartyRfc = cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc;
  const efosCheck = checkRfc69BStatus(counterpartyRfc);
  const preview = useMemo(() => parseCfdiPreview(cfdi), [cfdi]);
  const folioDisplay = formatSerieFolio(cfdi.serie, cfdi.folio);
  const cfdi40Warnings = useMemo(
    () =>
      preview.comprobante.version === '4.0'
        ? validateCfdi40CrossChecks({
            tipoComprobante: preview.comprobante.tipoDeComprobante || cfdi.tipoComprobante,
            metodoPago: preview.comprobante.metodoPago || cfdi.metodoPago,
            formaPago: preview.comprobante.formaPago || cfdi.formaPago,
            usoCfdi: preview.receptor.usoCfdi || cfdi.usoCfdi,
            receptorRfc: preview.receptor.rfc || cfdi.receptorRfc,
            regimenFiscalReceptor: preview.receptor.regimenFiscalReceptor,
            domicilioFiscalReceptor: preview.receptor.domicilioFiscalReceptor,
            exportacion: preview.comprobante.exportacion || cfdi.exportacion,
            hasInformacionGlobal: Boolean(preview.informacionGlobal ?? cfdi.informacionGlobal)
          })
        : [],
    [cfdi, preview]
  );

  return {
    cfdi, tipoLabel, emisorRfcCheck, receptorRfcCheck, isLoadingXml, counterpartyRfc,
    efosCheck, preview, folioDisplay, cfdi40Warnings
  };
}

export function CfdiFacturaTab(props: CfdiFacturaTabProps) {
  const estado = useDatosComprobante(props);
  return <DatosComprobanteContenido {...estado} />;
}
