import { memo, useId, useMemo, useRef, useState } from 'react';
import { getButtonClasses } from '../../components/ui/Button';

const field = 'mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const sel = field + ' erp-select-standalone';

export type Partida = { id: string; label: string; search: string };
type Props = {
  name: string;
  label: string;
  options: Partida[];
  hint: string;
  onChoose?: (value: string) => void;
};
const pageSize = 25;

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/,/g,'').trim();
}

export function indicePartida(id: string, label: string): Partida {
  return { id, label, search:normalize(label) };
}

export function filtrarPartidas(options: Partida[], query: string) {
  const input = normalize(query);
  if (!input) return options;
  const terms = input.split(/\s+/);
  return options.filter(option => terms.every(term => option.search.includes(term)));
}

export const SelectorPartida = memo(function SelectorPartida(props: Props) {
  return props.options.length <= pageSize ? <label className="block text-xs font-medium text-slate-700">{props.label}<select className={sel} name={props.name} required defaultValue=""
    onChange={event => props.onChoose?.(event.target.value)}>
    <option value="" disabled>{props.options.length ? 'Selecciona una opción' : 'Sin opciones disponibles'}</option>
    {props.options.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
  </select></label> : <Busqueda {...props} />;
});

function Busqueda({ name, label, options, hint, onChoose }: Props) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const [query,setQuery] = useState('');
  const [page,setPage] = useState(0);
  const [selected,setSelected] = useState('');
  const matches = useMemo(()=>filtrarPartidas(options,query),[options,query]);
  const start = page * pageSize;
  const visible = matches.slice(start,start+pageSize);
  const chosen = visible.find(item=>item.id === selected);

  // Las palabras de búsqueda no forman parte de la solicitud ni del acuse.
  // Cambiar la búsqueda o de página invalida la elección anterior en este campo.
  function choose(value: string) {
    setSelected(value);
    // No borrar otras aplicaciones mientras se afina la búsqueda de la primera.
    // El selector obligatorio queda vacío hasta que se elija explícitamente.
    if (value) onChoose?.(value);
  }
  function filter(value: string) {
    setQuery(value);
    setPage(0);
    choose('');
  }
  function go(next: number) {
    setPage(next);
    choose('');
    select.current?.focus();
  }
  return <div className="my-2 min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-xs">
    <label data-search="true" className="block font-medium text-slate-700">Buscar · {label.toLowerCase()}
      <input type="search" className={field} autoComplete="off" value={query} placeholder={hint} maxLength={160}
        aria-controls={id} aria-describedby={id+'-result'}
        onChange={event=>filter(event.target.value)}
        onKeyDown={event=>{
          if (event.nativeEvent.isComposing) return;
          if (event.key==='Escape') { event.preventDefault(); filter(''); }
          if (event.key==='Enter' || event.key==='ArrowDown') { event.preventDefault(); select.current?.focus(); }
        }}/>
    </label>
    <p id={id+'-result'} role="status" className="text-xs text-slate-600 tabular-nums">
      {matches.length ? (start+1)+' a '+(start+visible.length)+' de '+matches.length+' resultados' :
        'Sin coincidencias. Prueba con menos palabras.'}
    </p>
    <label className="block font-medium text-slate-700">{label}<select className={sel} id={id} name={name} required value={chosen?.id ?? ''} ref={select}
      aria-describedby={id+'-result'} onChange={event=>choose(event.target.value)}>
      <option value="" disabled>Selecciona una opción</option>
      {visible.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
    </select></label>
    {chosen && <p className="wrap-anywhere text-xs text-slate-700">{chosen.label}</p>}
    {matches.length>pageSize && <div role="group" aria-label={'Resultados de '+label.toLowerCase()} className="flex flex-wrap gap-2">
      <button type="button" className={getButtonClasses('secondary', 'sm')} disabled={page===0} onClick={()=>go(page-1)}>Anteriores</button>
      <button type="button" className={getButtonClasses('secondary', 'sm')} disabled={start+pageSize>=matches.length} onClick={()=>go(page+1)}>Siguientes</button>
    </div>}
  </div>;
}
