import { useState } from 'react';
import { pendingBreakdown } from './evidenciaBancaria';
import type { StatementReceipt } from '../../lib/librecarga/estados';
import { AlertTriangle, Calculator, CheckCircle2, Clock, Info } from 'lucide-react';
import { Input, KpiCard, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { BankReconciliationResponse, ReconciliationFormulaData } from '../../shared/types';
import { computeBankReconciliationProof } from './BankReconciliationExport';

interface ConciliacionArithmeticCardProps {
  verified?: StatementReceipt;
  reconData: BankReconciliationResponse;
  reconFormula: ReconciliationFormulaData | null;
  bankStatementFinalBalance: number;
  bankBalanceDraft: string;
  hasCapturedBankBalance: boolean;
  closureSaveStatus?: 'idle' | 'saving' | 'saved' | 'error';
  onBankBalanceDraftChange?: (value: string) => void;
  isLocked?: boolean;
}

export function ConciliacionArithmeticCard({
  reconData,
  reconFormula,
  verified,
  bankStatementFinalBalance: captured,
  bankBalanceDraft: draft,
  hasCapturedBankBalance: hasDraft,
  closureSaveStatus = 'idle',
  onBankBalanceDraftChange,
  isLocked = false
}: ConciliacionArithmeticCardProps) {
  const [comparison, setComparison] = useState('');
  const key = verified && JSON.stringify([reconData.account.companyId, reconData.account.id,
    reconData.ejercicio, reconData.periodo, verified.id, verified.version, verified.support, verified.closing]);
  const pdfBalance = key && key === comparison ? verified?.closing : null;
  const usingPdf = pdfBalance != null;
  const bankStatementFinalBalance = pdfBalance ?? captured;
  const bankBalanceDraft = usingPdf ? bankStatementFinalBalance.toFixed(2) : draft;
  const hasCapturedBankBalance = hasDraft || usingPdf;
  const { current, previous } = pendingBreakdown(reconData);
  const pendingTotal =
    reconData.summary.movimientosPendientesBanco +
    reconData.summary.movimientosPendientesLibros;
  const isFullyReconciled = pendingTotal === 0 && reconData.statementLines.length > 0;
  const proof = reconFormula
    ? computeBankReconciliationProof(reconData, reconFormula, bankStatementFinalBalance)
    : null;

  return (
    <SectionCard as="div" className="text-slate-900" bodyClassName="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-blue-800 uppercase tracking-wider">
          <Calculator className="w-4 h-4 text-blue-700" aria-hidden="true" />
          <span>Cédula Aritmética de Conciliación Bancaria ({reconData.account.code})</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFullyReconciled ? (
            <span
              role="status"
              aria-label="Conciliación Cuadrada: todas las partidas del estado de cuenta y libros contables están emparejadas"
              title="Todas las partidas del estado de cuenta y libros contables están debidamente emparejadas"
            >
              <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
                Conciliación Cuadrada (0 pendientes)
              </StatusBadge>
            </span>
          ) : (
            <span
              role="status"
              aria-label={`Pendientes de conciliar: ${reconData.summary.movimientosPendientesBanco} en banco y ${reconData.summary.movimientosPendientesLibros} en libros`}
              title="Existen movimientos bancarios o partidas en tránsito pendientes de conciliar"
            >
              <StatusBadge tone="amber" icon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}>
                {reconData.summary.movimientosPendientesBanco} banco / {reconData.summary.movimientosPendientesLibros} libros pendientes
              </StatusBadge>
            </span>
          )}

          <span className="text-[11px] font-mono text-slate-600 tabular-nums">
            {reconData.summary.movimientosConciliados} de {reconData.statementLines.length} conciliadas
          </span>
        </div>
      </div>

      <p className="text-sm text-slate-700">Pendientes en banco · <strong>{current} del mes</strong> y {previous} de meses anteriores.
        La cédula incluye ambos grupos.</p>
      {verified && verified.closing != null && key && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-3 text-sm">
        <strong>Saldo final del PDF verificado · {formatCurrency(verified.closing)} MXN · Versión {verified.version}</strong>
        <button type="button" className="rounded-lg border border-blue-300 bg-white px-3 py-2 font-semibold text-blue-800"
          onClick={() => setComparison(usingPdf ? '' : key)}>
          {usingPdf ? 'Terminar comparación' : 'Usar saldo del PDF para comparar'}
        </button>
        <span role="status">{usingPdf ? 'Comparación temporal activa. ' : ''}No se guarda el saldo ni se confirman cruces.</span>
      </div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="1. Saldo Final en Libros"
          value={formatCurrency(reconData.summary.saldoFinalLibros)}
          className="p-3.5 sm:p-4"
        />
        <KpiCard
          label="2. (+) Depósitos Banco No Reg."
          value={`+${formatCurrency(reconFormula?.depositosBancoNoRegistrados ?? 0)}`}
          valueClassName="text-emerald-800"
          className="p-3.5 sm:p-4"
        />
        <KpiCard
          label="3. (-) Cargos Banco No Reg."
          value={`-${formatCurrency(reconFormula?.cargosBancoNoRegistrados ?? 0)}`}
          valueClassName="text-red-700"
          className="p-3.5 sm:p-4"
        />
        <KpiCard
          tone="blue"
          label="4. (=) Saldo Conciliado Libros"
          value={formatCurrency(reconFormula?.saldoConciliadoEstimado ?? 0)}
          valueClassName="text-blue-900"
          className="p-3.5 sm:p-4"
        />
      </div>

      {proof && (
        <div className="pt-3 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="flex flex-col gap-1 shrink-0 min-w-0">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <label
                htmlFor="bank-statement-final-balance"
                className="font-sans text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                Saldo Final Edo. Cuenta ($):
              </label>
              <Input
                id="bank-statement-final-balance"
                size="sm"
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                aria-describedby={!hasCapturedBankBalance ? 'bank-balance-help' : undefined}
                disabled={usingPdf || isLocked || !onBankBalanceDraftChange}
                value={bankBalanceDraft}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^0-9.-]/g, '');
                  onBankBalanceDraftChange?.(cleaned);
                }}
                className="w-36 font-mono tabular-nums text-right"
              />
              {!usingPdf && closureSaveStatus !== 'idle' && (
                <span
                  aria-live="polite"
                  className={`text-[11px] font-sans ${
                    closureSaveStatus === 'error'
                      ? 'text-red-700 font-semibold'
                      : closureSaveStatus === 'saved'
                        ? 'text-emerald-800 font-semibold'
                        : 'text-slate-600'
                  }`}
                >
                  {closureSaveStatus === 'saving'
                    ? 'Guardando...'
                    : closureSaveStatus === 'saved'
                      ? 'Guardado'
                      : 'Error al guardar'}
                </span>
              )}
            </div>
            {!hasCapturedBankBalance && (
              <span id="bank-balance-help" className="text-[11px] text-slate-600 font-sans">
                {isLocked ? 'Consulta del saldo registrado en el periodo.' : 'Captura el saldo final real de tu estado de cuenta bancario para validar el cuadre.'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-700">
            <span>
              (+) Dep. Tránsito: <strong className="text-emerald-800">+{formatCurrency(proof.cargosContablesEnTransito)}</strong>
            </span>
            <span>
              (-) Pagos Tránsito: <strong className="text-amber-800">-{formatCurrency(proof.abonosContablesEnTransito)}</strong>
            </span>
            <span>
              (=) Conciliado Banco:{' '}
              <strong className="text-blue-800">
                {hasCapturedBankBalance ? formatCurrency(proof.saldoConciliadoBanco) : 'Pendiente'}
              </strong>
            </span>
            {hasCapturedBankBalance && proof.redondeo !== 0 && (
              <span title="Diferencia menor o igual a ±$0.05 absorbida como redondeo">
                (±) Redondeo ±$0.05: <strong className="text-slate-800">{formatCurrency(proof.redondeo)}</strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap lg:justify-end">
            <span role="status" aria-live="polite">
              {!hasCapturedBankBalance ? (
                <StatusBadge tone="slate" icon={<Info className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />} className="font-mono tabular-nums py-1 px-3">
                  Diferencia: Por capturar
                </StatusBadge>
              ) : proof.isCuadrada ? (
                <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />} className="font-mono tabular-nums py-1 px-3">
                  Diferencia: {formatCurrency(proof.diferenciaCuadre)}
                </StatusBadge>
              ) : (
                <StatusBadge tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />} className="font-mono tabular-nums py-1 px-3">
                  Diferencia: {formatCurrency(proof.diferenciaCuadre)}
                </StatusBadge>
              )}
            </span>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
