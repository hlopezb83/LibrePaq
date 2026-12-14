import { StatusBadge } from '../../components/ui';

export function EjemploBalanza() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 sm:p-4 rounded-xl bg-blue-50/60 border border-blue-200">
        <div>
          <StatusBadge tone="emerald" shape="tag" className="px-2 py-0.5 text-[11px]">
            BALANZA DE COMPROBACIÓN SAT ANEXO 24
          </StatusBadge>
          <p className="text-xs text-slate-600 mt-1">270 Cuentas jerarquizadas N1 a N5 con código agrupador oficial</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="blue" shape="tag" className="px-2.5 py-1 text-xs">XML SAT v1.3</StatusBadge>
          <StatusBadge tone="slate" shape="tag" className="px-2.5 py-1 text-xs">Excel Oficial</StatusBadge>
        </div>
      </div>

      <p className="sm:hidden text-[11px] font-semibold text-slate-600 text-right">
        Desliza para ver importes →
      </p>

      <div
        tabIndex={0}
        role="region"
        aria-label="Vista previa de balanza de comprobación SAT Anexo 24"
        className="rounded-xl border border-slate-200 overflow-x-auto text-xs font-mono shadow-xs"
      >
        <table className="landing-table w-full min-w-[500px] text-xs text-left">
          <caption className="sr-only">
            Balanza de Comprobación SAT Anexo 24 con código agrupador, saldo inicial y saldo final
          </caption>
          <thead className="bg-slate-50 text-slate-700 font-mono uppercase text-[11px] border-b border-slate-200">
            <tr>
              <th scope="col" className="py-2 px-3">Código SAT</th>
              <th scope="col" className="py-2 px-3">Nombre Cuenta</th>
              <th scope="col" className="py-2 px-3 text-right">Saldo Inicial</th>
              <th scope="col" className="py-2 px-3 text-right">Saldo Final</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-800">
            <tr className="font-bold text-slate-900 bg-slate-50/40">
              <td className="py-2 px-3 text-blue-700">100.00</td>
              <td className="py-2 px-3">ACTIVO</td>
              <td className="py-2 px-3 text-right tabular-nums">$8,450,120.00</td>
              <td className="py-2 px-3 text-right text-emerald-700 tabular-nums">$9,120,400.00</td>
            </tr>
            <tr>
              <td className="py-2 px-3 pl-6 text-blue-700">102.01</td>
              <td className="py-2 px-3 text-slate-900 font-medium">Bancos Nacionales</td>
              <td className="py-2 px-3 text-right tabular-nums">$2,100,500.00</td>
              <td className="py-2 px-3 text-right text-slate-900 font-semibold tabular-nums">$2,450,800.00</td>
            </tr>
            <tr>
              <td className="py-2 px-3 pl-9 text-slate-600">102.01.001</td>
              <td className="py-2 px-3 font-sans text-slate-700">BBVA Bancomer Operativa</td>
              <td className="py-2 px-3 text-right tabular-nums">$1,450,000.00</td>
              <td className="py-2 px-3 text-right text-slate-900 font-medium tabular-nums">$1,680,300.00</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
