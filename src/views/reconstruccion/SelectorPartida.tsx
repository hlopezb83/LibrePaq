import { memo, useId, useMemo, useRef, useState } from 'react';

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
  return props.options.length <= pageSize ? <label>{props.label}<select name={props.name} required defaultValue=""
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
  return <div className="my-2 min-w-0 space-y-1 rounded-lg border p-2">
    <label data-search="true">Buscar · {label.toLowerCase()}
      <input type="search" autoComplete="off" value={query} placeholder={hint} maxLength={160}
        aria-controls={id} aria-describedby={id+'-result'}
        onChange={event=>filter(event.target.value)}
        onKeyDown={event=>{
          if (event.nativeEvent.isComposing) return;
          if (event.key==='Escape') { event.preventDefault(); filter(''); }
          if (event.key==='Enter' || event.key==='ArrowDown') { event.preventDefault(); select.current?.focus(); }
        }}/>
    </label>
    <p id={id+'-result'} role="status" className="text-xs text-slate-600">
      {matches.length ? (start+1)+' a '+(start+visible.length)+' de '+matches.length+' resultados' :
        'Sin coincidencias. Prueba con menos palabras.'}
    </p>
    <label>{label}<select id={id} name={name} required value={chosen?.id ?? ''} ref={select}
      aria-describedby={id+'-result'} onChange={event=>choose(event.target.value)}>
      <option value="" disabled>Selecciona una opción</option>
      {visible.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
    </select></label>
    {chosen && <p className="wrap-anywhere text-sm">{chosen.label}</p>}
    {matches.length>pageSize && <div role="group" aria-label={'Resultados de '+label.toLowerCase()}>
      <button type="button" disabled={page===0} onClick={()=>go(page-1)}>Anteriores</button>
      <button type="button" disabled={start+pageSize>=matches.length} onClick={()=>go(page+1)}>Siguientes</button>
    </div>}
  </div>;
}
