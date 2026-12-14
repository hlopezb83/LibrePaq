import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { roundArt20Cff } from '../../../shared/engine/sat-dyp-formatter';
import type { Company, FiscalWorkpaperResponse } from '../../../shared/types';
import { ResumenImpuestos } from './ResumenImpuestos';

interface DeliverableDia17DocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  issuanceCity?: string;
  issuanceDate: string;
  fechaVencimientoDia17: string;
  fiscalData: FiscalWorkpaperResponse;
  isrSaldoNoAplicado: number;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

export function prepararImpuestos({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  issuanceCity, issuanceDate, fechaVencimientoDia17, fiscalData, isrSaldoNoAplicado,
  auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableDia17DocProps) {
  const isPersonaFisica = company.rfc.trim().length === 13;
  const isResico = fiscalData.isrProvisional.esResico;
  const isResicoPf = isResico && isPersonaFisica;
  const isResicoPm = isResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;

  const isrSectionTitle = isResicoPf
    ? '1. ISR Mensual (PF RESICO Art. 113-E)'
    : isResicoPm
      ? '1. ISR Provisional (PM RESICO Flujo)'
      : isPfGeneral
        ? '1. ISR Provisional (PF Art. 106 LISR)'
        : '1. ISR Provisional (PM Art. 14 LISR)';

  const dedAcum =
    fiscalData.isrProvisional.deduccionesAcumuladasEjercicio ??
    fiscalData.isrProvisional.deduccionesAutorizadasPeriodo;
  const pCode = `P${String(Math.min(period, 12)).padStart(2, '0')}`;
  const ivaRetAcred = fiscalData.ivaDefinitivo.ivaRetenidoAcreditable ?? 0;
  const retDesglose = fiscalData.retencionesDesglose ?? [];
  const isrAPagarSat = roundArt20Cff(fiscalData.resumenLineaCapturaSat.isrProvisionalAPagar);
  const ivaAPagarSat = roundArt20Cff(fiscalData.resumenLineaCapturaSat.ivaDefinitivoAPagar);
  const totalRetenciones = retDesglose.length > 0
    ? retDesglose.reduce((sum, r) => sum + roundArt20Cff(r.amount), 0)
    : roundArt20Cff(fiscalData.resumenLineaCapturaSat.retencionesIsrPorEnterar) +
      roundArt20Cff(fiscalData.resumenLineaCapturaSat.retencionesIvaPorEnterar);
  const totalDia17Sat = isrAPagarSat + ivaAPagarSat + totalRetenciones;
  const periodLabel = period === 13 ? formatBalanceCutoffLabel(year, period, mesNombre) : `${mesNombre} ${year}`;

  return {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    fechaVencimientoDia17, fiscalData, isrSaldoNoAplicado, auditorName, auditorCedula,
    legalRepName, legalRepTitle, selectedSegmentLabel, isResicoPf, isResicoPm, isPfGeneral,
    isrSectionTitle, dedAcum, pCode, ivaRetAcred, retDesglose, isrAPagarSat, ivaAPagarSat,
    totalRetenciones, totalDia17Sat, periodLabel
  };
}

export function DeliverableDia17Doc(props: DeliverableDia17DocProps) {
  const estado = prepararImpuestos(props);
  return <ResumenImpuestos {...estado} />;
}
