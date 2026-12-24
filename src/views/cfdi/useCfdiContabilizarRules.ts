import { useEffect, useMemo, useRef } from 'react';
import { accountingRulesClient } from '../../lib/accounting-rules-client';
import { isBankAccount } from '../../shared/bank-registry';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
import { ambiguousBank, buildAddPosting, isBankCode } from '../../shared/engine/add-posting';
import { isCashOrBankAccountCode } from './cfdiContabilizarOptions';
import { useCfdiEfosState } from './useCfdiEfosState';
import { useReglasDelDocumento } from './useReglasDelDocumento';
import type { PreviewMovementRow } from './useReglasDelDocumento';
export type { PreviewMovementRow } from './useReglasDelDocumento';
export function useCfdiContabilizarRules(params: Parameters<typeof useReglasDelDocumento>[0] & { pilot?: boolean }) {
  const pilot = params.pilot !== false;
  const datos = useReglasDelDocumento(params);
  const {
    selectedCfdi, affectableAccounts, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, fallbackPreviewMovements, onRuleApplied,
    queryClient, toast, companyId, deductiblePct, setDeductiblePctState,
    hasExplicitDeductibleEdit, setHasExplicitDeductibleEdit, rememberRule, setRememberRule,
    isSavingRule, setIsSavingRule, setDeductiblePct, rules, matchedThirdParty, isRep,
    isCreditNote, companyCfdis, relatedOverrides, matchedRule, relatedIsPpd, dropBankCounter,
    relatedCreditNoteDedPct
  } = datos;

  useEffect(() => {
    setRememberRule(false);
    setHasExplicitDeductibleEdit(false);
  }, [selectedCfdi?.id]);

  // NC (Tipo E) sobre CFDI PPD: la contra-cuenta es CxC/CxP, nunca 101/102.
  useEffect(() => {
    if (dropBankCounter && isCashOrBankAccountCode(counterAccountCode)) {
      setCounterAccountCode('');
      onRuleApplied?.({ counterAccountCode: '' });
    }
  }, [dropBankCounter, counterAccountCode, setCounterAccountCode, onRuleApplied]);

  const appliedKeyRef = useRef<string>('');
  useEffect(() => {
    if (!selectedCfdi) {
      appliedKeyRef.current = '';
      setDeductiblePctState(100);
      setHasExplicitDeductibleEdit(false);
      return;
    }
    if (matchedRule && affectableAccounts.length === 0) return;

    const key = `${selectedCfdi.id}:${matchedRule?.id ?? 'none'}:${relatedOverrides.deductiblePct ?? 'none'}:${relatedCreditNoteDedPct ?? 'none'}`;
    if (appliedKeyRef.current === key) return;
    appliedKeyRef.current = key;

    if (isRep) {
      setDeductiblePctState(relatedOverrides.deductiblePct ?? 100);
      setHasExplicitDeductibleEdit(false);
      return;
    }

    if (matchedRule) {
      const applied: { operationAccountCode?: string; counterAccountCode?: string } = {};
      const registered = bankChoiceRequired(affectableAccounts);
      if (affectableAccounts.some((a) => a.code === matchedRule.operationAccountCode && (!registered || !isBankAccount(a)))) {
        setOperationAccountCode(matchedRule.operationAccountCode);
        applied.operationAccountCode = matchedRule.operationAccountCode;
      }
      if (
        !registered && matchedRule.counterAccountCode &&
        !(pilot && isBankCode(matchedRule.counterAccountCode) && ambiguousBank(affectableAccounts)) &&
        affectableAccounts.some((a) => a.code === matchedRule.counterAccountCode)
      ) {
        setCounterAccountCode(matchedRule.counterAccountCode);
        applied.counterAccountCode = matchedRule.counterAccountCode;
      }
      if (applied.operationAccountCode !== undefined || applied.counterAccountCode !== undefined) {
        onRuleApplied?.(applied);
      }
      setDeductiblePctState(relatedCreditNoteDedPct ?? matchedRule.deductiblePct);
    } else {
      setDeductiblePctState(relatedCreditNoteDedPct ?? selectedCfdi.deductiblePct ?? 100);
    }
  }, [
    selectedCfdi,
    isRep,
    matchedRule, pilot,
    relatedOverrides.deductiblePct,
    relatedCreditNoteDedPct,
    affectableAccounts,
    setOperationAccountCode,
    setCounterAccountCode,
    onRuleApplied
  ]);

  const { effectivePreviewMovements, previewError } = useMemo<{ effectivePreviewMovements: PreviewMovementRow[]; previewError?: string }>(() => {
    if (!selectedCfdi || affectableAccounts.length === 0) {
      return { effectivePreviewMovements: fallbackPreviewMovements };
    }
    try {
      const plan = buildAddPosting(selectedCfdi, affectableAccounts, {
        ...(isRep || isCreditNote ? relatedOverrides : {}),
        operationAccountCode: operationAccountCode || undefined,
        counterAccountCode:
          dropBankCounter && isCashOrBankAccountCode(counterAccountCode)
            ? undefined
            : counterAccountCode || undefined,
        rules,
        thirdParty: matchedThirdParty,
        ...(isRep && !hasExplicitDeductibleEdit ? {} : { deductiblePct })
      }, pilot);
      return { effectivePreviewMovements: plan.movements.map((m) => ({
        code: m.accountCode,
        name: m.accountName,
        concepto: m.concepto,
        cargo: m.cargo,
        abono: m.abono
      })) };
    } catch (error) {
      return { effectivePreviewMovements: [], previewError: error instanceof Error ? error.message : 'Revisa los datos del comprobante.' };
    }
  }, [
    selectedCfdi,
    isRep,
    isCreditNote,
    dropBankCounter,
    relatedOverrides,
    affectableAccounts,
    operationAccountCode,
    counterAccountCode,
    rules,
    matchedThirdParty,
    hasExplicitDeductibleEdit,
    deductiblePct,
    fallbackPreviewMovements, pilot
  ]);

  const saveLearnedRuleIfEnabled = async () => {
    if (!rememberRule || !selectedCfdi || selectedCfdi.tipoComprobante === 'P' || !companyId || !operationAccountCode) return;
    const counterpartyRfc = (
      selectedCfdi.direction === 'EMITIDO' ? selectedCfdi.receptorRfc : selectedCfdi.emisorRfc
    )
      .trim()
      .toUpperCase();
    const counterpartyName = (
      selectedCfdi.direction === 'EMITIDO'
        ? selectedCfdi.receptorNombre
        : selectedCfdi.emisorNombre
    ).trim();
    if (!counterpartyRfc) return;
    setIsSavingRule(true);
    try {
      const existingRfcRuleId =
        matchedRule &&
        matchedRule.matchRfc === counterpartyRfc &&
        !matchedRule.matchClaveProdServ &&
        !matchedRule.matchUsoCfdi &&
        matchedRule.direction === selectedCfdi.direction
          ? matchedRule.id
          : undefined;
      await accountingRulesClient.upsertAccountingRule({
        id: existingRfcRuleId,
        companyId,
        name: `${counterpartyName || counterpartyRfc} (${deductiblePct}% ded.)`,
        matchRfc: counterpartyRfc,
        matchClaveProdServ: null,
        matchUsoCfdi: null,
        direction: selectedCfdi.direction,
        operationAccountCode,
        counterAccountCode: bankChoiceRequired(affectableAccounts) ? null : counterAccountCode || null,
        deductiblePct: selectedCfdi.direction === 'RECIBIDO' ? deductiblePct : 100,
        priority: matchedRule?.priority ?? 20,
        autoLearned: true
      });
      await queryClient.invalidateQueries({ queryKey: ['accounting-rules', companyId] });
      toast.success(`Regla contable recordada para ${counterpartyRfc}`);
    } catch (err: unknown) {
      toast.warning(
        `No se pudo guardar la regla contable: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsSavingRule(false);
    }
  };


  const efos = useCfdiEfosState(selectedCfdi, matchedThirdParty);

  return {
    matchedRule,
    matchedThirdParty,
    companyCfdis,
    ...efos,
    dropBankCounter,
    relatedIsPpd,
    deductiblePct,
    hasExplicitDeductibleEdit,
    setDeductiblePct,
    rememberRule,
    setRememberRule,
    isSavingRule,
    effectivePreviewMovements, previewError,
    saveLearnedRuleIfEnabled
  };
}
