import type {NextDiary,NextDetail} from '../../lib/rebuild-next';
import {presentMoney} from '../../shared/rebuild-comparison';
import {transferGroups} from '../../lib/rebuild-bank-transfer';
import {DetalleValuacion} from './ValuacionBancos';
import {DetalleReembolso} from './ReembolsoApertura';
import {DetalleTraspasoAnual} from './TraspasoAnual';
import {DetalleTraspaso} from './TraspasoApertura';
import {DetalleEncargos} from './EncargosApertura';
import {DesglosePago} from './AplicacionCartera';
import {Celda,TablaEjercicio} from './TablaEjercicio';

function Origen({x,d}:{x:NextDiary;d:NextDetail}) {
  const p=d.payment;
  if(p?.yearTransfer) return <DetalleTraspasoAnual d={d} x={x}/>;
  if(p?.kind==='refund') return <DetalleReembolso d={d}/>;
  if(p?.kind==='transfer') return <DetalleTraspaso d={d}/>;
  return <DesglosePago x={x} d={d}/>;
}

export function Movimientos({x,d}:{x:NextDiary;d:NextDetail}) {
  if(d.mandates) return <DetalleEncargos x={x} d={d}/>;
  if(d.batch) return <p>Se requiere acceso bancario para ver el desglose.</p>;
  const p=d.payment,[bank,expense,vat]=d.lines;
  const groups=transferGroups(d)??(p?.splitDates && p.vatBank && bank && expense && vat?[
    {title:'Póliza de comisión · '+p.bank.date,lines:[{...bank,nominal:expense.debit,credit:expense.debit},expense]},
    {title:'Póliza de IVA · '+p.vatBank.date,lines:[{...bank,nominal:vat.debit,credit:vat.debit},vat]}
  ]:[{title:'Partidas a valor contable',lines:d.lines}]);
  return <div className="space-y-1">
    <p>{d.date} · Periodo {d.period}</p>
    {d.adjustSat && <div className="space-y-1 wrap-anywhere">
      <p>CFDI cancelado · {d.adjustSat.uuid} · Dictamen {d.adjustSat.packet} de {d.adjustSat.year}</p>
      <p>Se reclasifican {d.adjustSat.amount} MXN de IVA acreditable a pendiente. Se conserva el cargo bancario. El cierre seguirá bloqueado hasta resolver la incidencia fiscal.</p>
    </div>}
    <Origen x={x} d={d}/>
    {d.bankFx && <DetalleValuacion x={x} fx={d.bankFx}/>}
    {d.lines.some(l=>l.bookRounding) && <p>El redondeo en pesos conserva el valor del saldo pendiente al tipo de cambio de cierre. Los dólares y el cargo del banco se mantienen.</p>}
    {d.gain!==undefined && <p>Resultado a trasladar · {presentMoney(d.gain)} MXN</p>}
    {groups.map(g=><TablaEjercicio key={g.title} showCount title={g.title} rows={g.lines}
      columns={['Cuenta','Nominal','Tipo de cambio','Cargo MXN','Abono MXN']} row={l=>{
        const a=x.accounts.find(a=>a.id===l.account);
        return <tr key={l.account+(l.bookRounding?'/ajuste':'')}><th scope="row">{a?.code} · {a?.name}{l.bookRounding?' · Redondeo del saldo en MXN':''}</th>
          <Celda label="Nominal">{l.nominal?presentMoney(l.nominal)+' '+l.currency:'—'}</Celda>
          <Celda label="Tipo de cambio">{l.currency==='USD'?l.rate:'—'}</Celda>
          <Celda label="Cargo MXN">{presentMoney(l.debit)}</Celda>
          <Celda label="Abono MXN">{presentMoney(l.credit)}</Celda></tr>;
      }}/>)}
  </div>;
}
