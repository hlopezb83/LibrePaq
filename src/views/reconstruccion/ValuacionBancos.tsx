import { bankProjection, type BankFx } from '../../lib/rebuild-bank-valuation';
import type { NextDiary } from '../../lib/rebuild-next';
import { formatAmount, presentMoney } from '../../shared/rebuild-comparison';
import { Celda, TablaEjercicio } from './TablaEjercicio';

type Props={x:NextDiary;rate:string;checked:boolean;onRate:(v:string)=>void;onCheck:(v:boolean)=>void};
export function ValuacionBancos({x,rate,checked,onRate,onCheck}:Props) {
  const preview=bankProjection(x.fxBalances??[],rate);
  return <fieldset className="space-y-2 rounded border p-3">
    <legend className="font-semibold">Valuación de bancos en dólares</legend>
    <p>Selecciona el soporte de diciembre que documenta el tipo de cambio de cierre. Solo se ajustará el valor en pesos.</p>
    <label className="block">Pesos por dólar al 31 de diciembre de {x.year}
      <input className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" name="nextBankFx" inputMode="decimal"
        value={rate} onChange={e=>onRate(e.target.value)} placeholder="Ej. 19.50"/>
    </label>
    {preview?<div role="status" className="space-y-1">
      {preview.items.map(i=><p key={i.account}>{i.code} · {presentMoney(i.nominal)} USD · Libros {presentMoney(i.bookMxn)} MXN
        {' · Cierre '}{formatAmount(i.final)} MXN · Ajuste {formatAmount(i.change)} MXN</p>)}
      <p>Utilidad cambiaria {formatAmount(preview.gain)} MXN · Pérdida cambiaria {formatAmount(preview.loss)} MXN</p>
    </div>:rate && <p role="alert">Revisa el tipo de cambio y los importes. Usa hasta ocho decimales.</p>}
    <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="nextBankFxChecked" disabled={!preview}
      checked={checked} onChange={e=>onCheck(e.target.checked)}/> Verifiqué el tipo de cambio con el soporte y revisé los saldos en USD y MXN.</label>
  </fieldset>;
}

export function DetalleValuacion({x,fx}:{x:NextDiary;fx:BankFx}) {
  return <div className="space-y-1">
    <p className="font-medium">Valuación previa al cierre · {fx.rate} MXN por USD</p>
    {fx.items.map(i=><p key={i.account}>{i.code} · {presentMoney(i.nominal)} USD · Libros {presentMoney(i.bookMxn)} MXN
      {' · Ajuste '}{presentMoney(i.delta)} MXN · Cierre {presentMoney(i.finalMxn)} MXN</p>)}
    {fx.lines.length?<TablaEjercicio showCount title="Póliza de valuación bancaria" rows={fx.lines}
      columns={['Cuenta','Cargo MXN','Abono MXN']} row={l=>{
        const a=x.accounts.find(a=>a.id===l.account);
        return <tr key={l.account}><th scope="row">{a?.code} · {a?.name}</th>
          <Celda label="Cargo MXN">{presentMoney(l.debit)}</Celda>
          <Celda label="Abono MXN">{presentMoney(l.credit)}</Celda></tr>;
      }}/>:<p>El valor en libros coincide con el de cierre. No se genera póliza de valuación.</p>}
  </div>;
}

export function NominalApertura({x}:{x:NextDiary}) {
  if(!x.openingFx?.length) return null;
  return <section><h4 className="font-semibold">Apertura de bancos en dólares</h4>
    {x.openingFx.map(i=><p key={i.account}>{i.code} · {presentMoney(i.nominal)} USD · Tipo de cambio {i.rate}
      {' · Apertura '}{presentMoney(i.bookMxn)} MXN</p>)}
  </section>;
}
