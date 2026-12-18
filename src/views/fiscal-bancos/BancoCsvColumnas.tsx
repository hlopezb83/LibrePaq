import { FileSpreadsheet, Upload } from 'lucide-react';
import { AlertBanner, Button, FormField, ModalShell, SegmentedControl, Select, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { BANK_CSV_PRESETS, type BankCsvAmountMode } from '../../shared/csv-bank-mapper';
import type { useVistaCsvBanco } from './BankCsvMapperModal';

export function BancoCsvColumnas(estado: ReturnType<typeof useVistaCsvBanco>) {
  const {
    isOpen, fileName, isSubmitting, onClose, onConfirmImport, dialogRef, mapping, setMapping,
    mappingError, mappedRows, skippedCount, previewRows, columnOptions, handlePresetChange, updateCol
  } = estado;

  const colSelects: ReadonlyArray<{
    id: string;
    label: string;
    field: 'fechaCol' | 'descripcionCol' | 'referenciaCol' | 'cargoCol' | 'abonoCol' | 'montoCol';
    required?: boolean;
    allowEmpty?: boolean;
    visible: boolean;
  }> = [
    { id: 'csv-map-fecha', label: 'Columna Fecha', field: 'fechaCol', required: true, visible: true },
    { id: 'csv-map-desc', label: 'Columna Descripción', field: 'descripcionCol', required: true, visible: true },
    { id: 'csv-map-ref', label: 'Columna Referencia (opcional)', field: 'referenciaCol', allowEmpty: true, visible: true },
    { id: 'csv-map-cargo', label: 'Columna Cargo / Retiro', field: 'cargoCol', allowEmpty: true, visible: mapping.amountMode === 'SPLIT' },
    { id: 'csv-map-abono', label: 'Columna Abono / Depósito', field: 'abonoCol', allowEmpty: true, visible: mapping.amountMode === 'SPLIT' },
    { id: 'csv-map-monto', label: 'Columna Monto con signo (+/-)', field: 'montoCol', required: true, allowEmpty: true, visible: mapping.amountMode === 'SIGNED' }
  ];

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onClose}
      busy={isSubmitting}
      usePortal
      maxWidth="4xl"
      titleId="bank-csv-mapper-title"
      closeLabel="Cerrar mapeador de CSV bancario"
      icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Mapear Columnas de Estado de Cuenta CSV"
      subtitle={fileName ? `Archivo: ${fileName}` : 'Verifica las columnas antes de importar movimientos'}
      footerJustify="between"
      footer={
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge tone="emerald" dot>
              {mappedRows.length} válidos
            </StatusBadge>
            {skippedCount > 0 && (
              <StatusBadge tone="amber" dot>
                {skippedCount} omitidos
              </StatusBadge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              loading={isSubmitting}
              disabled={mappedRows.length === 0 || isSubmitting}
              leftIcon={<Upload className="w-4 h-4" aria-hidden="true" />}
              onClick={() => void onConfirmImport(mappedRows)}
            >
              Importar {mappedRows.length} movimientos
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Plantillas de banco">
            {BANK_CSV_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={mapping.preset === p.id ? 'primary' : 'secondary'}
                onClick={() => handlePresetChange(p.id)}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <SegmentedControl<BankCsvAmountMode>
            ariaLabel="Modo de importes bancarios"
            value={mapping.amountMode}
            onChange={(mode) => setMapping((prev) => ({ ...prev, amountMode: mode }))}
            options={[
              { id: 'SPLIT', label: 'Cargo / Abono' },
              { id: 'SIGNED', label: 'Monto con signo' }
            ]}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {colSelects.filter((c) => c.visible).map((c) => (
            <FormField key={c.id} label={c.label} htmlFor={c.id} required={c.required}>
              <Select id={c.id} value={String(mapping[c.field])} onChange={(e) => updateCol(c.field, e.target.value)}>
                {c.allowEmpty && <option value="-1">— Sin columna —</option>}
                {columnOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </Select>
            </FormField>
          ))}
        </div>

        {mappingError && <p role="alert">{mappingError}</p>}
        {!mappingError && mappedRows.length === 0 && (
          <AlertBanner tone="warning" title="Sin movimientos válidos">
            Ajusta las columnas de fecha e importe o cambia entre <strong>Cargo / Abono</strong> y{' '}
            <strong>Monto con signo</strong>.
          </AlertBanner>
        )}

        <TableShell
          caption="Vista previa de los primeros 5 movimientos mapeados"
          stickyHeader
          isEmpty={previewRows.length === 0}
          emptyTitle="Sin filas para previsualizar"
          emptyDescription="Selecciona las columnas correctas para previsualizar los movimientos."
        >
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              <th scope="col" className="py-2 px-3 whitespace-nowrap">Fecha</th>
              <th scope="col" className="py-2 px-3 whitespace-nowrap">Referencia</th>
              <th scope="col" className="py-2 px-3">Descripción</th>
              <th scope="col" className="py-2 px-3 text-right whitespace-nowrap">Cargo</th>
              <th scope="col" className="py-2 px-3 text-right whitespace-nowrap">Abono</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {previewRows.map((row, idx) => (
              <tr key={`${row.fecha}-${idx}`} className="hover:bg-slate-50/80">
                <td className="py-1.5 px-3 font-mono tabular-nums whitespace-nowrap">{row.fecha}</td>
                <td className="py-1.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                  {row.referencia || '—'}
                </td>
                <td className="py-1.5 px-3 text-slate-800 max-w-[260px] truncate">{row.descripcion}</td>
                <td className="py-1.5 px-3 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                  {row.cargo > 0 ? formatCurrency(row.cargo) : '—'}
                </td>
                <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                  {row.abono > 0 ? formatCurrency(row.abono) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      </div>
    </ModalShell>
  );
}
