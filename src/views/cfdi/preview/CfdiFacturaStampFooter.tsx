import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { CfdiPreviewData } from '../../../shared/cfdi-preview-parser';
import type { CfdiDocument } from '../../../shared/types';
import { SelloComprobanteContenido } from './SelloComprobanteContenido';

interface CfdiFacturaStampFooterProps {
  cfdi: CfdiDocument;
  preview: CfdiPreviewData;
}

export function useSelloComprobante({ cfdi, preview }: CfdiFacturaStampFooterProps) {
  const unavailable = 'No disponible sin XML original';
  const selloDisplay = preview.timbre.selloCfd || preview.comprobante.sello || unavailable;
  const selloSatDisplay = preview.timbre.selloSat || unavailable;
  const cadenaOriginal =
    preview.hasXmlRaw && preview.timbre.fechaTimbrado
      ? `||${preview.timbre.version}|${preview.timbre.uuid}|${preview.timbre.fechaTimbrado}|${preview.timbre.rfcProvCertif || 'N/D'}|${preview.timbre.selloCfd || preview.comprobante.sello || 'N/D'}|${preview.timbre.noCertificadoSat || 'N/D'}||`
      : unavailable;

  const satVerifUrl = useMemo(() => {
    const params = new URLSearchParams({
      id: preview.timbre.uuid || cfdi.uuid,
      re: preview.emisor.rfc || cfdi.emisorRfc,
      rr: preview.receptor.rfc || cfdi.receptorRfc,
      tt: cfdi.tipoComprobante === 'P' ? '0' : String(preview.comprobante.total)
    });
    const fe = (preview.timbre.selloCfd || preview.comprobante.sello || '').slice(-8);
    if (fe) params.set('fe', fe);
    return `https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?${params.toString()}`;
  }, [cfdi.emisorRfc, cfdi.receptorRfc, cfdi.tipoComprobante, cfdi.uuid, preview]);

  const [qrSvgSrc, setQrSvgSrc] = useState<string>('');
  useEffect(() => {
    let active = true;
    QRCode.toString(satVerifUrl, { type: 'svg', margin: 1, width: 120, errorCorrectionLevel: 'M' })
      .then((svg) => {
        if (active) setQrSvgSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      })
      .catch(() => {
        if (active) setQrSvgSrc('');
      });
    return () => {
      active = false;
    };
  }, [satVerifUrl]);

  const locales = preview.impuestos.locales ?? [];
  const cur = (preview.comprobante.moneda || cfdi.moneda || 'MXN').toUpperCase();
  const rawTc = Number(preview.comprobante.tipoCambio || cfdi.tipoCambio || 0);
  const tc = Number.isFinite(rawTc) ? rawTc : 0;
  const showMxnEquiv = cur !== 'MXN' && cur !== 'XXX' && tc > 0 && cfdi.tipoCambioInvalido !== true;
  const hasRetOrLocales = preview.impuestos.retenciones.length > 0 || locales.length > 0;

  return {
    cfdi, preview, unavailable, selloDisplay, selloSatDisplay, cadenaOriginal, satVerifUrl,
    qrSvgSrc, locales, tc, showMxnEquiv, hasRetOrLocales
  };
}

export function CfdiFacturaStampFooter(props: CfdiFacturaStampFooterProps) {
  const estado = useSelloComprobante(props);
  return <SelloComprobanteContenido {...estado} />;
}
