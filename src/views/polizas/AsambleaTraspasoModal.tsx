import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, Checkbox, EmptyState, ModalShell, Select, StatusBadge, TableShell } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { analyzeAsambleaTraspaso } from '../../shared/engine/asamblea-traspaso.engine';
import type { AccountWithBalance } from '../../shared/types';

const ASAMBLEA_PERIOD_OPTIONS = [
  { periodo: 1, label: 'P01 — Enero' },
  { periodo: 2, label: 'P02 — Febrero' },
  { periodo: 3, label: 'P03 — Marzo' },
  { periodo: 4, label: 'P04 — Abril' }
] as const;

interface AsambleaTraspasoModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked: boolean;
  isReadOnlyClient: boolean;
  accounts: AccountWithBalance[];
}

export function AsambleaTraspasoModal({
  isOpen,
  onClose,
  companyId,
  currentYear,
  currentPeriod,
  isPeriodLocked,
  isReadOnlyClient,
  accounts
}: AsambleaTraspasoModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const queryClient = useQueryClient();
  const submitLock = useSubmitLock();
  const defaultPeriod = currentPeriod >= 1 && currentPeriod <= 4 ? currentPeriod : 1;
  const [selectedPeriod, setSelectedPeriod] = useState<number>(defaultPeriod);
  const [applyReservaLegal5Pct, setApplyReservaLegal5Pct] = useState(false);
  const [allowOverrideManual, setAllowOverrideManual] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPeriod(currentPeriod >= 1 && currentPeriod <= 4 ? currentPeriod : 1);
    setApplyReservaLegal5Pct(false);
    setAllowOverrideManual(false);
  }, [isOpen, currentPeriod, companyId]);

  const { data: selectedPeriodLock } = useQuery({
    queryKey: queryKeys.periodLock(companyId, currentYear, selectedPeriod),
    queryFn: () => apiClient.getPeriodLock(companyId, currentYear, selectedPeriod),
    enabled: isOpen && Boolean(companyId) && selectedPeriod !== currentPeriod
  });

  const { data: yearPolizas = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.polizas(companyId, currentYear, 'ALL'),
    queryFn: () => apiClient.getPolizas(companyId, currentYear, 'ALL'),
    enabled: isOpen && Boolean(companyId)
  });

  const analysis = useMemo(
    () =>
      analyzeAsambleaTraspaso({
        companyId,
        ejercicio: currentYear,
        periodo: selectedPeriod,
        accounts,
        polizasInYear: yearPolizas,
        applyReservaLegal5Pct
      }),
    [companyId, currentYear, selectedPeriod, accounts, yearPolizas, applyReservaLegal5Pct]
  );

  const createMutation = useMutation({
    mutationFn: () => {
      if (!analysis.suggestedDraft) throw new Error('No hay borrador de traspaso disponible.');
      return apiClient.createPoliza({
        ...analysis.suggestedDraft,
        origin: 'MANUAL'
      });
    },
    onSuccess: (saved) => {
      invalidatePolizaRelatedQueries(queryClient, companyId);
      toast.success(`Traspaso de Asamblea ${saved.tipo} #${saved.folio} generado`);
      onClose();
    },
    onError: (err: unknown) =>
      toast.error(
        'Error al generar traspaso',
        toFriendlyErrorMessage(err, 'No fue posible generar la póliza de traspaso de asamblea.')
      )
  });

  const isSelectedPeriodLocked =
    selectedPeriod === currentPeriod ? isPeriodLocked : Boolean(selectedPeriodLock?.isLocked);
  const canSubmit =
    !isError &&
    !isLoading &&
    !isReadOnlyClient &&
    !isSelectedPeriodLocked &&
    Boolean(analysis.suggestedDraft) &&
    analysis.isAsambleaWindow &&
    (!analysis.hasExistingManualPoliza || allowOverrideManual);

  const submitDisabledReason = createMutation.isPending
    ? 'Generando póliza de traspaso...'
    : isError
      ? 'No se pudieron verificar las pólizas existentes del ejercicio'
      : isLoading
        ? 'Verificando pólizas existentes...'
        : isReadOnlyClient
          ? 'Modo solo lectura: no es posible generar pólizas'
          : isSelectedPeriodLocked
            ? 'El periodo seleccionado está bloqueado ante el SAT'
            : !analysis.isAsambleaWindow
              ? `Disponible únicamente en Periodos 01–04 (Enero–Abril ${currentYear}, Art. 181 LGSM)`
              : analysis.hasExistingManualPoliza && !allowOverrideManual
                ? 'Confirma el traspaso adicional en el aviso superior'
                : analysis.blockReason || (!analysis.suggestedDraft ? 'No hay borrador de traspaso disponible' : undefined);

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onClose}
      usePortal
      busy={createMutation.isPending}
      maxWidth="2xl"
      titleId="asamblea-traspaso-title"
      closeLabel="Cerrar traspaso de resultados de asamblea"
      icon={<ArrowRightLeft className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title={`Traspaso de Resultados (Asamblea) — P${String(selectedPeriod).padStart(2, '0')} ${currentYear}`}
      subtitle="Traslada el saldo de Resultado del Ejercicio (305-01-001 / 305-02-001) a Resultados Acumulados (301-02-001) en Ene–Abr (Art. 181 LGSM)."
      bodyClassName="space-y-4 text-xs scrollable-panel"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={createMutation.isPending}>Cerrar</Button>
          <Button
            variant="primary"
            loading={createMutation.isPending}
            disabled={!canSubmit || createMutation.isPending}
            title={!canSubmit || createMutation.isPending ? submitDisabledReason : undefined}
            onClick={() => void submitLock.runLocked(() => createMutation.mutateAsync().catch(() => undefined))}
          >
            Generar Póliza de Traspaso
          </Button>
        </>
      }
    >
      {isReadOnlyClient ? (
        <AlertBanner tone="info">Modo solo lectura: no es posible generar la póliza de traspaso de asamblea.</AlertBanner>
      ) : isSelectedPeriodLocked ? (
        <AlertBanner tone="danger">El periodo actual se encuentra bloqueado ante el SAT.</AlertBanner>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
        <div>
          <label htmlFor="asamblea-periodo-select" className="block text-[11px] font-semibold text-slate-700 mb-1">
            Periodo de Asamblea Ordinaria (Art. 181 LGSM · Ene–Abr)
          </label>
          <Select
            id="asamblea-periodo-select"
            size="sm"
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(Number(e.target.value))}
          >
            {ASAMBLEA_PERIOD_OPTIONS.map((opt) => (
              <option key={opt.periodo} value={opt.periodo}>
                {opt.label} {currentYear}
              </option>
            ))}
          </Select>
        </div>
        {analysis.direction === 'UTILIDAD' && analysis.reservaLegalAccount && (
          <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
            <Checkbox
              checked={applyReservaLegal5Pct}
              onChange={setApplyReservaLegal5Pct}
              label="Separar 5% a Reserva Legal (Art. 20 LGSM → 303-01-001)"
            />
          </div>
        )}
      </div>

      {isLoading ? (
        <div role="status" className="flex items-center gap-2 text-slate-600 py-2">
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-700" aria-hidden="true" />
          <span>Verificando pólizas existentes sobre 305-01-001...</span>
        </div>
      ) : isError ? (
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertTriangle className="w-6 h-6" aria-hidden="true" />}
          title="No fue posible verificar las pólizas del ejercicio"
          description={toFriendlyErrorMessage(
            error,
            'Error al consultar el historial de pólizas. Reintenta para evitar traspasos duplicados.'
          )}
          actions={
            <Button
              variant="danger"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => void refetch()}
            >
              Reintentar
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
              <div className="text-[11px] font-semibold text-slate-600">
                Cuenta Origen ({analysis.sourceAccount?.code ?? '305-01-001'})
              </div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                {analysis.sourceAccount ? `${analysis.sourceAccount.code} · ${analysis.sourceAccount.name}` : 'No encontrada'}
              </div>
              <div className="text-sm font-mono font-extrabold text-blue-900 tabular-nums mt-1">
                {formatCurrency(analysis.saldo305)} ({analysis.direction})
              </div>
            </div>
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
              <div className="text-[11px] font-semibold text-slate-600">Cuenta Destino (Resultados Acumulados)</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                {analysis.targetAccount ? `${analysis.targetAccount.code} · ${analysis.targetAccount.name}` : 'No encontrada'}
              </div>
            </div>
          </div>

          {analysis.hasExistingManualPoliza ? (
            <AlertBanner tone="warning" title="Detección anti-doble conteo">
              <p>
                Se detectaron pólizas previas sobre <strong>305-01-001</strong> en {currentYear}:
              </p>
              <ul className="list-disc pl-5 mt-1 space-y-0.5 font-mono tabular-nums text-[11px]">
                {analysis.matchingPolizas.map((m) => (
                  <li key={m.polizaId}>
                    {m.tipo} #{m.folio} ({m.fecha}) — {m.concepto} ({formatCurrency(m.amount)})
                  </li>
                ))}
              </ul>
              <Checkbox
                containerClassName="mt-2 font-sans"
                checked={allowOverrideManual}
                onChange={setAllowOverrideManual}
                label="Confirmo que requiero generar un traspaso adicional"
              />
            </AlertBanner>
          ) : analysis.blockReason ? (
            <AlertBanner tone="info">{analysis.blockReason}</AlertBanner>
          ) : (
            <AlertBanner tone="success" icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}>
              Sin pólizas previas sobre 305-01-001 en {currentYear}. Listo para traspasar sin duplicidad.
            </AlertBanner>
          )}

          {analysis.suggestedDraft && (
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-100 px-3 py-1.5 font-bold flex items-center justify-between">
                <span>Vista previa de asiento de traspaso</span>
                <StatusBadge tone="blue" shape="tag">{analysis.suggestedDraft.fecha}</StatusBadge>
              </div>
              <TableShell caption="Vista previa de asiento de traspaso de asamblea">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                    <th scope="col" className="py-1.5 px-3">Cuenta</th>
                    <th scope="col" className="py-1.5 px-3">Concepto</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Cargo</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Abono</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {analysis.suggestedDraft.movements.map((m, idx) => (
                    <tr key={`${m.accountId}-${idx}`}>
                      <td className="py-1.5 px-3 font-bold">{m.accountCode} — <span className="font-sans font-normal">{m.accountName}</span></td>
                      <td className="py-1.5 px-3 font-sans">{m.concepto}</td>
                      <td className="py-1.5 px-3 text-right tabular-nums">{m.cargo > 0 ? formatCurrency(m.cargo) : '—'}</td>
                      <td className="py-1.5 px-3 text-right tabular-nums">{m.abono > 0 ? formatCurrency(m.abono) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            </div>
          )}
        </>
      )}
    </ModalShell>
  );
}
