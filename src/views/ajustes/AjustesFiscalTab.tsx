import { FormField, Input } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { sanitizeFiscalDecimalInput, useSharedIvaRetDraft, useSharedPtuDraft } from './useAjustesFiscalParams';
import { normalizeDecimalDraft } from './decimalFiscal';
import { CedulaFiscal } from './CedulaFiscal';

export interface AjustesFiscalTabProps {
  companyId?: string;
  currentYear: number;
  currentPeriod: number;
  coefUtilidad: string;
  setCoefUtilidad: (v: string) => void;
  tcDof: string;
  setTcDof: (v: string) => void;
  perdidasAnt: string;
  setPerdidasAnt: (v: string) => void;
  pagosAnt: string;
  setPagosAnt: (v: string) => void;
  saldoIvaAnt: string;
  setSaldoIvaAnt: (v: string) => void;
  ptuPagada?: string;
  setPtuPagada?: (v: string) => void;
  ivaRetEnteradoAnt?: string;
  setIvaRetEnteradoAnt?: (v: string) => void;
  regimenFiscal?: string;
  rfc?: string;
  isFiscalDirty: boolean;
  canSaveFiscalParams?: boolean;
  onResetFiscal: () => void;
  saveFiscalParamsMutation: {
    mutate: () => void;
    isPending: boolean;
  };
  fiscalWp?: {
    company?: { rfc: string; regimenFiscal: string };
    parameters?: { ptuPagadaEjercicio?: number; ivaRetenidoEnteradoMesAnterior?: number };
    isrProvisional: {
      regimenClave?: string;
      esResico?: boolean;
      ingresosAcumuladosEjercicio: number;
      utilidadFiscalEstimada: number;
      isrNetoAPagar: number;
    };
    ivaDefinitivo: {
      ivaNetoAPagar: number;
    };
  } | null;
  isLoadingFiscalWp?: boolean;
  isErrorFiscalWp?: boolean;
  isReadOnly?: boolean;
}

export function useCedulaFiscal({
  companyId,
  currentYear,
  currentPeriod,
  coefUtilidad,
  setCoefUtilidad,
  tcDof,
  setTcDof,
  perdidasAnt,
  setPerdidasAnt,
  pagosAnt,
  setPagosAnt,
  saldoIvaAnt,
  setSaldoIvaAnt,
  ptuPagada: ptuPagadaProp,
  setPtuPagada: setPtuPagadaProp,
  ivaRetEnteradoAnt: ivaRetProp,
  setIvaRetEnteradoAnt: setIvaRetProp,
  regimenFiscal,
  rfc,
  isFiscalDirty,
  canSaveFiscalParams,
  onResetFiscal,
  saveFiscalParamsMutation,
  fiscalWp,
  isLoadingFiscalWp = false,
  isErrorFiscalWp = false,
  isReadOnly = false
}: AjustesFiscalTabProps) {
  const canSave = canSaveFiscalParams ?? isFiscalDirty;
  const companyCtx = useOptionalCompany();
  const resolvedCompanyId = companyId ?? companyCtx?.activeCompanyId ?? '';
  const [sharedPtu, setSharedPtu] = useSharedPtuDraft(
    resolvedCompanyId,
    currentYear,
    currentPeriod,
    fiscalWp?.parameters?.ptuPagadaEjercicio ?? 0
  );
  const [sharedIvaRet, setSharedIvaRet] = useSharedIvaRetDraft(
    resolvedCompanyId,
    currentYear,
    currentPeriod,
    fiscalWp?.parameters?.ivaRetenidoEnteradoMesAnterior ?? 0
  );
  const ptuPagada = ptuPagadaProp ?? sharedPtu;
  const setPtuPagada = setPtuPagadaProp ?? setSharedPtu;
  const ivaRetEnteradoAnt = ivaRetProp ?? sharedIvaRet;
  const setIvaRetEnteradoAnt = setIvaRetProp ?? setSharedIvaRet;

  const regimenClave =
    (regimenFiscal ?? fiscalWp?.company?.regimenFiscal ?? '').slice(0, 3) ||
    fiscalWp?.isrProvisional.regimenClave ||
    '';
  const isPersonaFisica = (rfc ?? fiscalWp?.company?.rfc ?? '').trim().length === 13;
  const isResico = regimenClave === '626' || Boolean(fiscalWp?.isrProvisional.esResico);
  const isResicoPf = isResico && isPersonaFisica;
  const showCoefUtilidad = regimenClave ? regimenClave === '601' : !isResico;
  const parsedCoef = parseDecimalDraft(coefUtilidad, 4);
  const isCoefInvalid = showCoefUtilidad && parsedCoef > 1;
  const coefError = isCoefInvalid
    ? 'Captura el coeficiente en decimal entre 0 y 1, ej. 0.1845'
    : undefined;

  const renderMxnField = (id: string, label: string, hint: string, value: string, setValue: (v: string) => void) => (
    <FormField htmlFor={id} label={label} hint={hint}>
      <Input
        id={id} type="text" inputMode="decimal" disabled={isReadOnly} value={value}
        onChange={(e) => setValue(sanitizeFiscalDecimalInput(e.target.value))}
        onBlur={() => setValue(normalizeDecimalDraft(value))}
        leftAddon={<span className="font-mono font-bold">$</span>}
        rightAddon={<span className="font-mono">MXN</span>}
        className="pr-12 font-mono font-bold tabular-nums text-right"
      />
    </FormField>
  );

  return {
    currentYear, currentPeriod, coefUtilidad, setCoefUtilidad, tcDof, setTcDof, perdidasAnt,
    setPerdidasAnt, pagosAnt, setPagosAnt, saldoIvaAnt, setSaldoIvaAnt, isFiscalDirty,
    onResetFiscal, saveFiscalParamsMutation, fiscalWp, isLoadingFiscalWp, isErrorFiscalWp,
    isReadOnly, canSave, ptuPagada, setPtuPagada, ivaRetEnteradoAnt, setIvaRetEnteradoAnt,
    isResicoPf, showCoefUtilidad, isCoefInvalid, coefError, renderMxnField
  };
}

export function AjustesFiscalTab(props: AjustesFiscalTabProps) {
  const estado = useCedulaFiscal(props);
  return <CedulaFiscal {...estado} />;
}
