import { CheckCircle2, Layers, Lock } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, InlineConfirm, Input, ModalShell, Select, StatusBadge } from '../../components/ui';
import type { AccountType } from '../../shared/types';
import { AccountEditorSubtitle } from './AccountEditorHeader';
import { SatGroupCodePicker } from './SatGroupCodePicker';
import type { useEdicionDeCuenta } from './AccountEditorModal';
import { parseSaldoInicial } from './account-editor.rules';
import { JerarquiaDeCuenta } from './JerarquiaDeCuenta';

const ACCOUNT_TYPES: ReadonlyArray<{ value: AccountType; label: string }> = [
  { value: 'ACTIVO', label: 'ACTIVO' },
  { value: 'PASIVO', label: 'PASIVO' },
  { value: 'CAPITAL', label: 'CAPITAL' },
  { value: 'INGRESOS', label: 'INGRESOS' },
  { value: 'COSTOS', label: 'COSTOS' },
  { value: 'GASTOS', label: 'GASTOS' },
  { value: 'ORDEN', label: 'ORDEN (800)' }
];

export function FormularioDeCuenta(estado: ReturnType<typeof useEdicionDeCuenta>) {
  const {
    dialogRef, isOpen, editingAccountId, isAffectable, formError, name, satGroupCode, type,
    nature, currency, initialBalanceRaw, activeCompany, currentYear, isSaving,
    setIsAffectable, setName, setSatGroupCode, setType, setNature, setCurrency,
    setInitialBalanceRaw, onClose, onSave, isCurrencyLocked, currencyLockTitle,
    selectedParent, computedLevel, parentHasActivity, hasBlockedAffectableParent,
    isFinancialFieldsLocked, financialLockBadge, financialLockTitle, isNegativeInitBalBlocked,
    submitDisabledTitle, isSubmitDisabled, submitLock, showDiscardConfirm,
    setShowDiscardConfirm, isDirty, requestClose, invalidBalance
  } = estado;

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

        <JerarquiaDeCuenta {...estado} />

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

          <FormField label="Saldo Apertura" htmlFor="acc-init-bal" error={invalidBalance ? 'Ingresa un saldo inicial válido.' : isNegativeInitBalBlocked ? `El rubro ${type} no permite saldo inicial negativo` : undefined} labelExtra={financialLockBadge ? <StatusBadge tone="amber" shape="tag" icon={<Lock className="w-2.5 h-2.5" aria-hidden="true" />} className="text-[11px]!">Bloqueado</StatusBadge> : undefined}>
            <Input
              id="acc-init-bal" type="text" inputMode="decimal" disabled={isFinancialFieldsLocked} title={financialLockTitle}
              aria-invalid={isNegativeInitBalBlocked || invalidBalance} value={initialBalanceRaw}
              onChange={(e) => setInitialBalanceRaw(e.target.value)}
              onBlur={() => {
                const amount = parseSaldoInicial(initialBalanceRaw);
                if (initialBalanceRaw.trim() && amount !== null) setInitialBalanceRaw(amount.toFixed(2));
              }}
              placeholder="0.00" className={`font-mono tabular-nums text-right ${isNegativeInitBalBlocked ? 'border-red-500! ring-1 ring-red-400' : ''}`}
            />
          </FormField>
        </div>
      </form>
    </ModalShell>
  );
}
