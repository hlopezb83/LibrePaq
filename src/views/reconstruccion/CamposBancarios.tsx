import { getButtonClasses } from '../../components/ui/Button';
import { SelectorPartida, indicePartida, type Partida } from './SelectorPartida';
import type { CashAction } from '../../lib/rebuild-cash';
import { groupAmounts, presentMoney, type RebuildCash } from '../../shared/rebuild-comparison';

const field = 'mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const sel = field + ' erp-select-standalone';

type Choice = { id:string; label:string };
type Props = {
  action: CashAction;
  review: boolean;
  unavailable: string;
  pending: Choice[];
  accounts: Choice[];
  supports: Choice[];
  rows: number;
  setRows: (n:number)=>void;
  transits: Choice[];
  lines: Partida[];
  firstLine: string;
  setFirstLine: (v:string)=>void;
  group: {lines:Partida[];movements:Partida[];direction:string;key:string};
  preview: boolean;
  year: number;
};

function select(name: string, label: string, options: Choice[]) {
  return <label className="block font-medium text-slate-700">{label}<select className={sel} required name={name} defaultValue="">
    <option value="" disabled>{options.length ? 'Selecciona una opción' : 'Sin opciones disponibles'}</option>
    {options.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
  </select></label>;
}
function money(name: string, title: string, rate = false, signed = false) {
  return <label className="block font-medium text-slate-700">{title}<input className={field + ' font-mono tabular-nums'} name={name} type="text" inputMode="decimal" required
    pattern={(signed ? '-?' : '') + '[0-9]{1,15}([.][0-9]{1,' + (rate ? 8 : 2) + '})?'}
    placeholder={rate ? '1 en MXN' : '0.00'} /></label>;
}
export function pendingOptions(cash: RebuildCash, action: CashAction, banks: Map<string,string>): Choice[] {
  if (action === 'reviewOpening') return cash.openings.filter(o => o.status === 'pending').map(o => ({
    id: o.proposal, label: [banks.get(o.accountId),o.date,o.nominal,o.currency,'TC',o.rate,'=',o.mxn,'MXN'].join(' ')
  }));
  const lines = new Map(cash.lines.map(l => [l.id,l]));
  if (action === 'reviewTransit') return (cash.clearances ?? []).filter(c => c.status === 'pending').map(c => {
    const l = lines.get(c.line)!;
    return { id:c.proposal, label: [c.transitId,banks.get(l.accountId),l.sourceKey,l.amount,l.currency].join(' · ') };
  });
  return cash.groups.filter(g => g.status === 'pending').map(g => {
    const first = lines.get(g.parts[0]!.line)!;
    const total = groupAmounts(g);
    return { id:g.proposal, label: [banks.get(first.accountId),first.sourceKey,
      first.amount.startsWith('-') ? 'Salida' : 'Entrada',total.nominal,first.currency,
      first.currency === 'USD' ? '· '+total.mxn+' MXN' : '',g.proposal.slice(0,8)].join(' ') };
  });
}

export function CamposBancarios({action,review,unavailable,pending,accounts,supports,rows,setRows,
  transits,lines,firstLine,setFirstLine,group,preview,year}:Props) {
  return (<fieldset key={action} className="mt-2 space-y-2.5 text-xs text-slate-700" disabled={!!preview || !!unavailable} hidden={!!unavailable}>
    {review ? <>
      {select('proposal','Propuesta pendiente',pending)}
      {select('decision','Decisión',[{id:'approve',label:'Aprobar en el borrador'},{id:'reject',label:'Rechazar y liberar'}])}
    </> : <>
      {(action === 'opening' || action === 'record') && <>
        {select('accountId','Cuenta del borrador',accounts)}
        <label className="block font-medium text-slate-700">Fecha<input className={field} name="date" type="date" required min={year+'-01-01'} max={year+'-12-31'} /></label>
      </>}
      {action === 'record' && <>
        <label className="block font-medium text-slate-700">Referencia única de origen<input className={field} required name="sourceKey" maxLength={100}/></label>
        {money('amount','Importe en moneda de la cuenta (negativo para salidas)',false,true)}
      </>}
      {action === 'opening' && <>
        <p className="text-slate-600">Usa el inicio del ejercicio o el alta efectiva de una cuenta nueva. El inicio de uso del ERP no genera una segunda apertura.</p>
        {money('bankBalance','Saldo del banco',false,true)}
        {money('nominal','Saldo contable en moneda de la cuenta',false,true)}
        {money('rate','Tipo de cambio a pesos',true)}
        {money('mxn','Saldo contable en MXN',false,true)}
        {Array.from({length:rows},(_,i) => <fieldset key={i} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"><legend className="px-1 font-semibold text-slate-800">Partida en tránsito {i+1}</legend>
          <label className="block font-medium text-slate-700">Referencia<input className={field} required name={'id'+i} maxLength={120}/></label>
          {money('amount'+i,'Ajuste con signo',false,true)}
          {select('proof'+i,'Soporte del ajuste',supports)}
        </fieldset>)}
      </>}
      {action === 'clearTransit' && <>
        {select('item','Partida de apertura',transits)}
        <SelectorPartida name="line" label="Movimiento del banco" options={lines} hint="Cuenta, fecha, referencia o importe" />
        <p className="text-slate-600">Se vincula el movimiento a la apertura sin crear otra póliza.</p>
      </>}
      {action === 'allocate' && <>
        <p className="text-slate-600">Agrupa movimientos de la misma cuenta y sentido. Cada importe parcial reserva únicamente lo indicado.</p>
        <p className="text-xs text-slate-600">El primer movimiento filtra la cuenta y el sentido de las siguientes aplicaciones.
          Al cambiar de grupo, vuelve a seleccionar las partidas compatibles.</p>
        {firstLine && !group.movements.length && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">No hay partidas disponibles para este sentido.</p>}
        {Array.from({length:rows+1},(_,i) => <fieldset key={i} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"><legend className="px-1 font-semibold text-slate-800">Aplicación {i+1}</legend>
          <SelectorPartida key={i===0 ? 'first' : group.key} name={'line'+i} label="Movimiento disponible"
            options={i===0 ? lines : group.lines} onChoose={i===0 ? setFirstLine : undefined}
            hint="Cuenta, fecha, referencia o importe" />
          <SelectorPartida key={'movement/'+group.direction} name={'movement'+i} label="Partida original disponible"
            options={group.movements} hint="Póliza, partida o importe en MXN" />
          {money('nominal'+i,'Importe en moneda bancaria')}
          {money('rate'+i,'Tipo de cambio a pesos',true)}
          {money('mxn'+i,'Equivalente en MXN')}
        </fieldset>)}
      </>}
      {(action === 'opening' || action === 'allocate') && <div className="flex flex-wrap gap-2">
        <button type="button" className={getButtonClasses('secondary', 'sm')} disabled={rows>=99} onClick={()=>setRows(rows+1)}>
          {action === 'opening' ? 'Agregar partida en tránsito' : 'Agregar aplicación'}</button>
        <button type="button" className={getButtonClasses('ghost', 'sm')} disabled={!rows} onClick={()=>setRows(rows-1)}>Quitar última</button>
      </div>}
    </>}
    {(review || action === 'allocate' || action === 'clearTransit') &&
      <label className="block font-medium text-slate-700">Motivo<input className={field} required name="reason" minLength={8} maxLength={300} /></label>}
    {select('evidence','Documento de respaldo',supports)}
    <button type="submit" className={getButtonClasses('primary', 'sm')}>Revisar datos</button>
  </fieldset>
  );
}

export function opcionesDistribucion(cash: RebuildCash, banks: Map<string,string>) {
  const available = cash.lines.filter(l => !/^0([.]0+)?$/.test(l.remaining) &&
    !(l.currency==='USD' && !/^0([.]0+)?$/.test(l.reserved)));
  const lines = available.map(l => ({
    ...indicePartida(l.id,[banks.get(l.accountId),l.date,l.sourceKey,l.amount.startsWith('-') ? 'Salida' : 'Entrada',
      l.remaining,l.currency].join(' ')),
    account:l.accountId, direction:l.amount.startsWith('-') ? 'out' : 'in'
  }));
  const movements = cash.movements.filter(m => !m.posted && !/^0([.]0+)?$/.test(m.remaining)).map(m => ({
    ...indicePartida(m.id,[m.journal,m.id,m.direction === 'out' ? 'Abono' : 'Cargo',presentMoney(m.remaining),'MXN'].join(' ')),
    direction:m.direction
  }));
  return {lines,movements};
}

export function limitarDistribucion({ lines,movements }: ReturnType<typeof opcionesDistribucion>, first: string) {
  const origin = lines.find(l=>l.id===first);
  if (!origin) return {lines,movements,key:'',direction:''};
  return {
    lines:lines.filter(l=>l.account===origin.account && l.direction===origin.direction),
    movements:movements.filter(m=>!m.direction || m.direction===origin.direction),
    key:origin.account+'/'+origin.direction,direction:origin.direction
  };
}
