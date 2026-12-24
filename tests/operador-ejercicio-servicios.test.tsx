import {expect,spyOn,test} from 'bun:test';
import {conPantalla} from './piloto-dom';
import {driver,id,proof,reason,scope} from './operador-ejercicio-datos';
import {ServiciosMixtos} from '../src/views/reconstruccion/ServiciosMixtos';
import {PagosServiciosMixtos} from '../src/views/reconstruccion/PagosServiciosMixtos';
import {ServicioEnDiario} from '../src/views/reconstruccion/ServicioEnDiario';
import * as api from '../src/lib/rebuild-mixed-services';
import {previewGroup,type GroupChoice} from '../src/lib/rebuild-mixed-payments';

const props={...scope,book:id()},digest='c'.repeat(64),packet=id(),request=id();
const item:api.Service={invoice:'xml',uuid:id(),digest,n:2,day:'2026-12-31',issuerPacket:id(),issuer:'BAN010101AAA',
  bankId:id(),base:'10.00',vat:'1.60',vatRate:'16',other:true,description:'Servicio digital'};
const bank={line:id(),label:'Pago de diciembre',bankId:item.bankId,amount:'11.60',date:'2026-12-16',opening:true};
const expense={id:id(),name:'Servicios',code:'601-01-002'};
const detail={account:expense,document:proof,item,bank};
const data:api.MixedState={...props,revision:0,digest,simulation:true,owner:false,permission:'prepare',
  history:[],pending:null,blocked:false,services:[item],banks:[bank],accounts:[expense],documents:[proof]};

test('El concepto mixto vincula el pago, la cuenta del gasto y el soporte antes de solicitar revisión',()=>conPantalla(async p=>{
  const read=spyOn(api,'loadMixed').mockResolvedValue(data);
  const send=spyOn(api,'sendMixed').mockResolvedValue({...data,request,packet:request,revision:1,step:'prepare'});
  try{
    await p.render(<ServiciosMixtos {...props}/>);
    const {fill,press,find,text,button}=driver(p);
    await press('Consultar servicios');
    await fill({mixedItem:api.serviceKey(item),mixedLine:bank.line,mixedExpense:expense.id,mixedProof:proof.id,mixedReason:reason});
    expect(button('Enviar servicio').disabled).toBeTrue();
    await p.click(find('[name=mixedVerified]'));
    await press('Enviar servicio');
    await press('Volver al servicio');
    expect(send).not.toHaveBeenCalled();
    await press('Enviar servicio');
    await press('Confirmar servicio');
    expect(send.mock.calls[0]!.slice(1)).toEqual(['prepare',reason,true,{
      invoice:item.invoice,n:item.n,expense:expense.id,line:bank.line,document:proof.id}]);
    expect(text()).toContain(request);
    read.mockRejectedValueOnce(Error('El diario está ocupado por otro usuario'));
    await press('Actualizar servicios');
    expect(text()).toContain('El diario está ocupado');
  }finally{read.mockRestore();send.mockRestore();}
}));

test('El revisor aprueba el servicio sin dictaminar automáticamente el IVA',()=>conPantalla(async p=>{
  const read=spyOn(api,'loadMixed').mockResolvedValue({...data,permission:'review',revision:1,
    pending:{packet,reason,mine:false,stale:false,detail}});
  const send=spyOn(api,'sendMixed').mockResolvedValue({...data,request,packet,revision:2,step:'approve'});
  let approvals=0;
  try{
    await p.render(<ServiciosMixtos {...props} onApproved={async()=>{approvals++;}}/>);
    const {fill,press,find,text}=driver(p);
    await press('Consultar servicios');
    await fill({mixedReason:reason});
    await p.click(find('[name=mixedVerified]'));
    await press('Aprobar servicio');
    expect(text()).toContain('El IVA quedará pendiente de dictamen');
    await press('Confirmar servicio');
    expect(approvals).toBe(1);
    expect(send.mock.calls[0]![1]).toBe('approve');
  }finally{read.mockRestore();send.mockRestore();}
}));

test('Los cargos en USD se convierten y se cotejan al centavo antes de confirmar un grupo',()=>conPantalla(async p=>{
  const debit={...bank,currency:'USD' as const,account:id(),amount:'0.58'};
  const x:api.MixedState={...data,paymentBanks:[debit]};
  const issued:GroupChoice[]=[];
  const {fill,press,find,text,button}=driver(p);
  await p.render(<PagosServiciosMixtos x={x} send={(_step,_note,_checked,cmd)=>issued.push(cmd)}/>);
  await fill({groupInvoice:item.invoice});
  await p.click(find('[name=groupService]'));
  await fill({groupExpense2:expense.id});
  await p.click(find('[name=groupLine]'));
  await fill({groupRate:'19',groupDocument:proof.id});
  expect(text()).toContain('Faltan 0.58 MXN');
  expect(text()).not.toContain('Enviar grupo');
  await fill({groupRate:'20',groupReason:reason});
  expect(text()).toContain('Importes cuadrados');
  expect(button('Enviar grupo').disabled).toBeTrue();
  await p.click(find('[name=groupVerified]'));
  await press('Enviar grupo');
  await press('Volver al grupo');
  expect(issued).toHaveLength(0);
  await press('Enviar grupo');
  await press('Confirmar grupo');
  expect(issued).toEqual([{invoice:item.invoice,document:proof.id,special:{
    services:[{n:2,expense:expense.id}],banks:[{line:debit.line,rate:'20'}]}}]);
  const special=previewGroup(x,issued[0]!)!;
  const service={uuid:item.uuid,n:item.n,description:item.description,expense:expense.id,line:bank.line,
    label:bank.label,base:item.base,vat:item.vat};
  await p.render(<ServicioEnDiario service={{...service,reverse:packet,special}}/>);
  expect(text()).toContain('Reversión del servicio');
  expect(text()).toContain('TC 20 · 11.60 MXN');
  expect(text()).toContain(expense.code);
  await p.render(<ServicioEnDiario service={service}/>);
  expect(text()).toContain(bank.line);
}));
