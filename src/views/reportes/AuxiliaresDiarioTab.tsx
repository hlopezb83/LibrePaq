import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, BookText, Download, FileSpreadsheet, Loader2, Printer, RefreshCw } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { AlertBanner, Button, Checkbox, ClearFiltersButton, EmptyState, FormField, Input, SectionCard, Select, TabBar, type TabBarItem } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import { MESES_SAT } from '../../shared/sat-constants';
import type { AccountWithBalance, Company } from '../../shared/types';
import {
  buildAuxiliarAccountBlocks,
  exportAuxiliaresRangeXlsx,
  exportDiarioGeneralXlsx,
  printDiarioOrAuxiliarReport
} from './auxiliaresDiarioExport';
import { AuxiliaresAccountBlocks, DiarioGeneralTable } from './AuxiliaresDiarioTables';

interface AuxiliaresDiarioTabProps {
  company: Company;
  ejercicio: number;
  periodo: number;
  trialBalance: AccountWithBalance[];
  onSelectAccount: (accountId: string) => void;
}

const BOOK_MODES: ReadonlyArray<TabBarItem<'DIARIO' | 'AUXILIAR'>> = [
  { id: 'DIARIO', label: 'Diario General', icon: <BookText className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'AUXILIAR', label: 'Auxiliar por Rango de Cuentas', icon: <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> }
];

export function AuxiliaresDiarioTab({
  company,
  ejercicio,
  periodo,
  trialBalance,
  onSelectAccount
}: AuxiliaresDiarioTabProps) {
  const toast = useToast();
  const affectableAccounts = useMemo(
    () => [...trialBalance].filter((a) => a.isAffectable).sort((a, b) => a.code.localeCompare(b.code)),
    [trialBalance]
  );

  const [mode, setMode] = useState<'DIARIO' | 'AUXILIAR'>('DIARIO');
  const [periodFrom, setPeriodFrom] = useState<number>(periodo || 1);
  const [periodTo, setPeriodTo] = useState<number>(periodo || 1);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [codeFrom, setCodeFrom] = useState<string>(() => affectableAccounts[0]?.code ?? '101-01-001');
  const [codeTo, setCodeTo] = useState<string>(
    () => affectableAccounts[affectableAccounts.length - 1]?.code ?? '801-01-002'
  );
  const [onlyWithActivity, setOnlyWithActivity] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    const p = periodo || 1;
    setPeriodFrom(p);
    setPeriodTo(p);
    setDateFrom('');
    setDateTo('');
  }, [company.id, ejercicio, periodo]);

  useEffect(() => {
    const firstCode = affectableAccounts[0]?.code;
    const lastCode = affectableAccounts[affectableAccounts.length - 1]?.code;
    if (firstCode && !affectableAccounts.some((a) => a.code === codeFrom)) {
      setCodeFrom(firstCode);
    }
    if (lastCode && !affectableAccounts.some((a) => a.code === codeTo)) {
      setCodeTo(lastCode);
    }
  }, [company.id, affectableAccounts, codeFrom, codeTo]);

  const effectiveFrom = Math.min(periodFrom, periodTo);
  const effectiveTo = Math.max(periodFrom, periodTo);

  const reportsQuery = useQuery({
    queryKey: queryKeys.reports(company.id, ejercicio, effectiveFrom),
    queryFn: () => apiClient.getReports(company.id, ejercicio, effectiveFrom),
    enabled: Boolean(company.id)
  });
  const polizasQuery = useQuery({
    queryKey: queryKeys.polizas(company.id, ejercicio, 'ALL'),
    queryFn: () => apiClient.getPolizas(company.id, ejercicio, 'ALL'),
    enabled: Boolean(company.id)
  });
  const isLoading = reportsQuery.isLoading || polizasQuery.isLoading;
  const isError = reportsQuery.isError || polizasQuery.isError;
  const error = reportsQuery.error ?? polizasQuery.error;
  const refetch = () => Promise.all([reportsQuery.refetch(), polizasQuery.refetch()]);

  const isDateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const rawPolizas = useMemo(() => {
    return (polizasQuery.data ?? [])
      .filter((p) => p.periodo >= effectiveFrom && p.periodo <= effectiveTo)
      .sort(
        (a, b) =>
          a.periodo - b.periodo ||
          a.fecha.localeCompare(b.fecha) ||
          a.folio - b.folio ||
          a.id.localeCompare(b.id)
      );
  }, [polizasQuery.data, effectiveFrom, effectiveTo]);
  const polizas = useMemo(() => {
    if (isDateRangeInvalid) return [];
    if (!dateFrom && !dateTo) return rawPolizas;
    return rawPolizas.filter((p) => {
      const f = p.fecha.slice(0, 10);
      if (dateFrom && f < dateFrom) return false;
      if (dateTo && f > dateTo) return false;
      return true;
    });
  }, [rawPolizas, dateFrom, dateTo, isDateRangeInvalid]);
  const startAccounts = reportsQuery.data?.trialBalance ?? trialBalance;

  const diarioTotals = useMemo(
    () => ({
      cargos: fromCents(sumCents(polizas.map((p) => p.totalCargos))),
      abonos: fromCents(sumCents(polizas.map((p) => p.totalAbonos)))
    }),
    [polizas]
  );

  const auxiliarBlocks = useMemo(
    () =>
      isDateRangeInvalid
        ? []
        : buildAuxiliarAccountBlocks({
            accountsStart: startAccounts,
            polizas: rawPolizas,
            codeFrom,
            codeTo,
            onlyWithActivity,
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined
          }),
    [startAccounts, rawPolizas, codeFrom, codeTo, onlyWithActivity, dateFrom, dateTo, isDateRangeInvalid]
  );

  const accountFromId = useMemo(
    () => affectableAccounts.find((a) => a.code === codeFrom)?.id ?? '',
    [affectableAccounts, codeFrom]
  );
  const accountToId = useMemo(
    () => affectableAccounts.find((a) => a.code === codeTo)?.id ?? '',
    [affectableAccounts, codeTo]
  );

  const hasContent = mode === 'DIARIO' ? polizas.length > 0 : auxiliarBlocks.length > 0;
  const emptyExportTitle =
    mode === 'DIARIO'
      ? 'No hay pólizas en el rango seleccionado para exportar'
      : 'No hay movimientos auxiliares en el rango seleccionado para exportar';

  const handleExportXlsx = async () => {
    if (!hasContent) return;
    setIsExporting(true);
    try {
      const optDates = { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined };
      if (mode === 'DIARIO') {
        await exportDiarioGeneralXlsx({ company, ejercicio, periodFrom: effectiveFrom, periodTo: effectiveTo, ...optDates, polizas });
      } else {
        await exportAuxiliaresRangeXlsx({ company, ejercicio, periodFrom: effectiveFrom, periodTo: effectiveTo, ...optDates, blocks: auxiliarBlocks });
      }
      toast.success('Archivo Excel (.XLSX) descargado');
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar a Excel (.XLSX)'));
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrint = () => {
    if (!hasContent) return;
    const ok = printDiarioOrAuxiliarReport({
      mode,
      company,
      ejercicio,
      effectiveFrom,
      effectiveTo,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      codeFrom,
      codeTo,
      polizas,
      diarioTotals,
      auxiliarBlocks
    });
    if (!ok) toast.error('Permite ventanas emergentes para imprimir.');
  };

  return (
    <div className="space-y-4">
      <SectionCard as="div" className="p-4! no-print" bodyClassName="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabBar
            mode="group"
            tabs={BOOK_MODES}
            activeId={mode}
            onSelect={setMode}
            idPrefix="aux-mode-"
            ariaLabel="Modo de libro contable"
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="export"
              size="sm"
              loading={isExporting}
              disabled={isLoading || !hasContent}
              title={!hasContent ? emptyExportTitle : 'Exportar reporte a Excel (.xlsx)'}
              onClick={() => void handleExportXlsx()}
              leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Excel (.XLSX)
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isLoading || !hasContent}
              title={!hasContent ? emptyExportTitle : 'Imprimir o guardar como PDF'}
              onClick={handlePrint}
              leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Imprimir / PDF
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200 items-end">
          <FormField label="Periodo Desde" htmlFor="aux-period-from">
            <Select id="aux-period-from" size="sm" value={periodFrom} onChange={(e) => { const v = Number(e.target.value); setPeriodFrom(v); if (v > periodTo) setPeriodTo(v); }} className="font-mono tabular-nums">
              {MESES_SAT.map((m) => (
                <option key={m.periodo} value={m.periodo}>P{String(m.periodo).padStart(2, '0')} - {m.nombre}</option>
              ))}
            </Select>
          </FormField>

          <FormField label="Periodo Hasta" htmlFor="aux-period-to">
            <Select id="aux-period-to" size="sm" value={periodTo} onChange={(e) => { const v = Number(e.target.value); setPeriodTo(v); if (v < periodFrom) setPeriodFrom(v); }} className="font-mono tabular-nums">
              {MESES_SAT.map((m) => (
                <option key={m.periodo} value={m.periodo}>P{String(m.periodo).padStart(2, '0')} - {m.nombre}</option>
              ))}
            </Select>
          </FormField>

          <FormField label="Fecha Desde (Opcional)" htmlFor="aux-date-from">
            <Input
              id="aux-date-from" size="sm" type="date" value={dateFrom}
              aria-invalid={isDateRangeInvalid ? 'true' : 'false'}
              aria-describedby={isDateRangeInvalid ? 'aux-date-range-error' : undefined}
              onChange={(e) => setDateFrom(e.target.value)}
              className={`font-mono tabular-nums ${isDateRangeInvalid ? 'border-red-600!' : ''}`}
            />
          </FormField>

          <FormField label="Fecha Hasta (Opcional)" htmlFor="aux-date-to">
            <div className="flex items-center gap-1.5">
              <Input
                id="aux-date-to" size="sm" type="date" value={dateTo}
                aria-invalid={isDateRangeInvalid ? 'true' : 'false'}
                aria-describedby={isDateRangeInvalid ? 'aux-date-range-error' : undefined}
                onChange={(e) => setDateTo(e.target.value)}
                className={`font-mono tabular-nums ${isDateRangeInvalid ? 'border-red-600!' : ''}`}
              />
              {(dateFrom || dateTo) && <ClearFiltersButton label="Limpiar" onClick={() => { setDateFrom(''); setDateTo(''); }} />}
            </div>
          </FormField>

          {mode === 'AUXILIAR' && (
            <>
              <FormField htmlFor="aux-cuenta-desde" label="Cuenta Desde">
                <AccountPickerCombobox
                  id="aux-cuenta-desde"
                  accounts={affectableAccounts}
                  value={accountFromId}
                  onChange={(accountId) => { const f = affectableAccounts.find((a) => a.id === accountId); if (f) setCodeFrom(f.code); }}
                  ariaLabel="Cuenta Desde"
                  placeholder="Buscar cuenta inicial..."
                />
              </FormField>
              <FormField htmlFor="aux-cuenta-hasta" label="Cuenta Hasta">
                <AccountPickerCombobox
                  id="aux-cuenta-hasta"
                  accounts={affectableAccounts}
                  value={accountToId}
                  onChange={(accountId) => { const f = affectableAccounts.find((a) => a.id === accountId); if (f) setCodeTo(f.code); }}
                  ariaLabel="Cuenta Hasta"
                  placeholder="Buscar cuenta final..."
                />
              </FormField>
              <Checkbox
                id="aux-only-activity"
                checked={onlyWithActivity}
                onChange={setOnlyWithActivity}
                containerClassName="sm:col-span-2 items-center! pb-1.5"
                label="Solo cuentas con saldo o movimiento"
              />
            </>
          )}
        </div>

        {isDateRangeInvalid && (
          <div id="aux-date-range-error">
            <AlertBanner
              tone="danger"
              liveMode="alert"
              action={
                <Button variant="secondary" size="sm" onClick={() => { setDateFrom(dateTo); setDateTo(dateFrom); }}>
                  Invertir fechas
                </Button>
              }
            >
              La fecha inicial ({dateFrom}) no puede ser posterior a la fecha final ({dateTo}).
            </AlertBanner>
          </div>
        )}
      </SectionCard>

      {isError ? (
        <div role="alert">
          <EmptyState
            variant="card"
            tone="red"
            icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
            title="Error al consultar Diario General y Auxiliares"
            description={toFriendlyErrorMessage(error, 'Error de conexión con el servidor contable.')}
            actions={<Button variant="primary" size="sm" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>Reintentar</Button>}
          />
        </div>
      ) : isLoading ? (
        <SectionCard as="div" className="p-10! text-center">
          <div role="status" aria-live="polite" aria-busy="true" className="text-xs text-slate-600 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
            <span>Generando reporte contable del rango seleccionado...</span>
          </div>
        </SectionCard>
      ) : mode === 'DIARIO' ? (
        <DiarioGeneralTable polizas={polizas} diarioTotals={diarioTotals} onSelectAccount={onSelectAccount} />
      ) : (
        <AuxiliaresAccountBlocks auxiliarBlocks={auxiliarBlocks} onSelectAccount={onSelectAccount} />
      )}
    </div>
  );
}
