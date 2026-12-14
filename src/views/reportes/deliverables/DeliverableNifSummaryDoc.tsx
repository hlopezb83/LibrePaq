import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import type { Company, CxcCxpAgingResponse } from '../../../shared/types';
import type { ExtendedFinancialStatementsResponse } from '../../../shared/types/extended-statements.types';
import { ResumenMovimientosNif } from './ResumenMovimientosNif';

interface DeliverableNifSummaryDocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  issuanceCity?: string;
  issuanceDate: string;
  extendedStatements: ExtendedFinancialStatementsResponse;
  agingData?: CxcCxpAgingResponse | null;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

export function prepararFlujosNif({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  issuanceCity, issuanceDate, extendedStatements, agingData,
  auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableNifSummaryDocProps) {
  const { cashFlow, equityChanges, cashFlowWindowLabel } = extendedStatements;
  const cutoff = formatBalanceCutoffLabel(year, period, mesNombre);
  const uaiItem = cashFlow.actividadesOperacion.find((i) => i.code === 'UAI') ?? cashFlow.actividadesOperacion[0];
  const uaiAmount = uaiItem?.amount ?? cashFlow.utilidadNeta;
  const provisionIsr = Number((uaiAmount - cashFlow.utilidadNeta).toFixed(2));

  return {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    agingData, auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel,
    cashFlow, equityChanges, cashFlowWindowLabel, cutoff, provisionIsr
  };
}

export function DeliverableNifSummaryDoc(props: DeliverableNifSummaryDocProps) {
  const estado = prepararFlujosNif(props);
  return <ResumenMovimientosNif {...estado} />;
}
