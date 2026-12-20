import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { accountingRulesClient } from '../../lib/accounting-rules-client';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { queryKeys } from '../../lib/query-keys';
import type { AccountingRuleDirection, AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import { FormularioReglasContables } from './FormularioReglasContables';

export interface AccountingRulesCardProps {
  companyId: string;
}

export function useReglasContables({ companyId }: AccountingRulesCardProps) {
  const { activeCompany, isReadOnlySupportMode, isReadOnlyClient } = useCompany();
  const [rulesYear, rulesPeriod] = companyId === activeCompany?.id
    ? [activeCompany?.currentYear, activeCompany?.currentPeriod]
    : [undefined, undefined];
  const isReadOnly = isReadOnlySupportMode || isReadOnlyClient;
  const queryClient = useQueryClient();
  const toast = useToast();
  const [direction, setDirection] = useState<AccountingRuleDirection>('RECIBIDO');
  const [matchRfc, setMatchRfc] = useState('');
  const [matchClaveProdServ, setMatchClaveProdServ] = useState('');
  const [matchUsoCfdi, setMatchUsoCfdi] = useState('');
  const [operationAccountCode, setOperationAccountCode] = useState('601-01-003');
  const [counterAccountCode, setCounterAccountCode] = useState('');
  const [deductiblePct, setDeductiblePct] = useState(100);
  const [priority, setPriority] = useState(20);
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState<string | null>(null);

  const { data: rules = [], isLoading, isError, error, refetch } = useQuery<AccountingRuleRecord[]>({
    queryKey: queryKeys.accountingRules(companyId),
    queryFn: () => accountingRulesClient.listAccountingRules(companyId),
    enabled: Boolean(companyId)
  });
  const { data: accounts = [] } = useQuery({
    queryKey: queryKeys.accounts(companyId, rulesYear, rulesPeriod),
    queryFn: () => apiClient.getAccounts(companyId, rulesYear, rulesPeriod),
    enabled: Boolean(companyId)
  });
  const affectableAccounts = accounts.filter((a) => a.isAffectable);
  const validCounterAccounts = affectableAccounts.filter((acc) =>
    direction === 'EMITIDO'
      ? /^(101|102|105)/.test(acc.code)
      : /^(101|102|201|205)/.test(acc.code)
  );

  const handleDirectionChange = (nextDir: AccountingRuleDirection) => {
    setDirection(nextDir);
    if (nextDir === 'EMITIDO') {
      const preferred =
        affectableAccounts.find((a) => a.code === '401-01-001')?.code ??
        affectableAccounts.find((a) => a.code.startsWith('401-'))?.code ??
        '401-01-001';
      setOperationAccountCode(preferred);
    } else if (operationAccountCode.startsWith('4')) {
      const preferred =
        affectableAccounts.find((a) => a.code === '601-01-003')?.code ??
        affectableAccounts.find((a) => a.code.startsWith('601-'))?.code ??
        '601-01-003';
      setOperationAccountCode(preferred);
    }
    setCounterAccountCode('');
  };

  useEffect(() => {
    if (affectableAccounts.length === 0) return;
    const exists = affectableAccounts.some((acc) => acc.code === operationAccountCode);
    if (!exists && affectableAccounts[0]?.code) {
      setOperationAccountCode(affectableAccounts[0].code);
    }
  }, [affectableAccounts, operationAccountCode]);

  const createMutation = useMutation({
    mutationFn: () => {
      if (isReadOnly) {
        throw new Error('Modo solo lectura: no es posible crear o editar reglas contables.');
      }
      return accountingRulesClient.upsertAccountingRule({
        companyId,
        direction,
        matchRfc: matchRfc.trim().toUpperCase() || null,
        matchClaveProdServ: matchClaveProdServ.trim().toUpperCase() || null,
        matchUsoCfdi: matchUsoCfdi.trim().toUpperCase() || null,
        operationAccountCode,
        counterAccountCode: counterAccountCode.trim() || null,
        deductiblePct: direction === 'RECIBIDO' ? deductiblePct : 100,
        priority,
        autoLearned: false
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.accountingRules(companyId) });
      setMatchRfc('');
      setMatchClaveProdServ('');
      setMatchUsoCfdi('');
      setCounterAccountCode('');
      setDeductiblePct(100);
      toast.success('Regla contable guardada.');
    },
    onError: (err: unknown) => toast.error('No se pudo guardar la regla contable', toFriendlyErrorMessage(err, 'Intenta de nuevo en unos momentos.'))
  });

  const deleteMutation = useMutation({
    mutationFn: async (ruleId: string) => {
      if (isReadOnly) {
        throw new Error('Modo solo lectura: no es posible eliminar reglas contables.');
      }
      const result = await accountingRulesClient.deleteAccountingRule(companyId, ruleId);
      if (result?.deleted !== true) throw new Error('No se confirmó la eliminación de la regla contable.');
      return result;
    },
    onSuccess: () => {
      setConfirmDeleteRuleId(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.accountingRules(companyId) });
      toast.info('Regla contable eliminada.');
    },
    onError: (err: unknown) => toast.error('No se pudo eliminar la regla contable', toFriendlyErrorMessage(err, 'Intenta de nuevo en unos momentos.'))
  });

  const rfcTrimmed = matchRfc.trim().toUpperCase();
  const claveTrimmed = matchClaveProdServ.trim();
  const rfcError =
    rfcTrimmed.length > 0
      ? rfcTrimmed.length !== 12 && rfcTrimmed.length !== 13
        ? 'El RFC debe tener 12 (Moral) o 13 (Física) caracteres.'
        : !/^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfcTrimmed)
          ? 'Formato de RFC SAT inválido.'
          : undefined
      : undefined;
  const claveError =
    claveTrimmed.length > 0 && !/^\d{8}$/.test(claveTrimmed)
      ? 'La ClaveProdServ debe tener exactamente 8 dígitos.'
      : undefined;
  const deductibleError =
    direction === 'RECIBIDO' && (!Number.isFinite(deductiblePct) || deductiblePct < 0 || deductiblePct > 100)
      ? 'Debe estar entre 0 y 100.'
      : undefined;
  const priorityError =
    !Number.isFinite(priority) || priority < 1
      ? 'Debe ser mayor o igual a 1.'
      : undefined;
  const firstValidationError = rfcError || claveError || deductibleError || priorityError;

  const hasCriteria = Boolean(rfcTrimmed || claveTrimmed || matchUsoCfdi.trim());
  const addDisabled =
    isReadOnly || !hasCriteria || !operationAccountCode || Boolean(firstValidationError) || createMutation.isPending;
  const addDisabledReason = isReadOnly
    ? 'Modo solo lectura: no puedes agregar reglas contables'
    : !hasCriteria
    ? 'Ingresa al menos un criterio (RFC, ClaveProdServ o Uso CFDI)'
    : !operationAccountCode
    ? 'Selecciona una cuenta operativa'
    : firstValidationError
    ? firstValidationError
    : 'Guardar regla contable';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!addDisabled) createMutation.mutate();
  };

  const operationAccountId = affectableAccounts.find((a) => a.code === operationAccountCode)?.id ?? '';
  const counterAccountId = validCounterAccounts.find((a) => a.code === counterAccountCode)?.id ?? '';

  return {
    isReadOnly, direction, matchRfc, setMatchRfc, matchClaveProdServ, setMatchClaveProdServ,
    matchUsoCfdi, setMatchUsoCfdi, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, deductiblePct, setDeductiblePct, priority,
    setPriority, confirmDeleteRuleId, setConfirmDeleteRuleId, rules, isLoading, isError,
    error, refetch, affectableAccounts, validCounterAccounts, handleDirectionChange,
    createMutation, deleteMutation, rfcError, claveError, deductibleError, priorityError,
    addDisabled, addDisabledReason, handleSubmit, operationAccountId, counterAccountId
  };
}

export function AccountingRulesCard(props: AccountingRulesCardProps) {
  const estado = useReglasContables(props);
  return <FormularioReglasContables {...estado} />;
}
