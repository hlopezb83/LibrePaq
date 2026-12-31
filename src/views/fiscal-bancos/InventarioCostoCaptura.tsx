import { RotateCcw } from 'lucide-react';
import { FormField, Input, Select } from '../../components/ui';
import { sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { InventoryMethod } from '../../shared/types/cost-of-sales.types';
import { parseNonNegativeFloat } from '../../shared/number-input';
import type { usePanelInventario } from './InventarioCostoTab';
import { c151 } from '../../components/ui/cls';

type Estado = ReturnType<typeof usePanelInventario>;

type Props = {
  estado: Estado;
};

export function InventarioCostoCaptura({
  estado
}: Props) {
  const {
    isLocked, lockReason, method, handleMethodChange, initialInput, setInitialInput,
    purchasesInput, setPurchasesInput, finalInput, setFinalInput, setIsDirty,
    setConfirmPoliza, purchasesFromBalance, hasOverride
  } = estado;

  const amountInput = (id: string, value: string, setAmount: (raw: string) => void, optional = false) => (
    <Input
      id={id}
      type="text"
      inputMode="decimal"
      disabled={isLocked}
      placeholder={optional ? `Balanza: ${formatCurrency(purchasesFromBalance)}` : undefined}
      value={value}
      onChange={(e) => {
        setAmount(sanitizeDecimalInput(e.target.value, 4));
        setIsDirty(true);
        setConfirmPoliza(false);
      }}
      onBlur={() => {
        if (optional && !value.trim()) return;
        setAmount(fromCents(toCents(parseNonNegativeFloat(value))).toFixed(2));
      }}
      className="font-mono tabular-nums text-right"
    />
  );

  return (
    <div className={c151}>
      <FormField
        label="Método de Registro"
        htmlFor="inv-method"
        hint={
          method === 'PERPETUO'
            ? 'Las compras entran a Almacén (115); la póliza carga Costo de Ventas (501) con abono a 115.'
            : 'Traspasa Inv. Inicial y reconoce Inv. Final entre 115 y 501 sin duplicar compras.'
        }
      >
        <Select
          id="inv-method"
          value={method}
          disabled={isLocked}
          onChange={(e) => handleMethodChange(e.target.value as InventoryMethod)}
          className="font-semibold"
        >
          <option value="ANALITICO">Analítico / Pormenorizado</option>
          <option value="PERPETUO">Inventarios Perpetuos</option>
        </Select>
      </FormField>

      <FormField label="Inventario Inicial ($)" htmlFor="inv-initial">
        {amountInput('inv-initial', initialInput, setInitialInput)}
      </FormField>

      <FormField
        label={method === 'PERPETUO' ? 'Entradas Almacén ($)' : 'Compras Netas ($)'}
        htmlFor="inv-purchases"
        labelExtra={
          hasOverride ? (
            <button
              type="button"
              disabled={isLocked}
              title={lockReason ?? `Restaurar ${method === 'PERPETUO' ? 'entradas de almacén' : 'compras netas'} desde la balanza`}
              onClick={() => { setPurchasesInput(''); setIsDirty(true); setConfirmPoliza(false); }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" /> Balanza ({formatCurrency(purchasesFromBalance)})
            </button>
          ) : undefined
        }
      >
        {amountInput('inv-purchases', purchasesInput, setPurchasesInput, true)}
      </FormField>

      <FormField label="Inventario Final ($)" htmlFor="inv-final">
        {amountInput('inv-final', finalInput, setFinalInput)}
      </FormField>
    </div>
  );
}
