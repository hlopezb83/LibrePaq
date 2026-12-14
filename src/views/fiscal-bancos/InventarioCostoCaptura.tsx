import { RotateCcw } from 'lucide-react';
import { FormField, Input, Select } from '../../components/ui';
import { sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { InventoryMethod } from '../../shared/types/cost-of-sales.types';
import { parseNonNeg } from './useInventarioCosto';
import type { usePanelInventario } from './InventarioCostoTab';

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
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
        <Input
          id="inv-initial"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          value={initialInput}
          onChange={(e) => { setInitialInput(sanitizeDecimalInput(e.target.value, 4)); setIsDirty(true); setConfirmPoliza(false); }}
          onBlur={() => setInitialInput(fromCents(toCents(parseNonNeg(initialInput))).toFixed(2))}
          className="font-mono tabular-nums text-right"
        />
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
        <Input
          id="inv-purchases"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          placeholder={`Balanza: ${formatCurrency(purchasesFromBalance)}`}
          value={purchasesInput}
          onChange={(e) => { setPurchasesInput(sanitizeDecimalInput(e.target.value, 4)); setIsDirty(true); setConfirmPoliza(false); }}
          onBlur={() => { if (purchasesInput.trim()) setPurchasesInput(fromCents(toCents(parseNonNeg(purchasesInput))).toFixed(2)); }}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="Inventario Final ($)" htmlFor="inv-final">
        <Input
          id="inv-final"
          type="text"
          inputMode="decimal"
          disabled={isLocked}
          value={finalInput}
          onChange={(e) => { setFinalInput(sanitizeDecimalInput(e.target.value, 4)); setIsDirty(true); setConfirmPoliza(false); }}
          onBlur={() => setFinalInput(fromCents(toCents(parseNonNeg(finalInput))).toFixed(2))}
          className="font-mono tabular-nums text-right"
        />
      </FormField>
    </div>
  );
}
