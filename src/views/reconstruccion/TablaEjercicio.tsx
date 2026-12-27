import { useState, type ReactNode } from 'react';
import { getButtonClasses } from '../../components/ui/Button';
import { TableShell } from '../../components/ui/TableShell';
import { c234 } from '../../components/ui/cls';

type Props<T> = {
  rows: readonly T[];
  title: string;
  columns: string[];
  row: (item: T, index: number) => ReactNode;
  hideTitle?: boolean;
  showCount?: boolean;
};
const perPage = 25;

// El número de renglón siempre corresponde al orden del estado completo.
// La selección se conserva en el padre al cambiar de página.
export function TablaEjercicio<T>({ rows, title, columns, row, hideTitle, showCount }: Props<T>) {
  const [page,setPage] = useState(0);
  const last = Math.ceil(rows.length/perPage)-1;
  const current = Math.min(page,last);
  const start = current * perPage;
  if (!rows.length) return null;
  return <>
    {showCount && rows.length>3 && <p className={'text-xs text-slate-600 '+(rows.length<=13?'sm:hidden':'')}>
      {rows.length} renglones. Desplázate dentro de la tabla para revisar los siguientes.
    </p>}
    <div key={current} className="space-y-1.5">
      {!hideTitle && <p className={c234}>{title}</p>}
      <TableShell caption={hideTitle ? title : 'Detalle de ' + title} stickyHeader={!(showCount && rows.length<=3) && rows.length>13}
        maxHeightClassName={rows.length<=13 ? 'max-h-96 sm:max-h-none' : 'max-h-96'}
        tableClassName="text-right text-xs font-mono tabular-nums sm:min-w-xl sm:[&_th]:px-2 sm:[&_td]:px-2
          max-sm:block max-sm:[&_tbody]:block max-sm:[&_thead]:sr-only
          max-sm:[&_tr]:block max-sm:[&_tr]:py-2 max-sm:[&_tr]:border-t max-sm:[&_tr]:border-slate-200 max-sm:[&_th]:text-left
          max-sm:[&_td]:flex max-sm:[&_td]:justify-between max-sm:[&_td]:gap-2 max-sm:[&_td]:py-0.5
          [&_td]:wrap-anywhere [&_th]:wrap-anywhere sm:[&_tr]:border-b sm:[&_tr]:border-slate-200 sm:[&_td]:py-2">
        <thead className="sticky top-0 bg-slate-50 font-sans text-slate-600"><tr>{columns.map(name => <th scope="col" className="font-semibold py-2" key={name}>{name}</th>)}</tr></thead>
        <tbody>{rows.slice(start,start+perPage).map((item,i) => row(item,start+i))}</tbody>
      </TableShell>
    </div>
    {last > 0 && <div role="group" aria-label={'Páginas · '+title} className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" className={getButtonClasses('secondary', 'sm')} disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button>
      <span role="status" className="text-slate-600 tabular-nums">{start+1} a {Math.min(start+perPage,rows.length)} de {rows.length}</span>
      <button type="button" className={getButtonClasses('secondary', 'sm')} disabled={current===last} onClick={()=>setPage(current+1)}>Siguiente</button>
    </div>}
  </>;
}

export function Celda({label,children}:{label:string;children:ReactNode}) {
  return <td><span aria-hidden="true" className="shrink-0 text-slate-600 sm:hidden">{label}</span>{children}</td>;
}
