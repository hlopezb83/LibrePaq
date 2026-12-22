import { pilot2027 } from '../../shared/pilot2027';
import { FormField, Input, Select } from '../../components/ui';
import type { ForeignNoCfdiMode } from '../../shared/cfdi-xml-foreign';
import { FOREIGN_COUNTRIES } from './cfdiSimulatorHelpers';
import type { useComprobanteExtranjero } from './CfdiSimulatorModal';

const MODE_OPTIONS: ReadonlyArray<{ value: ForeignNoCfdiMode; title: string; desc: string }> = [
  { value: 'EXTRANJERO', title: 'Comprobante Extranjero', desc: 'Factura del exterior · DIOT Tipo 05 (sin UUID SAT)' },
  { value: 'GASTO_SIN_CFDI', title: 'Gasto Sin CFDI (Nacional)', desc: 'Ticket, vale o caja chica en MXN sin factura fiscal' }
];

type Estado = ReturnType<typeof useComprobanteExtranjero>;

type Props = {
  estado: Estado;
};

export function ComprobanteExtranjeroCaptura({
  estado
}: Props) {
  const {
    mode, handleModeChange, numFactExt, setNumFactExt, taxId, setTaxId, country, setCountry,
    counterpartyName, setCounterpartyName, concepto, setConcepto, metodoPago, setMetodoPago,
    fecha, setFecha, fieldErrors, derivedPeriod, isForeign, activePeriodLabel
  } = estado;
  return (
    <>
      <fieldset>
        <legend className="sr-only">Tipo de Registro</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {MODE_OPTIONS.map((opt) => {
            const selected = mode === opt.value;
            return (
              <label
                key={opt.value}
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-blue-600/30 ${
                  selected ? 'border-blue-600 bg-blue-50/70 text-slate-900' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="foreign-mode"
                  value={opt.value}
                  checked={selected}
                  onChange={() => handleModeChange(opt.value)}
                  className="mt-0.5 accent-blue-700"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-bold leading-tight">{opt.title}</span>
                  <span className="block text-[11px] text-slate-600 mt-0.5">{opt.desc}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
        <FormField
          label="Folio / Número de Comprobante"
          htmlFor="foreign-folio"
          required
          error={fieldErrors.numFactExt}
          className="sm:col-span-4"
        >
          <Input
            id="foreign-folio"
            name="numFactExt"
            type="text"
            required
            value={numFactExt}
            onChange={(e) => setNumFactExt(e.target.value)}
            placeholder={isForeign ? 'Ej. INV-2026-1042' : 'Ej. VALE-001'}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={fieldErrors.numFactExt ? 'true' : 'false'}
            aria-describedby={fieldErrors.numFactExt ? 'foreign-folio-error' : undefined}
            className="font-mono"
          />
        </FormField>

        <FormField
          label="Fecha"
          htmlFor="foreign-fecha"
          required
          error={fieldErrors.fecha}
          hint={derivedPeriod.isDifferentFromActive ? `Se registrará en ${derivedPeriod.label} (activo: ${activePeriodLabel}).` : undefined}
          className="sm:col-span-4"
        >
          <Input
            id="foreign-fecha"
            name="fecha"
            type="date"
            required
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            aria-invalid={fieldErrors.fecha ? 'true' : 'false'}
            aria-describedby={fieldErrors.fecha ? 'foreign-fecha-error' : derivedPeriod.isDifferentFromActive ? 'foreign-fecha-hint' : undefined}
            className="font-mono"
          />
        </FormField>

        <FormField label="Método de Pago" htmlFor="foreign-metodo" className="sm:col-span-4">
          <Select id="foreign-metodo" name="metodoPago" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value as 'PUE' | 'PPD')}>
            <option value="PUE">PUE - Pagado de Contado</option>
            <option value="PPD">PPD - Crédito / Por Pagar</option>
          </Select>
        </FormField>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
        <FormField
          label={isForeign ? 'Proveedor / Emisor Extranjero' : 'Proveedor / Establecimiento'}
          htmlFor="foreign-nombre"
          required
          error={fieldErrors.counterpartyName}
          className={isForeign ? 'sm:col-span-6' : 'sm:col-span-8'}
        >
          <Input
            id="foreign-nombre"
            name="counterpartyName"
            type="text"
            required
            value={counterpartyName}
            onChange={(e) => setCounterpartyName(e.target.value)}
            placeholder={isForeign ? 'Nombre o razón social del proveedor extranjero' : 'Nombre del proveedor o caja chica'}
            aria-invalid={fieldErrors.counterpartyName ? 'true' : 'false'}
            aria-describedby={fieldErrors.counterpartyName ? 'foreign-nombre-error' : undefined}
          />
        </FormField>

        {isForeign && (
          <FormField label="País (ISO-3)" htmlFor="foreign-country" required className="sm:col-span-3">
            <Select id="foreign-country" name="country" value={country} onChange={(e) => setCountry(e.target.value)}>
              {pilot2027 && <option value="">Seleccionar país</option>}
              {FOREIGN_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </Select>
          </FormField>
        )}

        <FormField
          label={isForeign ? 'Tax ID / ID Fiscal' : 'Referencia / RFC'}
          htmlFor="foreign-taxid"
          required={isForeign}
          error={fieldErrors.taxId}
          className={isForeign ? 'sm:col-span-3' : 'sm:col-span-4'}
        >
          <Input
            id="foreign-taxid"
            name="taxId"
            type="text"
            required={isForeign}
            value={taxId}
            onChange={(e) => setTaxId(e.target.value.toUpperCase())}
            placeholder={isForeign ? 'Ej. US-91-2345678' : 'Opcional (RFC o folio)'}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={fieldErrors.taxId ? 'true' : 'false'}
            aria-describedby={fieldErrors.taxId ? 'foreign-taxid-error' : undefined}
            className="font-mono uppercase"
          />
        </FormField>

        <FormField label="Concepto de Operación" htmlFor="foreign-concepto" required error={fieldErrors.concepto} className="sm:col-span-12">
          <Input
            id="foreign-concepto"
            name="concepto"
            type="text"
            required
            value={concepto}
            onChange={(e) => setConcepto(e.target.value)}
            placeholder="Descripción del bien o servicio adquirido"
            aria-invalid={fieldErrors.concepto ? 'true' : 'false'}
            aria-describedby={fieldErrors.concepto ? 'foreign-concepto-error' : undefined}
          />
        </FormField>
      </div>
    </>
  );
}
