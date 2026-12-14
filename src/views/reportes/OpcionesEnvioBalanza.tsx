import { Checkbox, FormField, Input, Select } from '../../components/ui';
import type { Anexo24UiOptions } from './Anexo24OptionsBar';

export function OpcionesEnvioBalanza({ options, onChange }: {
  options: Anexo24UiOptions; onChange: (value: Anexo24UiOptions) => void;
}) {
  const missingFechaMod = !options.fechaModBal.trim();
  return (
    <div className="flex flex-wrap items-start gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <FormField label="Tipo de Envío (SAT)" htmlFor="anexo24-tipo-envio">
        <Select
          id="anexo24-tipo-envio"
          size="sm"
          value={options.tipoEnvio}
          onChange={(e) =>
            onChange({ ...options, tipoEnvio: e.target.value === 'C' ? 'C' : 'N' })
          }
          className="font-semibold text-slate-800"
        >
          <option value="N">N — Normal (BN.xml)</option>
          <option value="C">C — Complementaria (BC.xml)</option>
        </Select>
      </FormField>

      {options.tipoEnvio === 'C' && (
        <FormField
          label="Fecha de Modificación de Balanza"
          htmlFor="anexo24-fecha-mod-bal"
          required
          error={missingFechaMod ? 'Fecha de modificación requerida para envío Complementario (C).' : undefined}
        >
          <Input
            id="anexo24-fecha-mod-bal"
            size="sm"
            type="date"
            required
            aria-invalid={missingFechaMod || undefined}
            value={options.fechaModBal}
            onChange={(e) => onChange({ ...options, fechaModBal: e.target.value })}
            className={`font-mono ${missingFechaMod ? 'border-red-500' : ''}`}
          />
        </FormField>
      )}

      <FormField label="Nivel en Balanza XML" htmlFor="anexo24-balanza-level">
        <Select
          id="anexo24-balanza-level"
          size="sm"
          value={options.balanzaLevel ?? 'ALL'}
          onChange={(e) =>
            onChange({ ...options, balanzaLevel: e.target.value === 'N2' ? 'N2' : 'ALL' })
          }
          className="font-semibold text-slate-800"
        >
          <option value="ALL">Todas las cuentas (N1–N3)</option>
          <option value="N2">Solo Subcuentas (Hasta N2)</option>
        </Select>
      </FormField>

      <Checkbox
        id="anexo24-omit-zero"
        checked={Boolean(options.omitZeroAccounts)}
        onChange={(checked) => onChange({ ...options, omitZeroAccounts: checked })}
        containerClassName="items-center! self-end pb-1.5"
        label={<span className="whitespace-nowrap">Omitir cuentas en $0.00</span>}
      />
    </div>
  );
}
