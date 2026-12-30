import { formatCurrency } from '../../../lib/formatters';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import type { AccountWithBalance, FinancialStatementsResponse } from '../../../shared/types';
import { DeliverableHeader, DeliverableSignaturesBlock, type DeliverableInfo } from './DeliverableLayout';
import { c103, c133, c223, c244, c32 } from '../../../components/ui/cls';

interface DeliverableBalanceDocProps extends DeliverableInfo {
  hideZeroAccounts?: boolean;
  balanceSheet: FinancialStatementsResponse['balanceSheet'];
}

export function DeliverableBalanceDoc(props: DeliverableBalanceDocProps) {
  const { year, period, mesNombre, hideZeroAccounts = false, balanceSheet } = props;
  const cutoffLabel = formatBalanceCutoffLabel(year, period, mesNombre);
  const isBalanced = Math.abs(balanceSheet.totalActivo - balanceSheet.totalPasivoMasCapital) < 0.05;
  const isLoss = balanceSheet.utilidadEjercicio < 0;
  const totalCapital = balanceSheet.totalPasivoMasCapital - balanceSheet.totalPasivo;

  const nif = balanceSheet.nifB6;
  const actCirc = nif?.activoCirculante ?? balanceSheet.activos;
  const actNoCirc = nif?.activoNoCirculante ?? [];
  const pasCp = nif?.pasivoCortoPlazo ?? balanceSheet.pasivos;
  const pasLp = nif?.pasivoLargoPlazo ?? [];
  const capContrib = nif?.capitalContribuido ?? balanceSheet.capital;
  const capGanado = nif?.capitalGanado ?? [];
  const visibleCapGanado = hideZeroAccounts ? capGanado.filter((a) => Math.abs(a.finalBalance) >= 0.01) : capGanado;
  const hasPrior305InCapGanado = visibleCapGanado.some((a) => a.code.startsWith('305-'));

  const renderSectionRows = (items: AccountWithBalance[], expectedNature: 'DEUDORA' | 'ACREEDORA', markPending305 = false) =>
    items
      .filter((a) => !hideZeroAccounts || Math.abs(a.finalBalance) >= 0.01)
      .map((a) => {
        const displayBal = a.nature !== expectedNature ? -a.finalBalance : a.finalBalance;
        const displayName =
          markPending305 && a.code.startsWith('305-')
            ? `${a.name} (Pendiente traspaso de Asamblea — ejercicio anterior)`
            : a.name;
        return (
          <div
            key={a.id}
            className={`flex justify-between gap-2 py-0.5 balance-row ${
              a.level === 2 ? 'font-bold text-slate-900 bg-slate-100/70 rounded px-1.5 mt-0.5' : 'pl-5 pr-1 text-slate-700'
            }`}
          >
            <span className={`min-w-0 ${a.level === 2 ? 'font-semibold' : 'text-slate-600'}`}>
              <span className="font-mono whitespace-nowrap mr-1.5">{a.code}</span>
              <span>— {displayName}</span>
            </span>
            <span className={`font-mono tabular-nums whitespace-nowrap shrink-0 ${displayBal < 0 ? 'text-red-700 font-semibold' : a.level === 2 ? 'font-bold text-slate-900' : 'text-slate-700'}`}>
              {formatCurrency(displayBal)}
            </span>
          </div>
        );
      });

  const renderSubtotal = (label: string, val: number) => (
    <div className="pt-1 border-t border-slate-200 font-bold flex justify-between text-slate-800 bg-slate-50/70 px-1.5 rounded balance-row">
      <span>{label}:</span>
      <span className={c103}>{formatCurrency(val)}</span>
    </div>
  );

  return (
    <article className={c32}>
      <DeliverableHeader
        info={props}
        code="SIT"
        title="Estado de Situación Financiera / Balance General (NIF B-6)"
        detail={<>{cutoffLabel} • Cifras en Pesos Mexicanos (MXN)</>}
      >
        <div className={`${isBalanced ? 'text-emerald-800' : 'text-amber-800'} font-bold mt-1`}>
          {isBalanced ? 'Ecuación A = P + C Verificada' : `Diferencia: ${formatCurrency(Math.abs(balanceSheet.totalActivo - balanceSheet.totalPasivoMasCapital))}`}
        </div>
      </DeliverableHeader>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs balance-grid">
        <div className="border border-slate-200 rounded-lg p-3 space-y-2.5 balance-card">
          <div className={c133}>100 — ACTIVO (Bienes y Derechos)</div>
          <div className={c244}>Activo Circulante</div>
          {renderSectionRows(actCirc, 'DEUDORA')}
          {nif && renderSubtotal('Total Activo Circulante', nif.totalActivoCirculante)}
          <div className={c223}>Activo No Circulante</div>
          {renderSectionRows(actNoCirc, 'DEUDORA')}
          {nif && renderSubtotal('Total Activo No Circulante', nif.totalActivoNoCirculante)}
          <div className="pt-2 border-t-2 border-slate-800 font-bold flex justify-between text-slate-900 balance-total">
            <span>TOTAL ACTIVO:</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-blue-950 font-extrabold">{formatCurrency(balanceSheet.totalActivo)}</span>
          </div>
        </div>

        <div className="space-y-4 balance-col-right">
          <div className="border border-slate-200 rounded-lg p-3 space-y-2 balance-card">
            <div className={c133}>200 — PASIVO (Obligaciones y Deudas)</div>
            <div className={c244}>Pasivo a Corto Plazo</div>
            {renderSectionRows(pasCp, 'ACREEDORA')}
            {nif && renderSubtotal('Total Pasivo Corto Plazo', nif.totalPasivoCortoPlazo)}
            {(pasLp.length > 0 || (nif && Math.abs(nif.totalPasivoLargoPlazo) >= 0.01)) && (
              <>
                <div className={c223}>Pasivo a Largo Plazo</div>
                {renderSectionRows(pasLp, 'ACREEDORA')}
                {nif && renderSubtotal('Total Pasivo Largo Plazo', nif.totalPasivoLargoPlazo)}
              </>
            )}
            <div className="pt-1 border-t border-slate-300 font-bold flex justify-between text-slate-800 balance-total">
              <span>Total Pasivo:</span>
              <span className={c103}>{formatCurrency(balanceSheet.totalPasivo)}</span>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-3 space-y-2 balance-card">
            <div className={c133}>300 — CAPITAL CONTABLE (Patrimonio)</div>
            <div className={c244}>Capital Contribuido</div>
            {renderSectionRows(capContrib, 'ACREEDORA')}
            {nif && renderSubtotal('Total Capital Contribuido', nif.totalCapitalContribuido)}
            <div className={c223}>Capital Ganado</div>
            {renderSectionRows(capGanado, 'ACREEDORA', true)}
            <div className={`flex justify-between px-1 py-0.5 font-semibold balance-row ${isLoss ? 'text-red-700' : 'text-blue-900'}`}>
              <span>
                {hasPrior305InCapGanado
                  ? `NIF B-3 — ${isLoss ? 'Pérdida del Ejercicio en Curso:' : 'Utilidad del Ejercicio en Curso:'}`
                  : `305-01-001 — ${isLoss ? 'Pérdida del Ejercicio Actual:' : 'Utilidad del Ejercicio Actual:'}`}
              </span>
              <span className={c103}>{formatCurrency(balanceSheet.utilidadEjercicio)}</span>
            </div>
            {nif && renderSubtotal('Total Capital Ganado', nif.totalCapitalGanado)}
            <div className="pt-1 border-t border-slate-300 font-bold flex justify-between text-slate-800 balance-row">
              <span>Total Capital Contable:</span>
              <span className={c103}>{formatCurrency(totalCapital)}</span>
            </div>
            <div className="pt-2 border-t-2 border-slate-800 font-bold flex justify-between text-slate-900 balance-total">
              <span>TOTAL PASIVO + CAPITAL:</span>
              <span className="font-mono tabular-nums whitespace-nowrap text-emerald-950 font-extrabold">{formatCurrency(balanceSheet.totalPasivoMasCapital)}</span>
            </div>
          </div>
        </div>
      </div>

      <DeliverableSignaturesBlock {...props} />
    </article>
  );
}
