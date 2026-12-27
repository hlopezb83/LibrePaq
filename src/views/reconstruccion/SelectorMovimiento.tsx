import {useMemo,useState} from 'react';
import {Button} from '../../components/ui/Button';
import { c39 } from '../../components/ui/cls';

type Line={line:string;statement:string;label:string;date:string;currency:string;amount?:string;nominal?:string};
type Props={lines:readonly Line[];value:string;name:string;label:string;placeholder:string;
  onChange:(id:string)=>void;filterName?:string;alwaysSearch?:boolean};
const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const pageSize=100;

export function filterBank<T extends Line>(lines:readonly T[],filter:string) {
  const terms=filter.toLowerCase().replaceAll(',','').trim().split(/\s+/).filter(Boolean);
  if(!terms.length) return lines;
  return lines.filter(l=>{
    const text=[l.label,l.amount??l.nominal,l.line,l.statement,l.date,l.currency].join(' ').toLowerCase().replaceAll(',','');
    return terms.every(term=>text.includes(term));
  });
}

export function movementPage<T extends Line>(lines:readonly T[],page:number) {
  const max=Math.max(0,Math.ceil(lines.length/pageSize)-1);
  const current=Math.max(0,Math.min(page,max));
  const start=current*pageSize;
  return {current,max,start,rows:lines.slice(start,start+pageSize)};
}

export function SelectorMovimiento({name,label,placeholder,value,lines,onChange,filterName,alwaysSearch}:Props) {
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const filtered=useMemo(()=>filterBank(lines,query),[lines,query]);
  const {current,max,start,rows}=movementPage(filtered,page);
  // El identificador completo también distingue referencias, fechas e importes repetidos.
  const move=(index:number)=>{onChange('');setPage(index);};
  return <div className="min-w-0 space-y-1">
    {(alwaysSearch || lines.length>25 || query) && <>
      <label className="block">Buscar por fecha, banco, referencia o importe · {label}
        <input type="search" className={field} name={filterName??name+'Filter'} value={query}
          onChange={e=>{setQuery(e.target.value);move(0);}}/></label>
      <p role="status">{filtered.length===1?'1 movimiento coincide':filtered.length+' movimientos coinciden'}.
        {!!max && ' Se muestran del '+(start+1)+' al '+(start+rows.length)+'.'}</p>
      {!!max && <div role="group" aria-label={'Páginas de '+label} className={c39}>
        <Button type="button" name={name+'Prev'} disabled={!current} onClick={()=>move(current-1)}>Movimientos anteriores</Button>
        <Button type="button" name={name+'Next'} disabled={current===max} onClick={()=>move(current+1)}>Siguientes movimientos</Button>
      </div>}
    </>}
    <label className="block">{label}
      <select className={field + ' erp-select-standalone'} name={name} value={value} onChange={e=>onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {rows.map(l=><option key={l.line} value={l.line}>{l.label} · {l.line}</option>)}
      </select>
    </label>
  </div>;
}
