import { buildTopCounterpartyAging } from '../../../lib/excel-bancarios-cxc-sheets';
import { sumSatPrefixesFromTrialBalance } from '../../../shared/engine/deliverables-financial-statements';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { fromCents, toCents } from '../../../shared/engine/invariants-and-math';
import type { AccountWithBalance, BankReconciliationResponse, Company, CxcCxpAgingResponse } from '../../../shared/types';
import { ResumenBancosCartera } from './ResumenBancosCartera';

export function computeCxcCxpBalanzaTieOut(
  trialBalance: readonly AccountWithBalance[],
  agingData: CxcCxpAgingResponse
) {
  const cxcAuxCents = agingData.cxcItems.reduce((s, i) => s + toCents(i.saldoInsolutoMxn), 0);
  const cxpAuxCents = agingData.cxpItems.reduce((s, i) => s + toCents(i.saldoInsolutoMxn), 0);
  const balanza105Total = sumSatPrefixesFromTrialBalance(trialBalance, ['105'], 'DEUDORA');
  const balanza201Total = sumSatPrefixesFromTrialBalance(trialBalance, ['201'], 'ACREEDORA');
  return {
    cxcAuxTotal: fromCents(cxcAuxCents),
    cxpAuxTotal: fromCents(cxpAuxCents),
    balanza105Total,
    balanza201Total,
    cxcDiff: fromCents(toCents(balanza105Total) - cxcAuxCents),
    cxpDiff: fromCents(toCents(balanza201Total) - cxpAuxCents)
  };
}

interface DeliverableBancosCxcDocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  issuanceCity?: string;
  issuanceDate: string;
  bankReconciliations?: BankReconciliationResponse[];
  agingData?: CxcCxpAgingResponse | null;
  trialBalance?: readonly AccountWithBalance[];
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

export function prepararBancosCartera({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  issuanceCity, issuanceDate, bankReconciliations = [], agingData, trialBalance = [],
  auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableBancosCxcDocProps) {
  if (bankReconciliations.length === 0 && !agingData) return null;
  const cutoff = formatBalanceCutoffLabel(year, period, mesNombre);
  const TOP_COUNTERPARTY_LIMIT = 15;
  const MAX_PENDING_PDF_ROWS = 12;
  const topCxc = agingData ? buildTopCounterpartyAging(agingData.cxcItems, TOP_COUNTERPARTY_LIMIT) : [];
  const topCxp = agingData ? buildTopCounterpartyAging(agingData.cxpItems, TOP_COUNTERPARTY_LIMIT) : [];
  const tieOut = agingData && trialBalance.length > 0 ? computeCxcCxpBalanzaTieOut(trialBalance, agingData) : null;

  return {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    bankReconciliations, agingData, auditorName, auditorCedula, legalRepName, legalRepTitle,
    selectedSegmentLabel, cutoff, TOP_COUNTERPARTY_LIMIT, MAX_PENDING_PDF_ROWS, topCxc,
    topCxp, tieOut
  };
}

export function DeliverableBancosCxcDoc(props: DeliverableBancosCxcDocProps) {
  const estado = prepararBancosCartera(props);
  return estado && <ResumenBancosCartera {...estado} />;
}
