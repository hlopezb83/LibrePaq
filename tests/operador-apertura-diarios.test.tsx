import { expect, spyOn, test } from 'bun:test';
import { conPantalla } from './piloto-dom';
import { data, reason, session, props, owner, id, company, screen, digest } from './operador-apertura-datos';
import { AperturaEjercicio } from '../src/views/reconstruccion/AperturaEjercicio';
import { PermisosApertura } from '../src/views/reconstruccion/PermisosApertura';
import { DiarioVigente } from '../src/views/reconstruccion/DiarioVigente';
import * as access from '../src/lib/rebuild-next-access';
import * as next from '../src/lib/rebuild-next';
import * as posts from '../src/lib/rebuild-posting';

const confirm='Confirmar en el diario de prueba';
test('El titular se acredita en el año nuevo, comprueba la empresa y conserva acceso tras recargar',async()=>{
  const restore=session();
  const header={company,owner,year:2027,generation:1,closed:false,simulation:true as const,book:id()};
  const holder={actor:owner,label:'Titular',owner:true,canReview:true,eligible:true,permission:'none' as const};
  const aux={...holder,actor:id(),owner:false,canReview:false,label:'Auxiliar'};
  const initial=spyOn(access,'openingGrant').mockResolvedValue(false);
  const list=spyOn(access,'loadAccessView').mockResolvedValueOnce({...header,revision:0,digest,history:[],members:[holder,aux]})
    .mockResolvedValueOnce({...header,revision:1,digest,history:[],members:[{...holder,permission:'review'},aux]})
    .mockRejectedValue(Error('acceso revocado'));
  const request=id();
  const save=spyOn(access,'changeAccess').mockResolvedValue({...header,revision:1,request,actor:owner,previous:'none',permission:'review'});
  try {
    await conPantalla(async p=>{
      const {field,button,change,click,check,text}=screen(p);
      await p.render(<PermisosApertura {...props}>Diario autorizado</PermisosApertura>);
      expect(text()).not.toContain('Diario autorizado');
      await click('Administrar accesos de apertura');
      await change('accessActor',aux.actor);
      expect(field('accessRole').textContent).not.toContain('Revisión');
      await change('accessActor',owner);
      await change('accessRole','review'); await change('accessReason',reason);
      expect(button('Revisar permiso').disabled).toBe(true);
      await check('accessVerified'); await click('Revisar permiso'); await click('Volver');
      expect(save).not.toHaveBeenCalled();
      await click('Revisar permiso'); await click('Confirmar permiso');
      expect(save.mock.calls[0]?.[1]).toEqual({actor:owner,permission:'review',verified:true,reason});
      expect(text()).toContain(request);
      expect(text()).toContain('Diario autorizado');
      await change('accessActor',owner);
      expect(text()).toContain('conserva el permiso');
      await click('Ocultar permisos'); await click('Administrar accesos de apertura');
      expect(text()).toContain('Actualiza los permisos');
    });
  } finally {save.mockRestore();list.mockRestore();initial.mockRestore();restore();}
});

test('El auxiliar prepara el ajuste en pesos y dólares y el diario conserva el acuse tras la confirmación',async()=>{
  const restore=session();
  const {y,usd,expense,doc,book}=data();
  const grant=spyOn(next,'nextAccess').mockResolvedValue({company,year:2027,permission:'prepare'});
  const load=spyOn(next,'loadNext').mockResolvedValueOnce(y).mockResolvedValueOnce({...y,revision:1})
    .mockRejectedValue(Error('cierres actualizados'));
  const request=id();
  const save=spyOn(next,'sendNext').mockResolvedValue({simulation:true,company,year:2027,book,generation:1,
    step:'prepare',kind:'entry',request,packet:request,revision:1,nextBook:null});
  try {
    await conPantalla(async p=>{
      const {field,change,click,button,check,text}=screen(p);
      await p.render(<AperturaEjercicio {...props}>Sin diario</AperturaEjercicio>);
      await click('Consultar apertura y diario');
      await change('nextKind','close');
      expect(text()).toContain('se protege 2027');
      await change('nextKind','entry');
      await change('nextDate','2027-12-31');await check('nextAdjustment');
      expect(field('nextAccount0').textContent).not.toContain('Banco');
      await click('Agregar partida');await click('Quitar partida 3');
      await change('nextAccount0',expense);await change('nextSide0','credit');await change('nextAmount0','180.13');
      await change('nextAccount1',usd);await change('nextSide1','debit');await change('nextAmount1','10');
      await change('nextRate1','18');
      await change('nextDocument',doc); await change('nextReason',reason);
      expect(button('Preparar propuesta').disabled).toBe(true);
      await change('nextRate1','18.0125');
      expect(text()).toContain('Cargos 180.13 MXN · Abonos 180.13 MXN');
      await click('Preparar propuesta');await click('Volver');
      expect(save).not.toHaveBeenCalled();
      await click('Preparar propuesta');await click(confirm);
      expect(save.mock.calls[0]?.[2]).toMatchObject({step:'prepare',kind:'entry',period:13,document:doc,reason,
        lines:[{account:expense,nominal:'180.13',side:'credit',rate:'1'},{account:usd,nominal:'10',side:'debit',rate:'18.0125'}]});
      expect(text()).toContain('Acuse de revisión 1 · '+request);
      await click('Ocultar diario');await click('Consultar apertura y diario');
      expect(text()).toContain('No se pudo verificar el diario');
      expect(text()).not.toContain('Preparar propuesta');
    });
  } finally {save.mockRestore();load.mockRestore();grant.mockRestore();restore();}
});

test('El diario vigente impide desbalance en dólares, exige soporte y actualiza ambos años al aprobar el cierre',async()=>{
  const {x,w,doc,usd}=data(), second=id(),packet=id();
  x.accounts.push({...x.accounts[2]!,id:second,code:'201-02-002',name:'Proveedor extranjero'});
  const previous:posts.PostingList['history'][number]={
    book:x.book,request:id(),step:'approve',kind:'entry',revision:1,document:doc,packet:id(),reason,
    at:'2027-12-31T21:20:00Z',currency:'USD',rate:'19.98',source:{id:id(),uuid:id(),foreign:true,decision:'Pendiente',
      folio:'INV-301',name:'Agente de carga',hash:digest,direction:'RECIBIDO',total:'12.00',totalMxn:'239.76'}
  };
  const item={bookRate:'19.98',partial:1,before:'10',after:'4',bookAmount:'119.88',paidMxn:'119.88',amount:'6',
    fx:'0',vat:'0',withheldVat:'0',bookVat:'0',bookWithheldVat:'0'};
  const grouped:posts.PostingList['history'][number]={...previous,request:id(),revision:2,
    source:{id:id(),uuid:id(),foreign:false,decision:null,folio:'REP-12',name:'Agencia',hash:digest,
      direction:'RECIBIDO',total:'12.00',totalMxn:'239.76'},
    settlement:{kind:'group',line:id(),clearing:id(),statement:id(),support:digest,fx:'0',amount:'12',paidMxn:'239.76',
      items:[{...item,invoice:'FAC-01'},{...item,invoice:'FAC-02'}]}};
  const review:posts.PostingList={...x,permission:'review',owner:true,revision:2,history:[grouped,previous],
    pending:{kind:'close',step:'review',reason,document:doc,request:packet,detail:{gain:'20',lines:[]}}};
  const read=spyOn(posts,'loadPosting').mockResolvedValueOnce(x).mockResolvedValueOnce(review)
    .mockResolvedValueOnce({...x,closed:true,revision:3,nextBook:id()}).mockRejectedValue(Error('diario'));
  const submit=spyOn(posts,'confirmPosting').mockResolvedValueOnce({...x,step:'prepare',kind:'entry',packet,request:id(),revision:1})
    .mockResolvedValueOnce({...x,step:'approve',kind:'close',packet,request:id(),revision:3});
  let refreshed=0;
  try {
    await conPantalla(async p=>{
      const events:unknown[]=[];
      window.addEventListener('lp:exercise-activated',e=>events.push((e as CustomEvent).detail));
      const {field,change,click,button,text,check}=screen(p);
      await p.render(<DiarioVigente workspace={w} busy={false} refresh={async()=>{refreshed++;}}/>);
      await click('Consultar diario vigente');
      await change('postKind','close');expect(text()).toContain('No se enviarán declaraciones');
      await change('postKind','usd');
      expect(field('postAccount0').textContent).not.toContain('Banco');
      await click('Agregar partida');await click('Quitar 3');
      await change('postDate','2027-12-31');await check('postAdjust');
      await change('postAccount0',usd);await change('postAccount1',second);
      await change('postDebit0','12'); await change('postCredit1','11');await change('postRate','19.98');
      await change('postDocument',doc);await change('postReason',reason);
      expect(button('Preparar propuesta').disabled).toBe(true);
      await change('postCredit1','12');
      expect(text()).toContain('239.76 MXN por lado');
      await click('Preparar propuesta');await click('Volver');expect(submit).not.toHaveBeenCalled();
      await click('Preparar propuesta');await click(confirm);
      expect(submit.mock.calls[0]?.[2]).toMatchObject({step:'prepare',kind:'entry',period:13,rate:'19.98',reason,document:doc});
      expect(text()).toContain('Pendiente del titular');
      expect(text()).toContain('Factura FAC-01 · Aplicación 6.00 · Saldo restante 4.00 USD');
      expect(text()).toContain('Factura FAC-02 · Aplicación 6.00 · Saldo restante 4.00 USD');
      expect(text()).toContain('Agente de carga · INV-301');
      expect(text()).toContain('Acuse · '+previous.request);
      expect(text()).toContain('Tipo de cambio · 19.98 MXN por USD');
      await change('postReason',reason);await click('Aprobar operación');await click(confirm);
      expect(events).toEqual([{company,year:2027},{company,year:2028}]);
      expect(text()).toContain('Apertura 2028 disponible');
      expect(refreshed).toBe(2);
      await click('Actualizar diario');
      expect(text()).toContain('Consulta de nuevo el diario');
    });
  } finally {read.mockRestore();submit.mockRestore();}
});
