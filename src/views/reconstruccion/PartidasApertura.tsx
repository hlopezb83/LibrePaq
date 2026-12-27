import { Button } from '../../components/ui/Button';
import { entryTotals, pesos, type NextDiary, type NextLine } from '../../lib/rebuild-next';
import { formatAmount } from '../../shared/rebuild-comparison';
import { reservedFeeAccount } from '../../lib/rebuild-payment-fee';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
export const line=(side:NextLine['side']):NextLine=>({account:'',side,nominal:'',rate:'1'});

export function Partidas({x,lines,update}:{x:NextDiary;lines:NextLine[];update:(next:NextLine[])=>void}) {
  const totals=entryTotals(x,lines);
  const change=(i:number,patch:Partial<NextLine>)=>update(lines.map((item,j)=>i===j?{...item,...patch}:item));
  const options=x.accounts.filter(a=>a.selectable && !reservedFeeAccount(a));
  return <>
    <p>Usa auxiliares distintos. Para dólares, documenta cuántos pesos corresponden a un dólar.
      Los bancos y la cartera de apertura se aplican desde el movimiento verificado.</p>
    {lines.map((l,i)=>{
      const curr=options.find(a=>a.id===l.account)?.currency;
      const value=curr && pesos(l,curr);
      return <div key={i} className="space-y-1 rounded-lg border p-2">
        <div className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr]">
          <label className="min-w-0">Cuenta {i+1}
            <select name={'nextAccount'+i} value={l.account} className={field + ' erp-select-standalone'} onChange={e=>change(i,{
              account:e.target.value,rate:options.find(a=>a.id===e.target.value)?.currency==='USD'?'':'1',nominal:''
            })}>
              <option value="">Selecciona un auxiliar</option>
              {options.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name} · {a.currency}</option>)}
            </select>
          </label>
          <label>Movimiento
            <select name={'nextSide'+i} value={l.side} className={field + ' erp-select-standalone'}
              onChange={e=>change(i,{side:e.target.value==='debit'?'debit':'credit'})}>
              <option value="debit">Cargo</option><option value="credit">Abono</option>
            </select>
          </label>
          <label>Importe {curr}
            <input name={'nextAmount'+i} disabled={!curr} value={l.nominal} inputMode="decimal" className={field}
              onChange={e=>change(i,{nominal:e.target.value})}/>
          </label>
          {curr==='USD' && <label>MXN por USD
            <input name={'nextRate'+i} value={l.rate} inputMode="decimal" className={field}
              onChange={e=>change(i,{rate:e.target.value})}/>
          </label>}
        </div>
        {value && <p>{l.side==='debit'?'Cargo':'Abono'} · {formatAmount(value)} MXN</p>}
        {lines.length>2 && <Button onClick={()=>update(lines.filter((_,j)=>i!==j))}>Quitar partida {i+1}</Button>}
      </div>;
    })}
    <Button disabled={lines.length>=100} onClick={()=>update([...lines,line('debit')])}>Agregar partida</Button>
    <p role="status">{totals?'Cargos '+formatAmount(totals.debit)+' MXN · Abonos '+formatAmount(totals.credit)+' MXN'+
      (totals.valid?'':' · Revisa el descuadre'):'Selecciona cuentas distintas y completa cada importe y tipo de cambio.'}</p>
  </>;
}
