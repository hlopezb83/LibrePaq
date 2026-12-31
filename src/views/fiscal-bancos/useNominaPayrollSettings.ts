import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { MEXICO_ISN_RATES } from '../../shared/engine/payroll-summary.engine';

const defaults = { stateCode: 'CMX', isnRate: 4, imssPatronal: 0, rcv: 0, infonavit: 0 };

export function parsePayrollAmount(val: string | number): number {
  const n = Number.parseFloat(String(val));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function useNominaPayrollSettings(params: {
  companyId: string;
  year: number;
  period: number;
  defaultBase?: number;
  isLocked: boolean;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const { companyId, year, period, defaultBase = 0, isLocked, onNotify } = params;
  const queryClient = useQueryClient();

  const [stateCode, setStateCode] = useState(defaults.stateCode);
  const [isnRateInput, setIsnRateInput] = useState(String(defaults.isnRate));
  const [baseInput, setBaseInput] = useState<string | null>(null);
  const [imssInput, setImssInput] = useState(String(defaults.imssPatronal));
  const [rcvInput, setRcvInput] = useState(String(defaults.rcv));
  const [infonavitInput, setInfonavitInput] = useState(String(defaults.infonavit));

  const contextKey = `${companyId}::${year}::${period}`;
  const hydratedKeyRef = useRef('');
  const queryKey = ['payroll-settings', companyId, year, period];

  const { data: savedSettings } = useQuery({
    queryKey,
    queryFn: () => apiClient.getPayrollPeriodSettings(companyId, year, period),
    enabled: Boolean(companyId)
  });

  const baseline = savedSettings || defaults;
  const amounts = {
    isnRate: parsePayrollAmount(isnRateInput),
    imssPatronal: parsePayrollAmount(imssInput),
    rcv: parsePayrollAmount(rcvInput),
    infonavit: parsePayrollAmount(infonavitInput)
  };
  const isDirty =
    stateCode !== baseline.stateCode ||
    amounts.isnRate !== parsePayrollAmount(baseline.isnRate) ||
    amounts.imssPatronal !== parsePayrollAmount(baseline.imssPatronal) ||
    amounts.rcv !== parsePayrollAmount(baseline.rcv) ||
    amounts.infonavit !== parsePayrollAmount(baseline.infonavit) ||
    (baseInput !== null && parsePayrollAmount(baseInput) !== defaultBase);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    const keyChanged = hydratedKeyRef.current !== contextKey;
    if (!keyChanged && (isDirtyRef.current || baseline === defaults)) return;
    if (keyChanged) setBaseInput(null);
    hydratedKeyRef.current = contextKey;
    setStateCode(baseline.stateCode);
    setIsnRateInput(String(baseline.isnRate));
    setImssInput(String(baseline.imssPatronal));
    setRcvInput(String(baseline.rcv));
    setInfonavitInput(String(baseline.infonavit));
  }, [contextKey, baseline]);

  const handleStateChange = (nextCode: string) => {
    setStateCode(nextCode);
    const matched = MEXICO_ISN_RATES.find((s) => s.code === nextCode);
    if (matched) setIsnRateInput(String(matched.ratePct));
  };

  const parsedIsnRate = Number.parseFloat(isnRateInput);
  const isIsnRateValid =
    isnRateInput.trim() !== '' &&
    Number.isFinite(parsedIsnRate) &&
    parsedIsnRate >= 0 &&
    parsedIsnRate <= 10;

  const saveSettingsSilently = async () => {
    if (isLocked) throw new Error('Periodo bloqueado o modo solo lectura.');
    if (!isIsnRateValid) throw new Error('La tasa ISN debe estar entre 0% y 10%.');
    const saved = await apiClient.savePayrollPeriodSettings({
      companyId, ejercicio: year, periodo: period, stateCode, ...amounts
    });
    queryClient.setQueryData(queryKey, saved);
    return saved;
  };

  const saveSettingsMutation = useMutation({
    mutationFn: saveSettingsSilently,
    onSuccess: () => {
      onNotify('Parámetros de ISN y cuotas SUA guardados para el periodo.');
    },
    onError: (err: Error) => onNotify(`Error al guardar parámetros de nómina: ${err.message}`, 'error')
  });

  return {
    stateCode,
    handleStateChange,
    isnRateInput,
    setIsnRateInput,
    baseInput,
    setBaseInput,
    imssInput,
    setImssInput,
    rcvInput,
    setRcvInput,
    infonavitInput,
    setInfonavitInput,
    isDirty,
    isIsnRateValid,
    saveSettingsSilently,
    saveSettingsMutation
  };
}
