import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Layers, Lock, Sparkles } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, InlineConfirm, Input, ModalShell, Select, StatusBadge } from '../../components/ui';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { AccountType } from '../../shared/types';
import {
  computeAccountEditorState,
  resolveAccountEditorProps,
  type AccountEditorActions,
  type AccountEditorContext,
  type AccountEditorDraftState,
  type AccountEditorGroupedProps,
  type AccountEditorModalProps
} from './account-editor.types';
import { AccountEditorSubtitle } from './AccountEditorHeader';
import { SatGroupCodePicker } from './SatGroupCodePicker';

export type {
  AccountEditorActions,
  AccountEditorContext,
  AccountEditorDraftState,
  AccountEditorGroupedProps,
  AccountEditorModalProps
};

const ACCOUNT_TYPES: ReadonlyArray<{ value: AccountType; label: string }> = [
  { value: 'ACTIVO', label: 'ACTIVO' },
  { value: 'PASIVO', label: 'PASIVO' },
  { value: 'CAPITAL', label: 'CAPITAL' },
  { value: 'INGRESOS', label: 'INGRESOS' },
  { value: 'COSTOS', label: 'COSTOS' },
  { value: 'GASTOS', label: 'GASTOS' },
  { value: 'ORDEN', label: 'ORDEN (800)' }
];

export function AccountEditorModal(props: AccountEditorModalProps) {
  const { dialogRef, isOpen, draftState, context, actions } = resolveAccountEditorProps(props);
  const {
    editingAccountId,
    isAffectable = true,
    formError,
    parentCode,
    code,
    name,
    satGroupCode,
    type,
    nature,
    currency = 'MXN',
    initialBalanceRaw
  } = draftState;
  const {
    activeCompany,
    currentYear,
    parentAccounts,
    accounts,
    isSaving
  } = context;
  const {
    setIsAffectable,
    setParentCode,
    setCode,
    setName,
    setSatGroupCode,
    setType,
    setNature,
    setLevel,
    setCurrency,
    setInitialBalanceRaw,
    suggestNextCodeForParent,
    onClose,
    onSave
  } = actions;
  const {
    isCurrencyLocked,
    currencyLockTitle,
    selectedParent,
    computedLevel,
    parentHasActivity,
    hasBlockedAffectableParent,
    trimmedCode,
    isDuplicateCode,
    isMaskInvalid,
    effectiveAffectable,
    isFinancialFieldsLocked,
    financialLockBadge,
    financialLockTitle,
    isNegativeInitBalBlocked,
    submitDisabledTitle,
    isSubmitDisabled
  } = computeAccountEditorState({ draftState, context, hasSetCurrency: Boolean(setCurrency) });

  const submitLock = useSubmitLock();
  const prevIsOpenRef = useRef(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [initialSnapshot, setInitialSnapshot] = useState<string | null>(null);
  const currentSnapshot = JSON.stringify({ parentCode, code, name, satGroupCode, type, nature, isAffectable, currency, initialBalanceRaw });

  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;
    if (justOpened) {
      setShowDiscardConfirm(false);
      setInitialSnapshot(currentSnapshot);
    } else if (!isOpen) {
      setShowDiscardConfirm(false);
      setInitialSnapshot(null);
    }
  }, [isOpen, currentSnapshot]);

  const isDirty = Boolean(isOpen && initialSnapshot !== null && currentSnapshot !== initialSnapshot);
  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    setShowDiscardConfirm(false);
    onClose();
  };

  return (
    <ModalShell
      dialogRef={dialogRef} isOpen={isOpen} onClose={requestClose} busy={isSaving} deferClose={isDirty}
      titleId="modal-account-title"
      title={editingAccountId ? 'Editar Cuenta Contable' : 'Nueva Cuenta Contable'}
      subtitle={<AccountEditorSubtitle activeCompany={activeCompany} currentYear={currentYear} />}
      icon={<Layers className="w-5 h-5" aria-hidden="true" />} iconTone="blue" maxWidth="xl"
      footer={
        <>
          <Button variant="secondary" size="md" disabled={isSaving} onClick={requestClose}>Cancelar</Button>
          <Button
            type="submit" form="account-editor-form" variant="primary" size="md"
            loading={isSaving} disabled={isSubmitDisabled} title={submitDisabledTitle}
            leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
          >
            {isSaving ? 'Guardando...' : editingAccountId ? 'Guardar Cambios' : 'Crear Cuenta'}
          </Button>
        </>
      }
    >
      <form
        id="account-editor-form"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          if (isSubmitDisabled) return;
          void submitLock.runLocked(() => onSave());
        }}
        className="space-y-3.5"
      >
        {showDiscardConfirm && isDirty && (
          <InlineConfirm
            tone="warning"
            message="Tienes cambios sin guardar en la cuenta. ¿Deseas descartarlos?"
            cancelLabel="Seguir editando"
            confirmLabel="Descartar y cerrar"
            onCancel={() => setShowDiscardConfirm(false)}
            onConfirm={() => { setShowDiscardConfirm(false); onClose(); }}
            className="w-full justify-between"
          />
        )}
        {hasBlockedAffectableParent && selectedParent && (
          <AlertBanner tone="danger">
            La cuenta padre <strong className="font-mono">{selectedParent.code}</strong> es afectable y ya tiene movimientos o saldo inicial. Elige una acumuladora.
          </AlertBanner>
        )}
        {!editingAccountId && selectedParent?.isAffectable && !parentHasActivity && (
          <AlertBanner tone="warning">
            La cuenta padre <strong className="font-mono">{selectedParent.code}</strong> pasará a ser acumuladora al crear esta subcuenta.
          </AlertBanner>
        )}
        {formError && <AlertBanner tone="danger">{formError}</AlertBanner>}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Subcuenta de (Cuenta Padre)" htmlFor="acc-parent">
            <Select
              id="acc-parent"
              disabled={Boolean(editingAccountId)}
              title={editingAccountId ? 'No se puede cambiar la cuenta padre al editar' : undefined}
              value={parentCode}
              onChange={(e) => {
                const pCode = e.target.value;
                setParentCode(pCode);
                const parentObj = accounts.find((a) => a.code === pCode);
                if (parentObj) {
                  const nextLvl = Math.min(4, parentObj.level + 1);
                  setType(parentObj.type);
                  setNature(parentObj.nature);
                  setLevel(nextLvl);
                  setIsAffectable?.(nextLvl >= 3);
                  if (parentObj.satGroupCode) setSatGroupCode(parentObj.satGroupCode);
                  setCode(suggestNextCodeForParent(pCode));
                } else {
                  setLevel(1);
                  setIsAffectable?.(false);
                }
              }}
              className="font-mono"
            >
              <option value="">-- Rubro Principal (Nivel 1) --</option>
              {parentAccounts.map((pa) => (
                <option key={pa.id} value={pa.code}>
                  [N{pa.level}] {pa.code} - {pa.name}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField
            label={`Código (${activeCompany?.maskFormat || 'XXX-XX-XXX'})`} htmlFor="acc-code" required
            labelExtra={
              <StatusBadge tone={effectiveAffectable ? 'emerald' : 'amber'} shape="tag">
                N{computedLevel} · {effectiveAffectable ? 'Afectable' : 'Mayor'}
              </StatusBadge>
            }
            error={
              isDuplicateCode
                ? `El código ${trimmedCode} ya existe en el catálogo.`
                : isMaskInvalid ? 'Usa segmentos alfanuméricos separados por guion (ej. 601-01-006).' : undefined
            }
          >
            <div className="flex items-center gap-1.5">
              <Input
                id="acc-code" name="accountCode" type="text" required aria-invalid={isDuplicateCode || isMaskInvalid}
                disabled={Boolean(editingAccountId)}
                title={editingAccountId ? 'El código contable no puede modificarse después de crear la cuenta' : undefined}
                autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                value={code} onChange={(e) => setCode(e.target.value)}
                className={`font-mono text-sm ${isDuplicateCode || isMaskInvalid ? 'border-red-500! ring-1 ring-red-400' : ''}`}
              />
              {!editingAccountId && (
                <Button
                  variant="secondary" size="md" onClick={() => setCode(suggestNextCodeForParent(parentCode))}
                  title="Sugerir siguiente código disponible"
                  className="bg-blue-50! hover:bg-blue-100! text-blue-800! border-blue-200!"
                  leftIcon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
                >
                  Sugerir
                </Button>
              )}
            </div>
          </FormField>
        </div>

        {!editingAccountId && computedLevel === 2 && setIsAffectable && (
          <Checkbox
            checked={isAffectable}
            onChange={setIsAffectable}
            containerClassName="p-2.5 rounded-xl bg-blue-50/70 border border-blue-200"
            label="Cuenta N2 afectable (permite recibir pólizas y saldo inicial directamente)"
          />
        )}

        <FormField label="Nombre de la Cuenta Contable" htmlFor="acc-name" required>
          <Input
            id="acc-name"
            type="text"
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej. Publicidad y Marketing Digital"
            className="text-sm"
          />
        </FormField>

        <SatGroupCodePicker
          value={satGroupCode}
          onSelect={(found, rawCode) => {
            setSatGroupCode(rawCode);
            if (found && !isFinancialFieldsLocked) {
              setType(found.type);
              setNature(found.nature);
            }
          }}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <FormField label="Rubro Contable" htmlFor="acc-type">
            <Select id="acc-type" value={type} onChange={(e) => setType(e.target.value as AccountType)}>
              {ACCOUNT_TYPES.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </Select>
          </FormField>

          <FormField label="Naturaleza" htmlFor="acc-nature" labelExtra={financialLockBadge ? <StatusBadge tone="amber" shape="tag" icon={<Lock className="w-2.5 h-2.5" aria-hidden="true" />} className="text-[11px]!">{financialLockBadge}</StatusBadge> : undefined}>
            <Select id="acc-nature" disabled={isFinancialFieldsLocked} title={financialLockTitle} value={nature} onChange={(e) => setNature(e.target.value as 'DEUDORA' | 'ACREEDORA')}>
              <option value="DEUDORA">DEUDORA (Cargos +)</option>
              <option value="ACREEDORA">ACREEDORA (Abonos +)</option>
            </Select>
          </FormField>

          <FormField label="Moneda" htmlFor="acc-currency" labelExtra={editingAccountId && isCurrencyLocked ? <StatusBadge tone="amber" shape="tag" icon={<Lock className="w-2.5 h-2.5" aria-hidden="true" />} className="text-[11px]!">Bloqueada</StatusBadge> : undefined}>
            <Select id="acc-currency" disabled={isCurrencyLocked} title={!setCurrency ? 'La moneda solo se define al crear la cuenta.' : currencyLockTitle} value={currency} onChange={(e) => setCurrency?.(e.target.value as 'MXN' | 'USD')}>
              <option value="MXN">MXN (Pesos)</option>
              <option value="USD">USD (Dólares)</option>
            </Select>
          </FormField>

          <FormField label="Saldo Apertura" htmlFor="acc-init-bal" error={isNegativeInitBalBlocked ? `El rubro ${type} no permite saldo inicial negativo` : undefined} labelExtra={financialLockBadge ? <StatusBadge tone="amber" shape="tag" icon={<Lock className="w-2.5 h-2.5" aria-hidden="true" />} className="text-[11px]!">Bloqueado</StatusBadge> : undefined}>
            <Input
              id="acc-init-bal" type="text" inputMode="decimal" disabled={isFinancialFieldsLocked} title={financialLockTitle}
              aria-invalid={isNegativeInitBalBlocked} value={initialBalanceRaw}
              onChange={(e) => setInitialBalanceRaw(e.target.value.replace(/[^0-9.-]/g, ''))}
              onBlur={() => { if (initialBalanceRaw.trim() && Number.isFinite(Number(initialBalanceRaw))) setInitialBalanceRaw(fromCents(toCents(Number(initialBalanceRaw))).toFixed(2)); }}
              placeholder="0.00" className={`font-mono tabular-nums text-right ${isNegativeInitBalBlocked ? 'border-red-500! ring-1 ring-red-400' : ''}`}
            />
          </FormField>
        </div>
      </form>
    </ModalShell>
  );
}
