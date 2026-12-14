import { AlertCircle, BookText, Download, FileSpreadsheet, Loader2, Printer, RefreshCw } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { AlertBanner, Button, Checkbox, ClearFiltersButton, EmptyState, FormField, Input, SectionCard, Select, TabBar, type TabBarItem } from '../../components/ui';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { MESES_SAT } from '../../shared/sat-constants';
import { AuxiliaresAccountBlocks, DiarioGeneralTable } from './AuxiliaresDiarioTables';
import type { useAuxiliaresDiario } from './AuxiliaresDiarioTab';

const BOOK_MODES: ReadonlyArray<TabBarItem<'DIARIO' | 'AUXILIAR'>> = [
  { id: 'DIARIO', label: 'Diario General', icon: <BookText className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'AUXILIAR', label: 'Auxiliar por Rango de Cuentas', icon: <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> }
];

export function ContenidoAuxiliaresDiario(estado: ReturnType<typeof useAuxiliaresDiario>) {
  const {
    onSelectAccount, affectableAccounts, mode, setMode, periodFrom, setPeriodFrom, periodTo,
    setPeriodTo, dateFrom, setDateFrom, dateTo, setDateTo, setCodeFrom, setCodeTo,
    onlyWithActivity, setOnlyWithActivity, isExporting, isLoading, isError, error, refetch,
    isDateRangeInvalid, polizas, diarioTotals, auxiliarBlocks, accountFromId, accountToId,
    hasContent, emptyExportTitle, handleExportXlsx, handlePrint
  } = estado;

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
