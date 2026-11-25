import { Calculator } from 'lucide-react';
import { AlertBanner, Button, TableShell } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { CostOfSalesComputation, CostOfSalesPolizaPlan } from '../../shared/types/cost-of-sales.types';

interface InventarioCostoPolizaPreviewProps {
  liveCost: CostOfSalesComputation;
  exceedsAvailable: boolean;
  polizaPlan: CostOfSalesPolizaPlan | null;
  hasExistingPoliza: boolean;
  confirmPoliza: boolean;
  isLocked: boolean;
  lockReason: string | null;
  isSubmitting: boolean;
  onCancelConfirm: () => void;
  onConfirmPoliza: () => void;
}

export function InventarioCostoPolizaPreview({
  liveCost,
  exceedsAvailable,
  polizaPlan,
  hasExistingPoliza,
  confirmPoliza,
  isLocked,
  lockReason,
  isSubmitting,
  onCancelConfirm,
  onConfirmPoliza
}: InventarioCostoPolizaPreviewProps) {
  return (
    <>
      <div aria-live="polite" className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700 font-mono tabular-nums">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <span>
              {formatCurrency(liveCost.initialInventory)} + {formatCurrency(liveCost.purchasesPeriod)} − {formatCurrency(liveCost.finalInventory)} ={' '}
              <strong className="text-emerald-800">{formatCurrency(liveCost.costOfSales)}</strong>
            </span>
          </div>
          {polizaPlan && (
            <span className="text-[11px] text-slate-600">
              Diario ({formatShortDate(polizaPlan.fecha)})
            </span>
          )}
        </div>

        {polizaPlan && polizaPlan.movements.length > 0 && (
          <TableShell
            caption="Partidas preliminares de la póliza de costo de ventas"
            className="rounded-lg border border-slate-200 bg-white"
            tableClassName="text-[11px]"
          >
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-bold uppercase">
                <th scope="col" className="py-1.5 px-3">Cuenta</th>
                <th scope="col" className="py-1.5 px-3">Concepto</th>
                <th scope="col" className="py-1.5 px-3 text-right">Debe</th>
                <th scope="col" className="py-1.5 px-3 text-right">Haber</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
              {polizaPlan.movements.map((m, i) => (
                <tr
                  key={`${m.accountId}-${i}`}
                  aria-label={`Cuenta ${m.accountCode}: debe ${m.cargo > 0 ? formatCurrency(m.cargo) : 'cero'}, haber ${m.abono > 0 ? formatCurrency(m.abono) : 'cero'}`}
                >
                  <th scope="row" className="py-1.5 px-3 font-semibold text-slate-800 whitespace-nowrap text-left">{m.accountCode}</th>
                  <td className="py-1.5 px-3 font-sans text-slate-700">{m.concepto}</td>
                  <td className="py-1.5 px-3 text-right text-slate-900 whitespace-nowrap">
                    {m.cargo > 0 ? formatCurrency(m.cargo) : '—'}
                  </td>
                  <td className="py-1.5 px-3 text-right text-slate-900 whitespace-nowrap">
                    {m.abono > 0 ? formatCurrency(m.abono) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </div>

      {exceedsAvailable && (
        <AlertBanner tone="warning">
          El Inventario Final capturado supera la mercancía disponible ({formatCurrency(liveCost.availableMerchandise)}), por lo que el Costo de Ventas se ajustó a <strong className="font-mono tabular-nums">$0.00</strong>.
        </AlertBanner>
      )}

      {confirmPoliza && polizaPlan && (
        <div
          role="alertdialog"
          aria-label="Confirmación de póliza de costo de ventas"
          onKeyDown={(e) => { if (e.key === 'Escape') onCancelConfirm(); }}
        >
          <AlertBanner
            tone="warning"
            liveMode="none"
            action={
              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="secondary" autoFocus onClick={onCancelConfirm}>
                  Cancelar
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  loading={isSubmitting}
                  disabled={isLocked}
                  title={lockReason ?? 'Confirmar y registrar póliza de costo de ventas'}
                  onClick={onConfirmPoliza}
                >
                  {isSubmitting ? 'Registrando...' : 'Confirmar'}
                </Button>
              </div>
            }
          >
            <span className="font-semibold">
              {hasExistingPoliza
                ? 'Ya existe una póliza vinculada en este periodo. Se eliminará la póliza anterior y se generará una nueva póliza de Costo de Ventas.'
                : `¿Confirmas registrar la póliza de Diario (${formatShortDate(polizaPlan.fecha)}) por Costo de Ventas?`}
            </span>
          </AlertBanner>
        </div>
      )}
    </>
  );
}
