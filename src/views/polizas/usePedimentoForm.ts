import { useEffect, useMemo, useRef, useState } from 'react';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { getOfficialDofExchangeRate } from '../../shared/sat-inpc-catalog';
import type { Account } from '../../shared/types';
import { isBankAccount } from '../../shared/bank-registry';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
import { cuentasParaPoliza, cuentasSinBanco } from './bancosDePoliza';
import { isPolizaDateInDifferentPeriod } from './filterPolizas';
import { buildPedimentoDraftMovements, pickDefaultAffectableAccount } from './pedimentoMovements';

function parseNonNegNumber(raw: string): number {
  const val = Number.parseFloat(raw);
  return Number.isFinite(val) && val >= 0 ? val : 0;
}

export function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length <= 1) return cleaned;
  return `${parts[0]}.${parts.slice(1).join('')}`;
}

export interface UsePedimentoFormParams {
  isOpen: boolean;
  onClose?: () => void;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  isSaving?: boolean;
  accounts: Account[];
  onSavePoliza: (poliza: {
    tipo: 'EGRESO' | 'DIARIO';
    fecha: string;
    concepto: string;
    movements: Array<{ accountCode: string; concepto: string; cargo: number; abono: number }>;
  }) => void;
}

export function usePedimentoForm({
  isOpen,
  currentYear,
  currentPeriod,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  accounts,
  onSavePoliza
}: UsePedimentoFormParams) {
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const registered = bankChoiceRequired(accounts);
  const taxAccounts = useMemo(() => cuentasSinBanco(accounts), [accounts]);
  const defaultIvaAcc = useMemo(
    () => pickDefaultAffectableAccount(taxAccounts, '118-01-001', '118'),
    [taxAccounts]
  );
  const defaultGastoAcc = useMemo(
    () => pickDefaultAffectableAccount(taxAccounts, '601-01-005', '601'),
    [taxAccounts]
  );
  const defaultBancoAcc = useMemo(
    () => registered ? undefined : pickDefaultAffectableAccount(accounts, '102-01-001', '102'),
    [accounts, registered]
  );

  const [aduana, setAduana] = useState('');
  const [patente, setPatente] = useState('');
  const [ano, setAno] = useState(() => String(currentYear).slice(-2));
  const [consecutivo, setConsecutivo] = useState('');
  const [clave, setClave] = useState<'A1' | 'IN' | 'AF'>('A1');
  const [fecha, setFecha] = useState(() => getDefaultDateForPeriod(currentYear, currentPeriod));
  const [valorAduanaRaw, setValorAduanaRaw] = useState('');
  const [dtaRaw, setDtaRaw] = useState('');
  const [prvRaw, setPrvRaw] = useState('');
  const [ivaPagadoRaw, setIvaPagadoRaw] = useState('');
  const [cuentaBancoId, setCuentaBancoId] = useState(defaultBancoAcc?.id || '');
  const [cuentaIvaId, setCuentaIvaId] = useState(defaultIvaAcc?.id || '');
  const [cuentaGastoId, setCuentaGastoId] = useState(defaultGastoAcc?.id || '');

  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setAduana('');
    setPatente('');
    setConsecutivo('');
    setAno(String(currentYear).slice(-2));
    setFecha(getDefaultDateForPeriod(currentYear, currentPeriod));
    setValorAduanaRaw('');
    setDtaRaw('');
    setPrvRaw('');
    setIvaPagadoRaw('');
    setCuentaIvaId(defaultIvaAcc?.id || '');
    setCuentaGastoId(defaultGastoAcc?.id || '');
    setCuentaBancoId(defaultBancoAcc?.id || '');
  }, [isOpen, currentYear, currentPeriod, defaultIvaAcc?.id, defaultGastoAcc?.id, defaultBancoAcc?.id]);

  const valorAduana = parseNonNegNumber(valorAduanaRaw);
  const dta = parseNonNegNumber(dtaRaw);
  const prv = parseNonNegNumber(prvRaw);
  const ivaPagado = parseNonNegNumber(ivaPagadoRaw);

  const tcSugerido = useMemo(
    () => getOfficialDofExchangeRate(currentYear, currentPeriod),
    [currentYear, currentPeriod]
  );

  const handleAutoCalcIva = () => {
    const computed = Math.round((valorAduana + dta + prv) * 0.16 * 100) / 100;
    setIvaPagadoRaw(computed > 0 ? computed.toFixed(2) : '');
  };

  const cuentaIvaCode = accounts.find((a) => a.id === cuentaIvaId)?.code || defaultIvaAcc?.code || '118-01-001';
  const cuentaGastoCode = accounts.find((a) => a.id === cuentaGastoId)?.code || defaultGastoAcc?.code || '601-01-005';
  const bankAccounts = registered ? cuentasParaPoliza(accounts, fecha).filter(a =>
    a.isAffectable && (isBankAccount(a) ? a.currency === 'MXN' : /^201([.-]|$)/.test(a.satGroupCode))) : accounts;
  const cuentaBancoCode = bankAccounts.find(a => a.id === cuentaBancoId)?.code ||
    (registered ? '' : defaultBancoAcc?.code || '102-01-001');

  const totalDesembolso = Math.round((ivaPagado + dta + prv) * 100) / 100;
  const isPedimentoIdComplete =
    /^\d{2}$/.test(ano) &&
    /^\d{2}$/.test(aduana) &&
    /^\d{4}$/.test(patente) &&
    /^\d{7}$/.test(consecutivo);
  const isDateDifferentPeriod = isPolizaDateInDifferentPeriod(fecha, currentYear, currentPeriod);
  const pedimentoCompleto = `${ano}  ${aduana}  ${patente}  ${consecutivo}`;
  const conceptoPoliza = `Pago Pedimento Aduanal ${clave} ${pedimentoCompleto} - Aduana ${aduana}`;

  const handleConfirm = () => {
    if (isWriteBlocked || !cuentaBancoCode || !isPedimentoIdComplete || !Number.isFinite(totalDesembolso) || totalDesembolso <= 0) {
      return;
    }
    onSavePoliza({
      tipo: 'EGRESO',
      fecha,
      concepto: conceptoPoliza,
      movements: buildPedimentoDraftMovements({
        pedimentoCompleto,
        ivaPagado,
        dta,
        prv,
        cuentaIvaCode,
        cuentaGastoCode,
        cuentaBancoCode
      })
    });
  };

  return {
    dialogRef,
    aduana,
    setAduana,
    patente,
    setPatente,
    ano,
    setAno,
    consecutivo,
    setConsecutivo,
    clave,
    setClave,
    fecha,
    setFecha,
    valorAduanaRaw,
    setValorAduanaRaw,
    dtaRaw,
    setDtaRaw,
    prvRaw,
    setPrvRaw,
    ivaPagadoRaw,
    setIvaPagadoRaw,
    dta,
    prv,
    ivaPagado,
    cuentaBancoId, bankAccounts, taxAccounts,
    setCuentaBancoId,
    cuentaIvaId,
    setCuentaIvaId,
    cuentaGastoId,
    setCuentaGastoId,
    cuentaBancoCode,
    cuentaIvaCode,
    cuentaGastoCode,
    tcSugerido,
    totalDesembolso,
    isPedimentoIdComplete,
    isDateDifferentPeriod,
    handleAutoCalcIva,
    handleConfirm
  };
}
