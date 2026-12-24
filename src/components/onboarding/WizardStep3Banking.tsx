import { Landmark } from 'lucide-react';
import { formatCurrency } from '../../lib/formatters';
import { formatDecimalOnBlur, sanitizeDecimalInput } from '../../lib/decimal-input';
import { AlertBanner, Button, Checkbox, FormField, Input, Select } from '../ui';

const COMMON_BANKS = [
  'BBVA México',
  'Banorte',
  'Santander México',
  'Citibanamex',
  'HSBC México',
  'Scotiabank',
  'Banco del Bajío',
  'Inbursa',
  'Hey Banco / Banregio',
  'Otro Banco Nacional'
];

interface WizardStep3BankingProps {
  deferOpening?: boolean;
  initialBankName: string;
  setInitialBankName: (name: string) => void;
  initialBankAccount: string;
  setInitialBankAccount: (account: string) => void;
  initialBankBalanceDraft: string;
  setInitialBankBalanceDraft: (draft: string) => void;
  initialBankBalance: number;
  createOpeningEntry: boolean;
  setCreateOpeningEntry: (create: boolean) => void;
}

export function WizardStep3Banking({
  deferOpening = false,
  initialBankName,
  setInitialBankName,
  initialBankAccount,
  setInitialBankAccount,
  initialBankBalanceDraft,
  setInitialBankBalanceDraft,
  initialBankBalance,
  createOpeningEntry,
  setCreateOpeningEntry
}: WizardStep3BankingProps) {
  const isBankingOmitted = !initialBankName;

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Landmark className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
          <span>
            Configura opcionalmente tu cuenta bancaria inicial para conciliación o déjalo pendiente para después.
          </span>
        </div>
        <Button
          variant={isBankingOmitted ? 'warning' : 'secondary'}
          size="sm"
          onClick={() => {
            if (isBankingOmitted) {
              document.getElementById('wizard-bank-name')?.focus();
            } else {
              setInitialBankName('');
              setInitialBankAccount('');
              setInitialBankBalanceDraft('');
              setCreateOpeningEntry(false);
            }
          }}
        >
          {isBankingOmitted ? 'Elegir banco' : 'Omitir por ahora'}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <FormField label="Institución Bancaria Principal" htmlFor="wizard-bank-name">
          <Select
            id="wizard-bank-name"
            value={initialBankName}
            onChange={(e) => {
              const next = e.target.value;
              setInitialBankName(next);
              if (!next) {
                setInitialBankAccount('');
                setInitialBankBalanceDraft('');
                setCreateOpeningEntry(false);
              }
            }}
            className="py-2.5 text-sm"
          >
            <option value="">Omitir por ahora (configurar después)</option>
            {COMMON_BANKS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label={deferOpening ? 'Últimos cuatro dígitos de la cuenta' : 'Número de Cuenta o CLABE'} htmlFor="wizard-bank-account">
          <Input
            id="wizard-bank-account"
            name="bank_account_number_no_autofill"
            type="text"
            autoComplete="off"
            disabled={isBankingOmitted}
            value={initialBankAccount}
            onChange={(e) => setInitialBankAccount(deferOpening ? e.target.value.replace(/\D/g, '').slice(-4) : e.target.value)}
            placeholder={
              isBankingOmitted
                ? 'Selecciona un banco primero'
                : deferOpening ? 'Ej. 1234' : 'Ej. últimos 4 dígitos o cuenta (opcional)'
            }
            className="py-2.5 text-sm font-mono"
          />
        </FormField>
      </div>

      {!isBankingOmitted && deferOpening ? (
        <AlertBanner tone="warning" liveMode="none">
          El auxiliar MXN se creará con saldo cero. Registra la apertura en Pólizas después de verificar el saldo y
          su contrapartida con el contador.
        </AlertBanner>
      ) : !isBankingOmitted ? (
        <>
          <FormField
            label="Saldo Inicial en Bancos (MXN)"
            htmlFor="wizard-bank-balance"
            hint={
              initialBankBalance > 0 ? (
                <span className="font-mono font-semibold text-emerald-800 tabular-nums">
                  Saldo inicial confirmado: {formatCurrency(initialBankBalance)} MXN
                </span>
              ) : undefined
            }
          >
            <Input
              id="wizard-bank-balance"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              leftAddon="$"
              value={initialBankBalanceDraft}
              onChange={(e) => setInitialBankBalanceDraft(sanitizeDecimalInput(e.target.value))}
              onBlur={() => setInitialBankBalanceDraft(formatDecimalOnBlur(initialBankBalanceDraft))}
              className="py-2.5 text-sm font-mono font-bold tabular-nums text-right"
            />
          </FormField>

          <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2">
            <Checkbox
              id="wizard-create-opening-entry"
              checked={createOpeningEntry}
              onChange={setCreateOpeningEntry}
              label="Confirmo una aportación de capital social y quiero generar el asiento de apertura"
            />
            {createOpeningEntry && initialBankBalance > 0 ? (
              <p className="text-[11px] text-blue-900 pl-6">
                Se creará una póliza balanceada al día 1 del mes con:
                <br />• <strong>Cargo:</strong> 102-01-001 ({initialBankName}) por{' '}
                <span className="font-mono tabular-nums">{formatCurrency(initialBankBalance)}</span>
                <br />• <strong>Abono:</strong> 301-01-001 (Capital Social Fijo) por{' '}
                <span className="font-mono tabular-nums">{formatCurrency(initialBankBalance)}</span>
              </p>
            ) : createOpeningEntry && initialBankBalance <= 0 ? (
              <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 ml-6">
                Captura un saldo inicial mayor a $0.00 para generar la Póliza de Apertura; sin saldo capturado se omitirá automáticamente.
              </p>
            ) : null}
          </div>
        </>
      ) : (
        <AlertBanner tone="warning" liveMode="none">
          Puedes registrar los auxiliares después en <strong>Catálogo de cuentas</strong> y seleccionarlos al conciliar.
        </AlertBanner>
      )}
    </div>
  );
}
