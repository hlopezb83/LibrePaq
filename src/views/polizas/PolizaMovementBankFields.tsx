import React from 'react';
import { Landmark } from 'lucide-react';
import { Button, Input, Select } from '../../components/ui';
import type { DraftMovement } from './poliza-editor.types';

interface PolizaMovementBankFieldsProps {
  idx: number;
  mov: DraftMovement;
  isExpanded: boolean;
  onToggle: () => void;
  setMovements: React.Dispatch<React.SetStateAction<DraftMovement[]>>;
}

interface BankTextFieldConfig {
  field: keyof DraftMovement;
  label: string;
  ariaPrefix: string;
  placeholder: string;
  maxLength: number;
  mono?: boolean;
  uppercase?: boolean;
}

const BANK_TEXT_FIELDS: ReadonlyArray<BankTextFieldConfig> = [
  { field: 'bankCodeOri', label: 'Banco Ori (3 díg.)', ariaPrefix: 'Banco origen', placeholder: 'Ej. 012', maxLength: 3, mono: true },
  { field: 'accountOri', label: 'Cuenta / CLABE Ori', ariaPrefix: 'Cuenta origen', placeholder: 'Cuenta origen', maxLength: 50, mono: true },
  { field: 'bankCodeDest', label: 'Banco Dest (3 díg.)', ariaPrefix: 'Banco destino', placeholder: 'Ej. 014', maxLength: 3, mono: true },
  { field: 'accountDest', label: 'Cuenta / CLABE Dest', ariaPrefix: 'Cuenta destino', placeholder: 'Cuenta destino', maxLength: 50, mono: true },
  { field: 'beneficiaryName', label: 'Beneficiario', ariaPrefix: 'Beneficiario', placeholder: 'Nombre o Razón Social', maxLength: 120 },
  { field: 'beneficiaryRfc', label: 'RFC Beneficiario', ariaPrefix: 'RFC beneficiario', placeholder: 'XAXX010101000', maxLength: 13, mono: true, uppercase: true },
  { field: 'chequeNum', label: 'Núm. Cheque', ariaPrefix: 'Número de cheque', placeholder: 'Ej. CH-0042', maxLength: 20, mono: true }
];

export function PolizaMovementBankFields({
  idx,
  mov,
  isExpanded,
  onToggle,
  setMovements
}: PolizaMovementBankFieldsProps) {
  const updateField = (field: keyof DraftMovement, val: string) => {
    setMovements((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: val || null } : item))
    );
  };

  const hasBankData = Boolean(
    mov.paymentMethodSat ||
      mov.bankCodeOri ||
      mov.accountOri ||
      mov.bankCodeDest ||
      mov.accountDest ||
      mov.beneficiaryName ||
      mov.chequeNum
  );

  const methodId = `mov-${idx}-payment-method`;

  return (
    <div className="mt-1.5">
      <Button
        variant="secondary"
        size="sm"
        aria-expanded={isExpanded}
        onClick={onToggle}
        leftIcon={<Landmark className="w-3 h-3" aria-hidden="true" />}
        className={`py-0.5! px-2! gap-1! rounded-md! text-[10px]! shadow-none! ${
          hasBankData
            ? 'bg-blue-50! text-blue-900! border-blue-200! hover:bg-blue-100!'
            : 'bg-slate-50! text-slate-600! border-slate-200! hover:bg-slate-100!'
        }`}
      >
        <span>
          {isExpanded ? 'Ocultar Banco SAT' : hasBankData ? 'Banco Anexo 24 (Configurado)' : 'Banco SAT (Anexo 24)'}
        </span>
      </Button>

      {isExpanded && (
        <div className="mt-1.5 p-2 rounded-lg border border-blue-200 bg-blue-50/40 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
          <div>
            <label htmlFor={methodId} className="text-slate-600 font-semibold block mb-0.5">
              Método SAT
            </label>
            <Select
              id={methodId}
              size="sm"
              aria-label={`Método pago SAT partida ${idx + 1}`}
              value={mov.paymentMethodSat ?? ''}
              onChange={(e) => updateField('paymentMethodSat', e.target.value)}
              className="px-2! py-1! text-[11px]!"
            >
              <option value="">Auto</option>
              <option value="03">03 - Transferencia</option>
              <option value="02">02 - Cheque</option>
              <option value="01">01 - Efectivo</option>
              <option value="04">04 - Tarjeta Crédito</option>
              <option value="28">28 - Tarjeta Débito</option>
            </Select>
          </div>

          {BANK_TEXT_FIELDS.map((cfg) => {
            const fieldId = `mov-${idx}-${String(cfg.field)}`;
            const rawVal = mov[cfg.field];
            return (
              <div key={String(cfg.field)}>
                <label htmlFor={fieldId} className="text-slate-600 font-semibold block mb-0.5">
                  {cfg.label}
                </label>
                <Input
                  id={fieldId}
                  size="sm"
                  type="text"
                  maxLength={cfg.maxLength}
                  aria-label={`${cfg.ariaPrefix} partida ${idx + 1}`}
                  placeholder={cfg.placeholder}
                  value={typeof rawVal === 'string' ? rawVal : ''}
                  onChange={(e) =>
                    updateField(
                      cfg.field,
                      cfg.uppercase ? e.target.value.toUpperCase() : e.target.value
                    )
                  }
                  className={`px-2! py-1! text-[11px]! ${cfg.mono ? 'font-mono' : ''} ${cfg.uppercase ? 'uppercase' : ''}`.trim()}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
