import { CheckCircle2 } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import { c158, c176, c18, c229, c235, c248, c4, c70 } from '../../components/ui/cls';

export function EjemploPolizas() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-4 rounded-xl bg-blue-50/60 border border-blue-200">
        <div className="min-w-0">
          <div className={c4}>
            <StatusBadge tone="emerald" shape="tag" className="px-2 py-0.5 text-[11px]">
              PÓLIZA DE INGRESOS #042
            </StatusBadge>
            <span className={c158}>Periodo P10 (Octubre {new Date().getFullYear()})</span>
          </div>
          <p className="text-xs sm:text-sm font-bold text-slate-900 mt-1">
            Cobro Factura F-8419 — Cliente Corporativo Alfa S.A.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="sm:text-right">
            <p className="text-[11px] uppercase font-mono text-slate-600">Estado de Partida Doble</p>
            <p className="text-xs sm:text-sm font-bold font-mono text-emerald-700 flex items-center gap-1 sm:justify-end">
              <CheckCircle2 className={c18} aria-hidden="true" />
              <span>CUADRADA ($0.00 DIFERENCIA)</span>
            </p>
          </div>
        </div>
      </div>

      <p className="sm:hidden text-[11px] font-semibold text-slate-600 text-right">
        Desliza para ver importes →
      </p>

      <div
        tabIndex={0}
        role="region"
        aria-label="Ejemplo de póliza contable cuadrada"
        className="overflow-x-auto rounded-xl border border-slate-200 shadow-xs"
      >
        <table className="landing-table w-full min-w-[560px] text-xs text-left">
          <caption className="sr-only">
            Ejemplo de póliza contable cuadrada con cuentas SAT, cargos y abonos
          </caption>
          <thead className="bg-slate-50 text-slate-600 font-mono uppercase text-[11px] border-b border-slate-200">
            <tr>
              <th scope="col" className="py-2.5 px-3">Cuenta SAT</th>
              <th scope="col" className="py-2.5 px-3">Nombre de la Cuenta</th>
              <th scope="col" className="py-2.5 px-3">Concepto del Movimiento</th>
              <th scope="col" className={c70}>Cargos (Debe)</th>
              <th scope="col" className={c70}>Abonos (Haber)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono text-slate-800">
            <tr className="hover:bg-slate-50/80">
              <td className={c229}>102.01.001</td>
              <td className={c235}>BBVA Bancomer Cta. 4819</td>
              <td className={c248}>Transferencia SPEI recibida</td>
              <td className="py-2 px-3 text-right font-bold text-slate-900 tabular-nums">$116,000.00</td>
              <td className={c176}>$0.00</td>
            </tr>
            <tr className="hover:bg-slate-50/80">
              <td className={c229}>105.01.005</td>
              <td className={c235}>Clientes Nacionales — Alfa S.A.</td>
              <td className={c248}>Cancelación saldo exigible</td>
              <td className={c176}>$0.00</td>
              <td className="py-2 px-3 text-right font-bold text-slate-900 tabular-nums">$116,000.00</td>
            </tr>
            <tr className="hover:bg-slate-50/80">
              <td className={c229}>208.01.001</td>
              <td className={c235}>IVA Trasladado Pendiente</td>
              <td className={c248}>Reclasificación fiscal flujo</td>
              <td className="py-2 px-3 text-right font-bold text-emerald-700 tabular-nums">$16,000.00</td>
              <td className={c176}>$0.00</td>
            </tr>
            <tr className="hover:bg-slate-50/80">
              <td className={c229}>209.01.001</td>
              <td className={c235}>IVA Trasladado Cobrado (Efectivamente Pagado)</td>
              <td className={c248}>Causación de IVA Art. 1-B LIVA</td>
              <td className={c176}>$0.00</td>
              <td className="py-2 px-3 text-right font-bold text-emerald-700 tabular-nums">$16,000.00</td>
            </tr>
          </tbody>
          <tfoot className="bg-slate-100 font-mono font-bold text-xs border-t-2 border-slate-300">
            <tr>
              <td colSpan={3} className="py-2.5 px-3 text-right uppercase text-slate-600">
                Sumas Iguales:
              </td>
              <td className="py-2.5 px-3 text-right text-slate-900 text-sm tabular-nums">$132,000.00</td>
              <td className="py-2.5 px-3 text-right text-slate-900 text-sm tabular-nums">$132,000.00</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
