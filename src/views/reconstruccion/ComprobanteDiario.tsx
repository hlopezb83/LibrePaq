import { useEffect,useRef,useState } from 'react';
import { Button } from '../../components/ui/Button';
import { bankOptions,candidates,documentPlan,usableAccounts,type BankOption,type Candidate,type Category,type Proposal } from '../../lib/rebuild-documents';
import type { PostingList,DocumentChoice } from '../../lib/rebuild-posting';
import { presentMoney } from '../../shared/rebuild-comparison';
import { TablaEjercicio,Celda } from './TablaEjercicio';
import { DesgloseComision } from './ComisionTransferencia';

const field='mt-1 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
type Detail=NonNullable<PostingList['pending']>['detail'];
const types={deferred:'Factura PPD',credit:'Nota de crédito',payment:'Complemento de pago',paid:'Factura PUE'};

export function DetallePoliza({x,d,documents}:{x:PostingList;d:Detail;documents?:readonly {id:string;label:string}[]}) {
  const s=d.source??d.invoiceSource;
  const a=d.settlement;
  const usd=d.currency==='USD'||(a?.kind==='foreign' && a.bankCurrency==='USD');
  return <>
    {d.restricted && <p>El detalle del movimiento requiere acceso bancario.</p>}
    {d.date && <p>{d.date} · Periodo {d.period}</p>}
    {s && <div className="wrap-anywhere">
      <p>{s.foreign?'Invoice extranjera':'CFDI'} · {s.direction} · {s.name} · {s.folio} · {s.uuid}</p>
      <p>{a?.kind==='payment'||a?.kind==='group'?'Importe del pago':'Total del comprobante'} · {presentMoney(s.total)} {d.currency}
        {d.currency==='USD' && <> · {presentMoney(s.totalMxn)} MXN</>}</p>
      {s.foreign && <p>Dictamen al preparar · {s.decision??'Pendiente'}. Revisa el estado actual en Dictámenes del despacho.</p>}
    </div>}
    {a && <div className="wrap-anywhere space-y-1 rounded bg-slate-50 p-2">
      <strong>{a.kind==='standalone'?'Comisión bancaria independiente':a.kind==='group'?'Complemento de pago agrupado':a.kind==='foreign'?'Pago de invoice extranjera':types[a.kind]}{a.kind==='payment' && ' · Parcialidad '+a.partial}</strong>
      {a.kind==='group' && <>
        <p>Desglose de {a.items.length} facturas · Diferencia cambiaria neta {presentMoney(a.fx)} MXN</p>
        {a.items.map(i=><div className="border-t py-1" key={i.invoice}>
          <p>Factura {i.invoice} · Parcialidad {i.partial}</p>
          <p>Saldo anterior {presentMoney(i.before)} − Aplicación {presentMoney(i.amount)} = Saldo restante {presentMoney(i.after)} {d.currency}</p>
          <p>IVA al pago {presentMoney(i.vat)} MXN · Retenido {presentMoney(i.withheldVat)} MXN</p>
          {usd && <p>TC histórico {i.bookRate} · Pago {presentMoney(i.paidMxn)} MXN · Diferencia {presentMoney(i.fx)} MXN</p>}
        </div>)}
      </>}
      {a.kind==='standalone' && a.bankDate && <p>Fecha de la comisión {a.bankDate} · Fecha del IVA {a.vatBank?.date}</p>}
      {a.kind==='standalone' && a.vatBank && <p>Movimiento de IVA · {a.vatBank.label} · {a.vatBank.line}</p>}
      {a.kind==='standalone' && <DesgloseComision fee={a.fee} documents={documents}/>}
      {a.kind!=='standalone' && a.kind!=='paid' && a.kind!=='group' && <>
        <p>Factura · {a.invoice}</p>
        <p>Saldo anterior {presentMoney(a.before)} − Aplicación {presentMoney(a.amount)} = Saldo restante {presentMoney(a.after)} {d.currency}</p>
      </>}
      {a.kind==='foreign' && <>
        <DesgloseComision fee={a.fee} documents={documents}/>
        <p>Salida del banco · {presentMoney(a.bankAmount)} {a.bankCurrency}
          {a.bankCurrency==='USD' && <> · {presentMoney(a.paidMxn)} MXN</>}</p>
        {a.bankCurrency==='USD' && <p>TC del banco · {a.bankRate} MXN por USD</p>}
        {a.equivalence && <p>Equivalencia de la transferencia · {a.equivalence.includes('.')?a.equivalence.replace(/\.?0+$/,''):a.equivalence} MXN por USD</p>}
        <p>Saldo aplicado al valor histórico · {presentMoney(a.bookAmount)} MXN · Diferencia cambiaria {presentMoney(a.fx)} MXN</p>
        <p>Soporte original de la invoice · {documents?.find(doc=>doc.id===a.invoiceSupport)?.label??a.invoiceSupport}</p>
        <p>Versión de la revisión fiscal · {a.reviewVersion}</p>
      </>}
      {a.kind!=='credit' && <>
        <p>Movimiento ya registrado en bancos · {a.label??a.clearing}</p>
        <p>Se aplica la cuenta transitoria. El saldo bancario se conserva.</p>
        <details><summary>Rastrear el movimiento</summary><p>Estado · {a.statement}</p><p>Línea · {a.line}</p>
          <p>Soporte · {a.support}</p></details>
      </>}
      {a.kind==='payment' && d.currency==='USD' && <>
        <p>Importe histórico {presentMoney(a.bookAmount)} MXN · Pago {presentMoney(a.paidMxn)} MXN</p>
        <p>Diferencia cambiaria · {presentMoney(a.fx)} MXN {Number(a.fx)>0?'(utilidad)':Number(a.fx)<0?'(pérdida)':''}</p>
      </>}
      {a.kind==='payment' && Number(a.vat)>0 && <>
        <p>IVA al pago · {presentMoney(a.vat)} MXN · IVA retenido · {presentMoney(a.withheldVat)} MXN</p>
        {d.currency==='USD' && <p>Importes históricos · IVA {presentMoney(a.bookVat)} MXN · IVA retenido {presentMoney(a.bookWithheldVat)} MXN</p>}
        {s?.direction==='RECIBIDO' && Number(a.withheldVat)>0 && <p>El IVA retenido queda separado hasta verificar su entero.</p>}
      </>}
    </div>}
    {d.currency==='USD' && <p>{a?.kind==='foreign'?'TC histórico de la invoice':'Tipo de cambio'} · {d.rate} MXN por USD</p>}
    {d.valuation && <div className="space-y-1 wrap-anywhere rounded bg-slate-50 p-2">
      <strong>Valuación de cartera · {d.valuation.rate} MXN por USD</strong>
      {d.valuation.items.map(i=><div key={i.invoice} className="border-t py-1">
        <p>Factura {i.invoice} · Cuenta {x.accounts.find(c=>c.id===i.account)?.code}</p>
        <p>Saldo {presentMoney(i.balance)} USD · Valor histórico {presentMoney(i.bookBalance)} MXN · Valor al cierre {presentMoney(i.valued)} MXN</p>
        <p>Diferencia {presentMoney(i.fx)} MXN</p>
      </div>)}
      <p>Efecto neto en el resultado · {presentMoney(d.valuation.fx)} MXN</p>
      {!d.lines?.length && <p>Los importes coinciden. Solo se registra la constancia de revisión.</p>}
      <p>Al aprobar, se cerrará la captura de pólizas y comprobantes del ejercicio. Verifica la evidencia de diciembre y el tipo de cambio antes de continuar.</p>
    </div>}
    {!!d.lines?.length && <TablaEjercicio title={'Partidas en MXN · '+d.lines.length} rows={d.lines}
      columns={['Cuenta',...(usd?['Original USD']:[]),'Cargo','Abono']} row={(line,i)=>{
        const account=x.accounts.find(a=>a.id===line.account);
        return <tr key={line.account+i}><th scope="row">{account?.code} · {account?.name}</th>
          {usd && <Celda label="Original USD">{line.nominal?
            presentMoney(line.nominal)+(line.rate?' · TC '+line.rate:''):'Solo MXN'}</Celda>}
          <Celda label="Cargo">{presentMoney(line.debit)}</Celda><Celda label="Abono">{presentMoney(line.credit)}</Celda></tr>;
      }}/>}
  </>;
}

export function ComprobanteDiario({x,onReady}:{x:PostingList;onReady:(choice?:DocumentChoice)=>void}) {
  const [term,setTerm]=useState('');
  const [kind,setKind]=useState<Category|'all'>('all');
  const [options,setOptions]=useState<BankOption[]>();
  const [bank,setBank]=useState<BankOption>();
  const [page,setPage]=useState<{items:Candidate[];offset:number}>();
  const [d,setDoc]=useState<Candidate>();
  const [operation,setOperation]=useState('');
  const [counter,setCounter]=useState('');
  const [plan,setPlan]=useState<Proposal>();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState(false);
  const seq=useRef(0);
  useEffect(()=>()=>{seq.current++;},[]);
  function reset(doc?:Candidate) {
    onReady();setPlan(undefined);setError(false);setDoc(doc);setOperation('');setCounter('');setBank(undefined);setOptions(undefined);
  }
  async function choose(item:Candidate) {
    reset(item);
    if(item.kind!=='paid' && item.kind!=='payment') return;
    const ticket=++seq.current;
    setWorking(true);
    try {
      const list=await bankOptions(x,item);
      if(seq.current===ticket) setOptions(list);
    } catch { if(seq.current===ticket) setError(true); }
    finally { if(seq.current===ticket) setWorking(false); }
  }
  async function run(offset?:number) {
    const ticket=++seq.current;
    setWorking(true);setError(false);
    try {
      if(offset!==undefined) {
        reset();setPage(undefined);
        const items=await candidates(x,term.trim(),offset,kind);
        if(seq.current===ticket) setPage({items,offset});
      } else if(d) {
        const choice:DocumentChoice=d.kind==='credit'?{id:d.id}:bank?
          {id:d.id,line:bank.line,clearing:bank.clearing,...(d.kind==='paid'?{operation}:{})}:
          {id:d.id,operation,counter};
        const proposal=await documentPlan(x,d,choice);
        if(seq.current===ticket) {setPlan(proposal);onReady(choice);}
      }
    } catch {
      if(seq.current===ticket) {setError(true);setPlan(undefined);onReady();}
    } finally { if(seq.current===ticket) setWorking(false); }
  }
  const purchase=d?.direction==='RECIBIDO';
  const sides:('operation'|'counter')[]=d?.kind==='credit' || d?.kind==='payment'?[]:d?.kind==='paid'?['operation']:['operation','counter'];
  const needsBank=d?.kind==='payment' || d?.kind==='paid';
  return <fieldset disabled={working} className="min-w-0 space-y-2">
    <legend>Comprobantes de la bóveda ADD</legend>
    <label className="block">Tipo de documento
      <select className={field + ' erp-select-standalone'} name="postCategory" value={kind}
        onChange={e=>{reset();setPage(undefined);setKind(e.target.value as Category|'all');}}>
        <option value="all">Todos los pendientes</option>
        {Object.entries(types).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
    <label>Folio, UUID o nombre
      <input className={field} name="postSearch" maxLength={100} value={term}
        onChange={e=>{reset();setPage(undefined);setTerm(e.target.value);}}/></label>
    <Button onClick={()=>void run(0)}>Buscar comprobantes</Button>
    {working && <p role="status">Verificando comprobantes…</p>}
    {error && <p role="alert">Actualiza el diario. {d?.kind==='payment'?
      'Comprueba el XML del pago, la factura aprobada, la parcialidad, el saldo y el movimiento conciliado.':
      d?.kind==='credit'?'Revisa la relación 01 con la factura aprobada, el saldo, los impuestos y el tipo de cambio.':
      'Verifica la vigencia del comprobante, su moneda y las cuentas de impuestos.'}</p>}
    {page && <div className="space-y-2">
      {!page.items.length && <p role="status">Sin comprobantes pendientes para esta búsqueda.</p>}
      {page.items.slice(0,25).map(i=><div key={i.id} className="wrap-anywhere border-b p-1">
        <label><input type="radio" name="postCfdi" value={i.id} checked={i.id===d?.id} disabled={!!i.warning}
          onChange={()=>void choose(i)}/> {types[i.kind??'deferred']} · {i.date} · {i.name} · {i.folio} · {i.kind!=='payment' && i.total+' '+i.currency+' · '}{i.uuid}</label>
        {i.relation && <p>Factura relacionada · {i.relation}</p>}
        {i.warning && <p>{i.warning}</p>}
      </div>)}
      {page.offset>0 && <Button onClick={()=>void run(page.offset-25)}>Anteriores</Button>}
      {page.items.length>25 && <Button onClick={()=>void run(page.offset+25)}>Siguientes</Button>}
    </div>}
    {d && <>
      {d.kind==='credit' && <p>Se usarán las cuentas de la factura aprobada. Revisa el saldo y los impuestos antes de confirmar.</p>}
      {needsBank && <div>
        <p>Elige el movimiento conciliado que registraste como {purchase?'pago':'cobro'} por identificar.</p>
        {d.kind==='payment' && <p>Se admite una transferencia por complemento, aplicada a una o varias facturas de la misma moneda.</p>}
        {options && !options.length && <p role="status">Sin coincidencias disponibles. Verifica la fecha, el importe, la moneda y la cuenta transitoria en la conciliación.</p>}
        {!!options?.length && <label>Movimiento bancario
          <select className={field + ' erp-select-standalone'} name="postBankLine" value={bank?.line??''}
            onChange={e=>{setBank(options.find(o=>o.line===e.target.value));setPlan(undefined);onReady();setError(false);}}>
            <option value="">Selecciona una línea</option>
            {options.map(o=><option key={o.line} value={o.line}>{o.label}</option>)}
          </select></label>}
      </div>}
      {sides.map(side=>{
        const op=side==='operation';
        const accounts=usableAccounts(x,d,side);
        return <label key={side} className="block">{op?(purchase?'Costo, gasto o activo':'Ingreso')+' en MXN':
          (purchase?'Proveedor':'Cliente')+' en '+d.currency}
          <select className={field + ' erp-select-standalone'} name={'post'+side} value={op?operation:counter}
            onChange={e=>{setPlan(undefined);onReady();setError(false);(op?setOperation:setCounter)(e.target.value);}}>
            <option value="">{accounts.length?'Selecciona una cuenta':'Falta un auxiliar compatible en este libro'}</option>
            {accounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select></label>;
      })}
      <Button disabled={!!plan || (needsBank && !bank) || (sides.includes('operation') && !operation) ||
        (sides.includes('counter') && !counter)} onClick={()=>void run()}>Calcular póliza</Button>
      {plan && <DetallePoliza x={x} d={plan}/>}
    </>}
  </fieldset>;
}
