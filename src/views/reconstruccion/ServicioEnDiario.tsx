import type {MixedHistory} from '../../lib/rebuild-bank-pair';

export function ServicioEnDiario({service:s}:{service:MixedHistory}){
  const group=s.special;
  return <div className="space-y-1 wrap-anywhere">
    {s.reverse && <p className="font-medium">Reversión del servicio · Solicitud original {s.reverse}</p>}
    <p>Servicio del CFDI {s.uuid} · Base {s.base} e IVA {s.vat} MXN</p>
    {group?<details>
      <summary className="cursor-pointer">{group.banks[0]?.bank.currency==='USD'?'Pago en USD':'Pago agrupado'} ·
        Conceptos {group.services.length} · Egresos {group.banks.length}</summary>
      {group.services.map(({item,account})=><p key={item.n}>Concepto {item.n} · {item.description} · {account.code} ·
        Base {item.base} e IVA {item.vat} MXN</p>)}
      {group.banks.map(({bank,rate,mxn})=><p key={bank.line}>{bank.date} · {bank.amount} {bank.currency}
        {bank.currency==='USD' && ' · TC '+rate+' · '+mxn+' MXN'} · Movimiento {bank.line}</p>)}
      <p>Consulta los soportes en «Otros servicios del CFDI bancario».</p>
    </details>:<p>Concepto {s.n} · {s.description} · Movimiento {s.line}</p>}
  </div>;
}
