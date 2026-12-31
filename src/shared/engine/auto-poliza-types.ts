import type {
  CfdiRelatedDocMeta,
  PolizaMovementDraft,
  PolizaType,
  ThirdPartyRecord
} from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';

export interface AutoPolizaMovementDraft extends PolizaMovementDraft {
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
}

export type BatchPolizaGroupingMode = 'PER_CFDI' | 'BY_DAY' | 'BY_RFC' | 'BY_NOMINA';

export interface AutoPolizaOverrides {
  /** El principal del REP ya se registró por el movimiento de tesorería. */
  repFiscalOnly?: boolean;
  polizaType?: PolizaType;
  operationAccountCode?: string;
  counterAccountCode?: string;
  expenseOrIncomeAccountId?: string;
  bankOrCounterpartyAccountId?: string;
  thirdParty?:
    | (Pick<ThirdPartyRecord, 'cuentaOperacionCode' | 'cuentaContrapartidaCode'> & {
        rol?: ThirdPartyRecord['rol'];
      })
    | null;
  rules?: readonly AccountingRuleRecord[];
  deductiblePct?: number;
  allowEfos69B?: boolean;
  groupingMode?: BatchPolizaGroupingMode;
  relatedOriginalTipoCambio?: number;
  relatedOriginalTipoCambioByUuid?: Readonly<Record<string, number>>;
  relatedDocsMetaByUuid?: Readonly<Record<string, CfdiRelatedDocMeta>>;
  relatedIsPpd?: boolean;
  relatedPpdIsrRetenido?: number;
  relatedPpdIvaRetenido?: number;
  relatedPpdTotal?: number;
}

export interface AutoPolizaPlan {
  selectedBankId?: string;
  polizaType: PolizaType;
  polizaConcept: string;
  movements: AutoPolizaMovementDraft[];
  totalCargo: number;
  totalAbono: number;
  isBalanced: boolean;
  matchedRule?: AccountingRuleRecord | null;
}
