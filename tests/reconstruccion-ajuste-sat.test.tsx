import {expect,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {nextSteps,readNext,type NextDiary} from '../src/lib/rebuild-next';
import {validCorrection} from '../src/lib/rebuild-sat-correction';
import {DiarioApertura} from '../src/views/reconstruccion/AperturaEjercicio';

const id=()=>crypto.randomUUID(),doc=id(),request=id(),stamp='b'.repeat(64);
const accounts=['118','119'].map((code,i)=>({id:id(),name:'IVA',code:code+'-01-001',group:code+'.01',
  selectable:true,opening:i?'0.00':'0.80',balance:i?'0.00':'0.80',currency:'MXN' as const}));
const adjustSat={book:id(),observation:'9',year:2027,packet:id(),uuid:id(),amount:'0.80',status:'pending' as const};
const lines=accounts.map((a,i)=>({account:a.id,rate:'1',currency:'MXN' as const,
  nominal:'0.80',debit:i?'0.80':'0.00',credit:i?'0.00':'0.80'}));
const view:NextDiary={company:'simulada',year:2028,book:id(),permission:'prepare',generation:1,revision:0,
  closed:false,owner:false,closeBlocked:true,enabled:true,simulation:true,nextBook:null,pending:null,digest:stamp,
  history:[],alerts:['Aviso de cancelación'],receipts:[],bankLines:[],portfolio:[],accounts,
  documents:[{id:doc,label:'Soporte de ajuste',month:202802,kind:'support',digest:'sha256:'+stamp}],
  satOnly:true,satOptions:[{adjustSat,lines}]};
test('El único ajuste permitido reclasifica IVA de la tasa original y mantiene el bloqueo',()=>{
  expect(nextSteps(readNext(view,view))).toEqual(['prepare']);
  expect(nextSteps({...view,satOnly:false})).toEqual([]);
  const html=renderToStaticMarkup(<DiarioApertura x={view} send={()=>{throw Error()}}/>);
  for(const term of ['satCorrection',adjustSat.uuid,'Cierre detenido']) expect(html).toContain(term);
  expect(html).not.toContain('nextKind');
  for(const patch of [{amount:'0.79'},{book:view.book},{year:2026}]){
    expect(validCorrection(view,{adjustSat:{...adjustSat,...patch},lines})).toBeFalse();
  }
  for(const c of ['119-01-008','102-01-001','601-01-005']) {
    expect(validCorrection({...view,accounts:[accounts[0]!,{...accounts[1]!,code:c}]},{adjustSat,lines})).toBeFalse();
  }
  for(const change of [{alerts:[]},{alerts:['incidencia','otro bloqueo']},{satOptions:[]},{closeBlocked:false}]){
    expect(()=>readNext({...view,...change},view)).toThrow();
  }
});
test('Revisión obligatoria del ajuste y devolución cuando caduca la verificación',()=>{
  const pending={step:'prepare' as const,kind:'entry' as const,document:doc,packet:request,mine:false,
    reason:'Comisión cancelada de prueba',detail:{adjustSat,lines,date:'2028-02-02',period:2}};
  const x:NextDiary={...view,permission:'review',pending,revision:1,
    history:[{...pending,request,actor:id(),at:'2028-02-02T12:00:00Z',revision:1}]};
  expect(nextSteps(readNext(x,x))).toEqual(['approve','reject']);
  expect(nextSteps(readNext({...x,satOnly:false,satOptions:[]},x))).toEqual(['reject']);
  expect(nextSteps({...x,pending:{...pending,mine:true}})).toEqual([]);
  expect(()=>readNext({...x,satOptions:[{adjustSat:{...adjustSat,observation:'10'},lines}]},x)).toThrow();
});
