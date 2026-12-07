import { useEffect, useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertBanner,
  Button,
  FormField,
  ModalShell,
  SegmentedControl,
  Select,
  StatusBadge,
  TableShell
} from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { formatCurrency, getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { decodeBankCsvBytes } from '../../shared/csv-bank-parser';
import {
  BANK_CSV_PRESETS,
  detectBankCsvMapping,
  mapBankCsvRows,
  parseRawBankCsv,
  type BankCsvAmountMode,
  type BankCsvColumnMapping,
  type BankCsvPresetId,
  type NormalizedBankCsvRow
} from '../../shared/csv-bank-mapper';

export interface BankCsvDraft {
  fileName: string;
  headers: string[];
  rows: string[][];
  initialMapping: BankCsvColumnMapping;
}

export function useBankCsvMapperState(params: {
  companyId: string;
  accountId: string;
  year?: number;
  period?: number;
  isWriteLocked: boolean;
}) {
  const { companyId, accountId, year, period, isWriteLocked } = params;
  const queryClient = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<BankCsvDraft | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const fallbackDate = getDefaultDateForPeriod(year, period);

  const openFile = async (file: File) => {
    if (!file || isWriteLocked) return;
    try {
      const text = decodeBankCsvBytes(new Uint8Array(await file.arrayBuffer()));
      const parsed = parseRawBankCsv(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        toast.error('No se detectaron filas válidas en el archivo CSV bancario.');
        return;
      }
      setDraft({
        fileName: file.name,
        headers: parsed.headers,
        rows: parsed.rows,
        initialMapping: detectBankCsvMapping(parsed.headers, parsed.rows)
      });
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo leer el archivo CSV bancario.'));
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void openFile(file);
  };

  const confirmImport = async (rows: NormalizedBankCsvRow[]) => {
    if (!companyId || !accountId || rows.length === 0 || isWriteLocked || isImporting) return;
    setIsImporting(true);
    try {
      await apiClient.addBankStatementLines({
        companyId,
        accountId,
        lines: rows.map((r) => ({
          fecha: r.fecha,
          referencia: r.referencia,
          descripcion: r.descripcion,
          cargoBanco: r.cargo,
          abonoBanco: r.abono
        }))
      });
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        companyId
      );
      toast.success(`Se importaron ${rows.length} movimientos bancarios desde CSV`);
      setDraft(null);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudieron importar los movimientos CSV.'));
    } finally {
      setIsImporting(false);
    }
  };

  return {
    draft,
    isImporting,
    fallbackDate,
    openFile,
    handleFileChange,
    closeModal: () => setDraft(null),
    confirmImport
  };
}

export interface BankCsvMapperModalProps {
  isOpen: boolean;
  fileName: string;
  headers: string[];
  rows: string[][];
  initialMapping: BankCsvColumnMapping;
  fallbackDate: string;
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirmImport: (rows: NormalizedBankCsvRow[]) => Promise<void> | void;
}

export function BankCsvMapperModal({
  isOpen,
  fileName,
  headers,
  rows,
  initialMapping,
  fallbackDate,
  isSubmitting = false,
  onClose,
  onConfirmImport
}: BankCsvMapperModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mapping, setMapping] = useState<BankCsvColumnMapping>(initialMapping);

  useEffect(() => {
    setMapping(initialMapping);
  }, [initialMapping, isOpen]);

  const mappedRows = useMemo(
    () => mapBankCsvRows(rows, mapping, fallbackDate),
    [rows, mapping, fallbackDate]
  );

  const skippedCount = Math.max(0, rows.length - mappedRows.length);
  const previewRows = mappedRows.slice(0, 5);

  const columnOptions = headers.map((h, idx) => ({
    value: String(idx),
    label: h ? `${idx + 1}. ${h}` : `Columna ${idx + 1}`
  }));

  const handlePresetChange = (preset: BankCsvPresetId) => {
    setMapping(detectBankCsvMapping(headers, rows, preset));
  };

  const updateCol = (field: 'fechaCol' | 'descripcionCol' | 'referenciaCol' | 'cargoCol' | 'abonoCol' | 'montoCol', val: string) => {
    const parsed = Number(val);
    setMapping((prev) => ({
      ...prev,
      [field]: Number.isFinite(parsed) ? parsed : -1
    }));
  };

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

        {mappedRows.length === 0 && (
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
