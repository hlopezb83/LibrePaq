import { Plus } from 'lucide-react';
import { IconButton, TableShell } from '../../components/ui';
import { OFFICIAL_DOF_EXCHANGE_RATES, OFFICIAL_INPC_TABLE } from '../../shared/sat-inpc-catalog';
import type { useCatalogoInpc } from './InpcCatalogModal';
import { c153 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useCatalogoInpc>;

type Props = {
  estado: Estado;
  inpcYears: number[];
  dofYears: number[];
};

export function InpcHistorico({
  estado, inpcYears, dofYears
}: Props) {
  const {
    activeYear, canManageInpc, tab, setEditYear, setEditYearDraft, setEditMonth, setEditValue,
    customMap, handleCopyValue, MONTHS
  } = estado;
  return (
    <TableShell
      caption={tab === 'INPC' ? 'Tabla histórica mensual de INPC INEGI' : 'Tabla histórica de Tipo de Cambio DOF Banxico'}
      stickyHeader
      maxHeightClassName="max-h-[45vh]"
      className="border border-slate-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      tableClassName="text-center"
    >
      <thead>
        <tr className="bg-slate-50 text-[11px] font-bold text-slate-700 border-b border-slate-200">
          <th scope="col" className="sticky left-0 z-20 bg-slate-50 py-2 px-2.5 text-left">Año</th>
          {MONTHS.map((m) => (
            <th scope="col" key={m} className="py-2 px-1 font-semibold">{m}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-[11px]">
        {(tab === 'INPC' ? inpcYears : dofYears).map((yr) => (
          <tr
            key={yr}
            aria-label={`${tab === 'INPC' ? 'INPC' : 'Tipo de Cambio DOF'} del año ${yr}`}
            className={yr === activeYear ? 'bg-blue-50/70 font-bold' : 'hover:bg-slate-50'}
          >
            <th
              scope="row"
              className={`sticky left-0 z-10 py-2 px-2.5 text-left font-bold text-slate-900 border-r border-slate-200 ${
                yr === activeYear ? 'bg-blue-50' : 'bg-white'
              }`}
            >
              {yr}
            </th>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
              const customVal = tab === 'INPC' ? customMap.get(`${yr}-${m}`) : undefined;
              const val = tab === 'INPC'
                ? (customVal ?? OFFICIAL_INPC_TABLE[yr]?.[m])
                : OFFICIAL_DOF_EXCHANGE_RATES[yr]?.[m];
              const formatted = val
                ? (tab === 'INPC' ? val.toFixed(3) : val.toFixed(4))
                : null;
              return (
                <td key={m} className="py-1.5 px-1 text-slate-700">
                  {formatted ? (
                    <button
                      type="button"
                      onClick={() => {
                        handleCopyValue(formatted);
                        if (tab === 'INPC' && canManageInpc) {
                          setEditYear(yr);
                          setEditYearDraft(String(yr));
                          setEditMonth(m);
                          setEditValue(formatted);
                        }
                      }}
                      title={
                        tab === 'INPC'
                          ? canManageInpc
                            ? `Copiar/editar INPC ${MONTHS[m - 1]} ${yr}: ${formatted}`
                            : `Copiar INPC ${MONTHS[m - 1]} ${yr}: ${formatted}`
                          : `Copiar TC DOF ${MONTHS[m - 1]} ${yr}: ${formatted}`
                      }
                      aria-label={
                        tab === 'INPC'
                          ? `Copiar INPC ${MONTHS[m - 1]} ${yr}: ${formatted}`
                          : `Copiar Tipo de Cambio ${MONTHS[m - 1]} ${yr}: ${formatted}`
                      }
                      className={`erp-touch-target touch-manipulation px-1 py-0.5 rounded hover:bg-blue-100 hover:text-blue-900 cursor-pointer transition-colors duration-150 ${customVal !== undefined ? 'bg-amber-100 text-amber-950 font-bold' : ''}`}
                    >
                      {tab === 'DOF' ? `$${formatted}` : formatted}
                    </button>
                  ) : (
                    tab === 'INPC' && canManageInpc ? (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => { setEditYear(yr); setEditYearDraft(String(yr)); setEditMonth(m); setEditValue(''); }}
                        ariaLabel={`Capturar INPC ${MONTHS[m - 1]} ${yr}`}
                        title={`Capturar INPC ${MONTHS[m - 1]} ${yr}`}
                        icon={<Plus className="w-3 h-3" aria-hidden="true" />}
                        className={c153}
                      />
                    ) : '-'
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}
