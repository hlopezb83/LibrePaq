import { Wand2 } from 'lucide-react';
import { Button, Kbd, Select } from '../../components/ui';
import type { useEncabezadoEditor } from './PolizaEditorHeader';
import { c25 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useEncabezadoEditor>;

type Props = {
  estado: Estado;
};

export function PlantillasRapidas({
  estado
}: Props) {
  const {
    editingPolizaId, isPeriodLocked, applyQuickTemplate, polizaTemplates, applySavedTemplate
  } = estado;
  return (
    <>
      {!editingPolizaId && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 w-full min-w-0 max-w-full">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Wand2 className={c25} aria-hidden="true" />
            Plantillas Rápidas:
          </span>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            <Button
              variant="secondary"
              size="sm"
              disabled={isPeriodLocked}
              onClick={() => applyQuickTemplate('GASTO_16')}
              title="Gasto general pagado con IVA acreditable 16% (Atajo: Alt+1)"
              className="py-1! text-[11px]!"
            >
              <span>1. Gasto 16% (Egreso)</span>
              <Kbd className="hidden sm:inline-flex ml-1 text-[11px]!">Alt+1</Kbd>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isPeriodLocked}
              onClick={() => applyQuickTemplate('VENTA_PPD')}
              title="Venta a crédito PPD con IVA trasladado no cobrado (Atajo: Alt+2)"
              className="py-1! text-[11px]!"
            >
              <span>2. Venta PPD 16% (Diario)</span>
              <Kbd className="hidden sm:inline-flex ml-1 text-[11px]!">Alt+2</Kbd>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isPeriodLocked}
              onClick={() => applyQuickTemplate('PAGO_IMPUESTOS')}
              title="Pago de impuestos federales ISR e IVA en bancos (Atajo: Alt+3)"
              className="py-1! text-[11px]!"
            >
              <span>3. Pago de Impuestos (Egreso)</span>
              <Kbd className="hidden sm:inline-flex ml-1 text-[11px]!">Alt+3</Kbd>
            </Button>
            {polizaTemplates.length > 0 && applySavedTemplate && (
              <Select
                size="sm"
                disabled={isPeriodLocked}
                containerClassName="w-full sm:w-auto"
                aria-label="Aplicar pre-póliza guardada"
                defaultValue=""
                onChange={(e) => {
                  const found = polizaTemplates.find((t) => t.id === e.target.value);
                  if (found) {
                    applySavedTemplate(found);
                    e.target.value = '';
                  }
                }}
                className="py-1! text-[11px]! font-semibold bg-blue-50! text-blue-900! border-blue-200!"
              >
                <option value="">Aplicar pre-póliza ({polizaTemplates.length})...</option>
                {polizaTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.tipo})
                  </option>
                ))}
              </Select>
            )}
          </div>
        </div>
      )}
    </>
  );
}
