import { useState, type ReactNode } from 'react';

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
    <div key={current} className={showCount && rows.length<=3?'overflow-auto':
      rows.length<=13 ? 'max-h-96 overflow-auto sm:max-h-none' : 'max-h-96 overflow-auto'}
      tabIndex={0} role="region" aria-label={title}>
      <table className="w-full text-right text-sm tabular-nums sm:min-w-xl sm:[&_th]:px-2 sm:[&_td]:px-2
        max-sm:block max-sm:[&_tbody]:block max-sm:[&_caption]:block max-sm:[&_thead]:sr-only
        max-sm:[&_tr]:block max-sm:[&_tr]:py-2 max-sm:[&_tr]:border-t max-sm:[&_th]:text-left
        max-sm:[&_td]:flex max-sm:[&_td]:justify-between max-sm:[&_td]:gap-2 max-sm:[&_td]:py-0.5
        [&_td]:wrap-anywhere [&_th]:wrap-anywhere sm:[&_tr]:border-b sm:[&_td]:py-2">
        <caption className={hideTitle ? 'sr-only' : 'pb-2 text-left font-medium'}>{title}</caption>
        <thead className="sticky top-0 bg-white"><tr>{columns.map(name => <th scope="col" key={name}>{name}</th>)}</tr></thead>
        <tbody>{rows.slice(start,start+perPage).map((item,i) => row(item,start+i))}</tbody>
      </table>
    </div>
    {last > 0 && <div role="group" aria-label={'Páginas · '+title} className="flex flex-wrap items-center gap-2">
      <button type="button" className="rounded border px-3 py-2" disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button>
      <span role="status">{start+1} a {Math.min(start+perPage,rows.length)} de {rows.length}</span>
      <button type="button" className="rounded border px-3 py-2" disabled={current===last} onClick={()=>setPage(current+1)}>Siguiente</button>
    </div>}
  </>;
}

export function Celda({label,children}:{label:string;children:ReactNode}) {
  return <td><span aria-hidden="true" className="shrink-0 text-slate-600 sm:hidden">{label}</span>{children}</td>;
}
