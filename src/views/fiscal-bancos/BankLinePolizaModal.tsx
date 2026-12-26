import type { BankEvidence } from './evidenciaBancaria';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { BankCounterLineInput } from '../../shared/engine/bank-poliza-plan.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance, BankStatementLine } from '../../shared/types';
import { type MultiCounterRow } from './BankLinePolizaMultiLines';
import { PolizaBancariaFormulario } from './PolizaBancariaFormulario';

type SuggestedAccount = Pick<AccountWithBalance, 'code' | 'name'>;

export function suggestBankCounter(accounts: readonly SuggestedAccount[], prefixes: string[], keywords: string[]) {
  const compatible = accounts.filter(a => {
    const name = a.name.toLowerCase();
    if (prefixes.includes('213') && /\b(isr|iva)\b/.test(name)) {
      return keywords.some(k => name.includes(k)) && !(/\bisr\b/.test(name) && /\biva\b/.test(name));
    }
    return !prefixes.includes('119') || !name.includes('retenido');
  });
  const exact = prefixes.find(p => p.includes('-') && compatible.some(a => a.code === p));
  if (exact) return exact;
  const group = compatible.filter(a => prefixes.some(p => a.code.startsWith(p)));
  const matches = group.filter(a => keywords.some(kw => a.name.toLowerCase().includes(kw)));
  if (matches.length === 1) return matches[0]!.code;
  // Una cuenta genérica de impuestos o un banco ajeno no sustituyen un rol fiscal.
  return !prefixes.some(p => p.includes('-')) && group.length === 1 ? group[0]!.code : '';
}

interface BankLinePolizaModalProps {
  evidence?: BankEvidence;
  line: BankStatementLine | null;
  accounts: readonly AccountWithBalance[];
  currentBankAccountId: string;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (
    lineId: string,
    options: { counterAccountCode: string; desglosarIva: boolean; counterLines?: ReadonlyArray<BankCounterLineInput> }
  ) => void;
}

export function usePolizaBancaria({
  line, evidence,
  accounts,
  currentBankAccountId,
  isSubmitting,
  onClose,
  onSubmit
}: BankLinePolizaModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submitLock = useSubmitLock();
  const affectable = accounts.filter((a) => a.isAffectable && a.id !== currentBankAccountId);
  const bankAcc = accounts.find((a) => a.id === currentBankAccountId);
  const isWithdrawal = Boolean(line && line.cargoBanco > 0);
  const [acknowledged, acknowledge] = useState('');
  const [counterCode, setCounterCode] = useState('');
  const [desglosarIva, setDesglosarIva] = useState(true);
  const [multiMode, setMultiMode] = useState(false);
  const [multiRows, setMultiRows] = useState<MultiCounterRow[]>([]);
  const [activePreset, setActivePreset] = useState<'COMISION' | 'INTERES' | 'TRASPASO' | 'IMPUESTOS' | 'PPD_IVA' | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const findByHints = (prefixes: string[], keywords: string[]) =>
    suggestBankCounter(affectable, prefixes, keywords);

  useEffect(() => {
    if (!isSubmitting) submitLock.release();
  }, [isSubmitting, line?.id, submitLock]);

  useEffect(() => {
    acknowledge('');
    if (!line) {
      setIsDirty(false);
      setConfirmDiscard(false);
      return;
    }
    const withdrawal = line.cargoBanco > 0;
    const defaultCode = withdrawal ? findByHints(['601', '701'], ['comision', 'bancari', 'gasto']) : findByHints(['401', '702'], ['venta', 'ingreso', 'interes']);
    const lineAmt = withdrawal ? line.cargoBanco : line.abonoBanco;
    setCounterCode(defaultCode);
    setDesglosarIva(withdrawal);
    setMultiMode(false);
    setActivePreset(null);
    setMultiRows([{ id: 'bcl_init', accountCode: defaultCode, side: withdrawal ? 'CARGO' : 'ABONO', amount: lineAmt, concepto: line.descripcion || '' }]);
    setIsDirty(false);
    setConfirmDiscard(false);
  }, [line?.id]);

  const handleSafeClose = useCallback(() => {
    if (isSubmitting) return;
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    setIsDirty(false);
    onClose();
  }, [isSubmitting, isDirty, confirmDiscard, onClose]);

  const amount = line ? (line.cargoBanco > 0 ? line.cargoBanco : line.abonoBanco) : 0;
  const totalCents = toCents(amount);
  const baseCents = desglosarIva ? Math.round(totalCents / 1.16) : totalCents;
  const ivaCents = desglosarIva ? totalCents - baseCents : 0;
  const baseAmt = fromCents(baseCents);
  const ivaAmt = fromCents(ivaCents);

  const isMultiBalanced = (() => {
    if (!multiMode) return true;
    let c = isWithdrawal ? 0 : totalCents;
    let a = isWithdrawal ? totalCents : 0;
    for (const r of multiRows) {
      const amtCents = toCents(r.amount);
      const side = r.side ?? (isWithdrawal ? 'CARGO' : 'ABONO');
      if (side === 'CARGO') c += amtCents;
      else a += amtCents;
    }
    return c === a && multiRows.some((r) => toCents(r.amount) > 0);
  })();

  const selectedCodes = multiMode ? multiRows.map(row => row.accountCode) : [counterCode];
  const missing = selectedCodes.findIndex(code => !code || !affectable.some(a => a.code === code));
  const repeatedRole = multiMode && (activePreset === 'IMPUESTOS' || activePreset === 'PPD_IVA') &&
    new Set(selectedCodes).size !== selectedCodes.length;
  const accountWarning = missing >= 0 ? `Selecciona una contracuenta compatible para la partida ${missing + 1}.`
    : repeatedRole ? 'Selecciona cuentas distintas para los conceptos de la plantilla.' : '';
  const applyPreset = (preset: 'COMISION' | 'INTERES' | 'TRASPASO' | 'IMPUESTOS' | 'PPD_IVA') => {
    if (preset === 'COMISION') {
      setMultiMode(false);
      setCounterCode(findByHints(['601', '701'], ['comision', 'bancari']));
      setDesglosarIva(true);
    } else if (preset === 'INTERES') {
      setMultiMode(false);
      setCounterCode(findByHints(['702', '401'], ['interes', 'financiero', 'producto']));
      setDesglosarIva(false);
    } else if (preset === 'TRASPASO') {
      setMultiMode(false);
      setCounterCode(findByHints(['102'], ['banco']));
      setDesglosarIva(false);
    } else if (preset === 'IMPUESTOS') {
      const isrCode = findByHints(['213-01-002', '213'], ['isr']);
      const ivaCode = findByHints(['213-01-001', '213'], ['iva']);
      const half = fromCents(Math.floor(totalCents / 2));
      const rem = fromCents(totalCents - Math.floor(totalCents / 2));
      const taxSide: 'CARGO' | 'ABONO' = isWithdrawal ? 'CARGO' : 'ABONO';
      setMultiMode(true);
      setMultiRows([
        { id: 'dyp_isr', accountCode: isrCode, side: taxSide, amount: half, concepto: isWithdrawal ? 'Pago ISR Provisional SAT DyP' : 'Devolución / Compensación ISR SAT' },
        { id: 'dyp_iva', accountCode: ivaCode, side: taxSide, amount: rem, concepto: isWithdrawal ? 'Pago IVA Definitivo SAT DyP' : 'Devolución IVA SAT' }
      ]);
    } else {
      const mainCode = isWithdrawal
        ? findByHints(['201-01-001', '201'], ['proveedor'])
        : findByHints(['105-01-001', '105'], ['cliente']);
      const ivaPayCode = isWithdrawal
        ? findByHints(['118-01-001', '118'], ['acreditable'])
        : findByHints(['209-01-001', '209'], ['pendiente']);
      const ivaPendCode = isWithdrawal
        ? findByHints(['119-01-001', '119'], ['pendiente'])
        : findByHints(['208-01-001', '208'], ['cobrado']);
      setMultiMode(true);
      setMultiRows([
        { id: 'ppd_main', accountCode: mainCode, side: isWithdrawal ? 'CARGO' : 'ABONO', amount, concepto: isWithdrawal ? 'Pago a proveedor PPD' : 'Cobro a cliente PPD' },
        { id: 'ppd_iva1', accountCode: ivaPayCode, side: 'CARGO', amount: fromCents(totalCents - Math.round(totalCents / 1.16)), concepto: 'Reclasificación IVA PPD' },
        { id: 'ppd_iva2', accountCode: ivaPendCode, side: 'ABONO', amount: fromCents(totalCents - Math.round(totalCents / 1.16)), concepto: 'Reclasificación IVA PPD' }
      ]);
    }
    setActivePreset(preset);
    setIsDirty(true);
    setConfirmDiscard(false);
  };

  return {
    evidence, acknowledged, acknowledge, line, isSubmitting, onClose, onSubmit, dialogRef, submitLock, affectable, bankAcc,
    isWithdrawal, counterCode, setCounterCode, desglosarIva, setDesglosarIva, multiMode,
    setMultiMode, multiRows, setMultiRows, activePreset, setIsDirty, confirmDiscard,
    setConfirmDiscard, handleSafeClose, amount, baseAmt, ivaAmt, isMultiBalanced, accountWarning, applyPreset
  };
}

export function BankLinePolizaModal(props: BankLinePolizaModalProps) {
  const estado = usePolizaBancaria(props);
  return <PolizaBancariaFormulario {...estado} />;
}
