import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
import { disposalAccount } from '../../shared/engine/fixed-assets-disposal';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { type BajaIvaRatePct, type CustomInpcLike } from '../../shared/engine/fixed-assets.engine';
import type { AccountWithBalance, FixedAssetWithCalculation } from '../../shared/types';
import { BajaActivoFormulario } from './BajaActivoFormulario';

interface ActivosFijosBajaModalProps {
  asset: FixedAssetWithCalculation | null;
  defaultDate: string;
  accounts: readonly AccountWithBalance[];
  customInpcEntries?: readonly CustomInpcLike[];
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    assetId: string;
    fechaBaja: string;
    precioVenta: number;
    generatePoliza: boolean;
    cuentaCobroCode: string;
    ivaRatePct: BajaIvaRatePct;
  }) => void;
}

export function useBajaActivo({
  asset,
  defaultDate,
  accounts,
  customInpcEntries: customInpcEntriesProp,
  isSubmitting,
  onClose,
  onConfirm
}: ActivosFijosBajaModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submitLock = useSubmitLock();
  const [fechaBaja, setFechaBaja] = useState(defaultDate);
  const [precioVenta, setPrecioVenta] = useState('0');
  const [ivaRatePct, setIvaRatePct] = useState<BajaIvaRatePct>(16);
  const [generatePoliza, setGeneratePoliza] = useState(true);
  const strict = bankChoiceRequired(accounts);
  const cobroAccounts = strict ? accounts.filter(a => disposalAccount(a, asset?.companyId ?? '', fechaBaja))
    : accounts.filter((a) => a.isAffectable && (a.code.startsWith('102') || a.code.startsWith('107')));
  const defaultCuentaCobro = strict ? '' : cobroAccounts[0]?.code ?? '';
  const [cuentaCobroCode, setCuentaCobroCode] = useState(defaultCuentaCobro);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const { data: fetchedCustomInpc = [] } = useQuery({
    queryKey: ['custom-inpc', asset?.companyId],
    queryFn: () => apiClient.listCustomInpcEntries(asset!.companyId),
    enabled: Boolean(asset?.companyId) && customInpcEntriesProp === undefined
  });
  const effectiveCustomInpc = customInpcEntriesProp ?? fetchedCustomInpc;

  useEffect(() => {
    if (!isSubmitting) submitLock.release();
  }, [isSubmitting, asset?.id, submitLock]);

  useEffect(() => {
    if (!asset) return;
    setFechaBaja(defaultDate);
    setPrecioVenta('0');
    setIvaRatePct(16);
    setGeneratePoliza(true);
    setCuentaCobroCode(defaultCuentaCobro);
    setConfirmDiscard(false);
  }, [asset?.id, asset?.companyId, defaultDate, strict]);

  return {
    asset, defaultDate, isSubmitting, onClose, onConfirm, dialogRef, submitLock, fechaBaja,
    setFechaBaja, precioVenta, setPrecioVenta, ivaRatePct, setIvaRatePct, generatePoliza,
    setGeneratePoliza, cobroAccounts, defaultCuentaCobro,
    cuentaCobroCode: cobroAccounts.some(a => a.code === cuentaCobroCode) ? cuentaCobroCode : '', setCuentaCobroCode,
    confirmDiscard, setConfirmDiscard, effectiveCustomInpc
  };
}

export function ActivosFijosBajaModal(props: ActivosFijosBajaModalProps) {
  const estado = useBajaActivo(props);
  return <BajaActivoFormulario {...estado} />;
}
