import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as pilot from '../src/lib/rebuild-year';
import { entryTotals, loadNext, nextAccess, nextSteps, pesos, readNext, sendNext,
  type NextCommand,type NextDiary,type NextLine,type NextDetail } from '../src/lib/rebuild-next';
import { DiarioApertura } from '../src/views/reconstruccion/AperturaEjercicio';
import { withLocalQueries } from './supabase-lecturas-locales';

const uuid=()=>crypto.randomUUID();
const scope={company:'apertura',year:2027,permission:'prepare' as const};
const prep=uuid(),expense=uuid(),provider=uuid(),bank=uuid(),proof=uuid();
const date='2027-12-31',at='2027-12-31T18:00:00Z',reason='Comprobé el importe y el soporte de la póliza';
const book:NextDiary={
  portfolio:[],receipts:[],bankLines:[],
  ...scope,simulation:true,owner:false,enabled:true,book:uuid(),generation:2,revision:0,
  closed:false,closeBlocked:false,nextBook:null,digest:'a'.repeat(64),history:[],alerts:[],pending:null,
  documents:[{id:proof,month:202712,kind:'support',label:'Soporte de prueba',digest:'sha256:'+'b'.repeat(64)}],
  accounts:[
    {id:bank,name:'Banco',code:'102-01-001',currency:'MXN',opening:'10.00',balance:'10.00',selectable:false},
    {id:expense,name:'Gastos',code:'601-01-001',currency:'MXN',opening:'0.00',balance:'0.00',selectable:true},
    {id:provider,name:'Proveedor extranjero',code:'201-02-001',currency:'USD',opening:'0.00',balance:'10.00',selectable:true}
  ]
};
const usd:NextLine={account:provider,side:'credit',nominal:'10.00',rate:'18.0125'};
const mxn:NextLine={account:expense,side:'debit',nominal:'180.13',rate:'1'};
const request=uuid();
const cmd:NextCommand={request,reason,step:'prepare',kind:'entry',document:proof,date,period:13,lines:[mxn,usd]};
const detail:NextDetail={date,period:13,lines:[
  {account:expense,currency:'MXN',nominal:mxn.nominal,rate:'1',debit:'180.13',credit:'0'},
  {account:provider,currency:'USD',nominal:usd.nominal,rate:usd.rate,debit:'0',credit:'180.13'}
]};
const pending={packet:request,step:'prepare' as const,kind:'entry' as const,detail,document:proof,reason,mine:false};
const review:NextDiary={...book,permission:'review',pending,revision:1,
  history:[{...pending,request,revision:1,actor:prep,at}]};
const render=(x:NextDiary)=>renderToStaticMarkup(<DiarioApertura x={x} send={()=>{throw Error('Render sin escrituras');}}/>);

test('La vista previa calcula la conversión decimal hasta centavos y excluye bancos y cuentas repetidas',()=>{
  expect(pesos(usd,'USD')).toBe(18013n);
  expect(pesos({...usd,nominal:'0.01',rate:'17.50000001'},'USD')).toBe(18n);
  expect(pesos({...usd,rate:'1'},'USD')).toBeNull();
  expect(pesos({...usd,rate:'1.000000001'},'USD')).toBeNull();
  expect(pesos({...mxn,rate:'18'},'MXN')).toBeNull();
  expect(entryTotals(book,[mxn,usd])).toEqual({debit:18013n,credit:18013n,valid:true});
  expect(entryTotals(book,[{...mxn,nominal:'180.12'},usd])?.valid).toBe(false);
  expect(entryTotals(book,[{...mxn,account:bank},usd])).toBeNull();
  expect(entryTotals(book,[mxn,mxn])).toBeNull();
});

test('Los permisos del nuevo año separan preparación, revisión de cierre y autorización del titular',()=>{
  expect(nextSteps(book)).toEqual(['prepare']);
  expect(nextSteps({...book,permission:'read'})).toEqual([]);
  expect(nextSteps(review)).toEqual(['approve','reject']);
  expect(nextSteps({...review,pending:{...pending,mine:true}})).toEqual([]);
  expect(nextSteps({...review,alerts:['Soporte sustituido']})).toEqual(['reject']);
  const close={...pending,kind:'close' as const};
  expect(nextSteps({...review,pending:close})).toEqual(['review','reject']);
  expect(nextSteps({...review,pending:close,owner:true})).toEqual(['reject']);
  expect(nextSteps({...review,pending:{...close,step:'review'},owner:true})).toEqual(['approve','reject']);
  expect(nextSteps({...book,enabled:false})).toEqual([]);
  expect(nextSteps({...book,closed:true,nextBook:uuid()})).toEqual([]);
  for(const label of ['Apertura y saldos de 2027','Periodo 13','180.13','10.00 USD','18.0125','Autorizar operación'])
    expect(render(review)).toContain(label);
  expect(render({...book,permission:'read'})).not.toContain('Preparar propuesta');
  expect(render({...book,closeBlocked:true})).toContain('Cierre detenido');
  const reason='Revisa el estado de diciembre';
  expect(render({...book,closeBlocked:true,closeReasons:[reason]})).toContain(reason);
  expect(nextSteps({...review,closeBlocked:true,pending:close})).toEqual(['reject']);
  const archive=render({...book,closed:true,closedReview:true,nextBook:uuid()});
  expect(archive).toContain('El ejercicio permanece cerrado');
  expect(archive).not.toContain('Verifica su desglose antes del cierre');
});

test('Un diario de otra empresa, perfil, ejercicio o sin soporte coherente no sustituye la vista vigente',()=>{
  const access={...scope,permission:'review' as const};
  expect(readNext(review,access).revision).toBe(1);
  for (const bad of [{year:2026},{company:'otro'},{revision:2},{permission:'read'},{history:[]},
    {pending:{...pending,packet:uuid()}},{closed:true},{documents:book.documents.map(d=>({...d,month:202612}))}])
    expect(()=>readNext({...review,...bad},access)).toThrow('Actualiza');
  const wrong={...detail,lines:detail.lines.map(l=>({...l,rate:'8.50'}))};
  expect(()=>readNext({...review,pending:{...pending,detail:wrong},history:review.history.map(h=>({...h,detail:wrong}))},access))
    .toThrow('Actualiza');
});

test('La RPC usa un identificador por confirmación, valida el acuse y conserva el nominal original',async()=>{
  const live=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  const calls:unknown[]=[];
  const ack={simulation:true,company:scope.company,year:2027,book:book.book,generation:2,revision:1,
    nextBook:null,step:'prepare',kind:'entry',packet:request,request} as const;
  try {
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_next');
      const body=JSON.parse(String(init?.body));
      calls.push(body);
      if(body.p_action==='access') return Response.json(scope);
      if(body.p_action==='list') return Response.json(book);
      return Response.json(calls.length>4?{...ack,book:uuid()}:ack);
    },async()=>{
      expect(await nextAccess(scope.company,scope.year)).toEqual(scope);
      expect(await loadNext(scope)).toEqual(book);
      expect(await sendNext(scope,book,cmd)).toEqual(ack);
      expect(await sendNext(scope,book,cmd)).toEqual(ack);
      expect(calls[2]).toEqual(calls[3]);
      expect(calls[2]).toEqual({p_company:scope.company,p_year:2027,p_action:'prepare',p_data:{
        book:book.book,generation:2,revision:0,digest:book.digest,reason,request,kind:'entry',document:proof,
        date,period:13,lines:[mxn,usd]
      }});
      await expect(sendNext(scope,book,cmd)).rejects.toThrow('Actualiza');
      await expect(sendNext(scope,book,{...cmd,document:uuid()})).rejects.toThrow('Actualiza');
      await expect(sendNext(scope,book,{...cmd,date:'2027-12-30'})).rejects.toThrow('Actualiza');
      await expect(sendNext(scope,book,{...cmd,lines:[usd,usd]})).rejects.toThrow('Actualiza');
      live.mockReturnValue(false);
      await expect(loadNext(scope)).rejects.toThrow('Actualiza');
      expect(calls).toHaveLength(5);
    });
  } finally {live.mockRestore();}
});
