import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Lock, Upload } from 'lucide-react';
import { AlertBanner, Button, EmptyState, ModalShell, StatusBadge, TableShell } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { downloadCsvFile, formatCurrency } from '../../lib/formatters';
import type { Account } from '../../shared/types';
import { buildPolizaImportPreview, type PolizaImportPreview } from './polizaImportParser';

interface PolizaImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currentYear: number;
  affectableAccounts: Account[];
  isReadOnlyClient: boolean;
}

interface RawImportSource {
  fileName: string;
  textContent?: string;
  arrayBuffer?: ArrayBuffer;
}

export function PolizaImportModal({
  isOpen,
  onClose,
  companyId,
  currentYear,
  affectableAccounts,
  isReadOnlyClient
}: PolizaImportModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const queryClient = useQueryClient();

  const [fileName, setFileName] = useState('');
  const [rawSource, setRawSource] = useState<RawImportSource | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const yearsToCheck = useMemo(() => {
    const years = new Set<number>([currentYear]);
    if (rawSource) {
      const basePreview = buildPolizaImportPreview({
        ...rawSource,
        affectableAccounts,
        lockedPeriods: new Set()
      });
      for (const p of basePreview.polizas) {
        if (p.ejercicio >= 2000 && p.ejercicio <= 2100) years.add(p.ejercicio);
      }
    }
    return Array.from(years).sort((a, b) => a - b);
  }, [rawSource, affectableAccounts, currentYear]);

  const { data: lockChecks = [] } = useQuery({
    queryKey: ['period-locks-import', companyId, yearsToCheck.join(',')],
    queryFn: () =>
      Promise.all(
        yearsToCheck.flatMap((year) =>
          Array.from({ length: 13 }, (_, idx) =>
            apiClient.getPeriodLock(companyId, year, idx + 1).catch(() => null)
          )
        )
      ),
    enabled: isOpen && Boolean(companyId)
  });

  const lockedPeriods = useMemo(() => {
    const set = new Set<string>();
    for (const row of lockChecks) {
      if (row?.isLocked) set.add(`${row.ejercicio}:${row.periodo}`);
    }
    return set;
  }, [lockChecks]);

  const preview = useMemo<PolizaImportPreview | null>(() => {
    if (!rawSource) return null;
    return buildPolizaImportPreview({
      ...rawSource,
      affectableAccounts,
      lockedPeriods
    });
  }, [rawSource, affectableAccounts, lockedPeriods]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const lower = file.name.toLowerCase();
    const buffer = await file.arrayBuffer();
    if (lower.endsWith('.xlsx')) {
      setRawSource({ fileName: file.name, arrayBuffer: buffer });
    } else {
      let text = new TextDecoder('utf-8').decode(buffer);
      if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buffer);
      setRawSource({ fileName: file.name, textContent: text });
    }
    e.target.value = '';
  };

  const handleImportValid = async () => {
    if (!preview || preview.validCount === 0 || isImporting || isReadOnlyClient) return;
    setIsImporting(true);
    let createdCount = 0;
    const failedMessages: string[] = [];
    try {
      for (const pol of preview.polizas.filter((p) => p.canImport)) {
        try {
          await apiClient.createPoliza({
            companyId,
            tipo: pol.tipo,
            fecha: pol.fecha,
            periodo: pol.periodo,
            concepto: pol.concepto,
            origin: 'MANUAL',
            movements: pol.movements.map((m) => ({
              accountId: m.accountId,
              referencia: m.referencia,
              concepto: m.concepto,
              cargo: m.cargo,
              abono: m.abono,
              cfdiUuid: m.cfdiUuid
            }))
          });
          createdCount += 1;
        } catch (err) {
          failedMessages.push(`${pol.fecha} ${pol.concepto}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      invalidateAccountingQueries(queryClient, ['polizas', 'accounts', 'reports', 'dashboard', 'auxiliares-diario']);
      if (createdCount > 0) {
        toast.success(`${createdCount} póliza(s) importada(s) correctamente`);
      }
      if (failedMessages.length > 0) {
        toast.error('Algunas pólizas no se pudieron importar', failedMessages[0]!);
      } else if (createdCount > 0) {
        setRawSource(null);
        setFileName('');
        onClose();
      }
    } finally {
      setIsImporting(false);
    }
  };

  const importDisabledReason = isImporting
    ? 'Importación en curso...'
    : isReadOnlyClient
      ? 'Modo solo lectura: no es posible importar pólizas'
      : !preview
        ? 'Selecciona primero un archivo CSV, XLSX o TXT para previsualizar'
        : preview.validCount === 0
          ? 'No hay pólizas válidas para importar'
          : undefined;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onClose}
      usePortal
      busy={isImporting}
      maxWidth="5xl"
      titleId="poliza-import-modal-title"
      closeLabel="Cerrar importador de pólizas"
      icon={<Upload className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Importador de Pólizas (CSV / Excel .XLSX / CONTPAQi TXT)"
      subtitle="Vista previa con validación de partida doble, catálogo afectable y candados de periodo."
      bodyClassName="space-y-4 scrollable-panel text-xs"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isImporting}>Cancelar</Button>
          <Button
            variant="primary"
            loading={isImporting}
            disabled={isReadOnlyClient || isImporting || !preview || preview.validCount === 0}
            title={importDisabledReason}
            onClick={() => void handleImportValid()}
          >
            {isImporting ? 'Importando...' : `Importar ${preview?.validCount ?? 0} Póliza(s) Válida(s)`}
          </Button>
        </>
      }
    >
      {isReadOnlyClient && (
        <AlertBanner tone="info">Modo solo lectura: puedes previsualizar archivos pero no importar pólizas.</AlertBanner>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/70">
        <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-600 transition-colors">
          <Upload className="w-4 h-4" aria-hidden="true" />
          <span>{fileName ? `Archivo: ${fileName}` : 'Seleccionar CSV / XLSX / CONTPAQi TXT'}</span>
          <input type="file" accept=".csv,.xlsx,.txt" onChange={(e) => void handleFileChange(e)} className="sr-only" />
        </label>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={() =>
            downloadCsvFile(
              'plantilla_importar_polizas.csv',
              ['Fecha', 'Periodo', 'Tipo', 'Folio', 'Concepto Poliza', 'Cuenta', 'Referencia', 'Concepto Partida', 'Cargo', 'Abono', 'UUID'],
              [
                [`${currentYear}-01-15`, '1', 'EGRESO', '1', 'Pago servicios administrativos', affectableAccounts[0]?.code || '601-01-003', 'FAC-101', 'Honorarios', 1000, 0, ''],
                [`${currentYear}-01-15`, '1', 'EGRESO', '1', 'Pago servicios administrativos', affectableAccounts[1]?.code || '102-01-001', 'FAC-101', 'Salida banco', 0, 1000, '']
              ]
            )
          }
        >
          Descargar Plantilla CSV
        </Button>
      </div>

      {preview && preview.globalErrors.length > 0 && (
        <AlertBanner tone="danger">{preview.globalErrors.join(' · ')}</AlertBanner>
      )}

      {preview && preview.globalWarnings.length > 0 && (
        <AlertBanner tone="warning" title="Alertas de folios / fusión en el archivo">
          {preview.globalWarnings.join(' · ')}
        </AlertBanner>
      )}

      {preview && (
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="emerald">Válidas: {preview.validCount}</StatusBadge>
          {preview.lockedCount > 0 && <StatusBadge tone="red">Periodo bloqueado: {preview.lockedCount}</StatusBadge>}
          {preview.unbalancedCount > 0 && <StatusBadge tone="amber">Descuadradas: {preview.unbalancedCount}</StatusBadge>}
          {preview.accountErrorCount > 0 && <StatusBadge tone="red">Cuenta inválida: {preview.accountErrorCount}</StatusBadge>}
        </div>
      )}

      {!preview ? (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<Upload className="w-5 h-5" aria-hidden="true" />}
          title="Selecciona un archivo para previsualizar"
          description="Soporta CSV, Excel (.xlsx) y layout CONTPAQi TXT (registros P/M). Columna opcional Periodo (1..13; 13 = Ajuste/Cierre Anual) o indicador P13/CIERRE en el registro P."
        />
      ) : (
        <TableShell
          caption="Vista previa de pólizas detectadas en el archivo a importar"
          className="rounded-xl border border-slate-200"
          tableClassName="text-xs"
        >
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <th scope="col" className="py-2 px-3">Fecha</th>
              <th scope="col" className="py-2 px-3">Tipo</th>
              <th scope="col" className="py-2 px-3">Concepto</th>
              <th scope="col" className="py-2 px-3 text-right">Partidas</th>
              <th scope="col" className="py-2 px-3 text-right">Cargos</th>
              <th scope="col" className="py-2 px-3 text-right">Abonos</th>
              <th scope="col" className="py-2 px-3">Validación</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {preview.polizas.map((pol) => (
              <tr key={pol.key} className={pol.canImport ? '' : 'bg-red-50/40'}>
                <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">{pol.fecha}</td>
                <td className="py-2 px-3"><StatusBadge tone="slate" shape="tag">{pol.tipo}</StatusBadge></td>
                <td className="py-2 px-3 max-w-xs truncate">{pol.concepto}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{pol.movements.length}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{formatCurrency(pol.totalCargos)}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{formatCurrency(pol.totalAbonos)}</td>
                <td className="py-2 px-3 space-y-1">
                  {pol.canImport ? (
                    <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>Lista</StatusBadge>
                  ) : (
                    <StatusBadge
                      tone="red"
                      className="whitespace-normal! text-left"
                      icon={pol.isPeriodLocked ? <Lock className="w-3 h-3 shrink-0" aria-hidden="true" /> : <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />}
                    >
                      {pol.errors.join(' · ')}
                    </StatusBadge>
                  )}
                  {pol.warnings.length > 0 && (
                    <div className="text-[11px] font-semibold text-amber-800">{pol.warnings.join(' · ')}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </ModalShell>
  );
}
