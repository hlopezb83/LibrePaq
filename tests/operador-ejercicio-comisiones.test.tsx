import {expect,spyOn,test} from 'bun:test';
import {conPantalla} from './piloto-dom';
import {driver,id,proof,reason,scope} from './operador-ejercicio-datos';
import {DictamenComisiones} from '../src/views/reconstruccion/DictamenComisiones';
import {EmisoresComisiones} from '../src/views/reconstruccion/EmisoresComisiones';
import * as iva from '../src/lib/rebuild-fee-vat';
import * as issuer from '../src/lib/rebuild-fee-issuers';

const props={...scope,book:id()},digest='a'.repeat(64);
const base={...props,digest,simulation:true as const,owner:false,permission:'prepare' as const,
  revision:0,history:[],pending:null,blocked:false};
const packet=id(),request=id(),checkedAt='2026-12-31T10:00:00Z';
const doc={id:'XML',uuid:id(),issuer:'BAN010101AAA',name:'Banco local',day:'2026-12-31',base:'20.00',vat:'2.40',items:[{}]};
const options=[{doc,complete:true,fresh:true,intact:true,checkedAt,vat8:'0.80',vat16:'1.60'}];
const detail={doc,links:[id()],checkedAt,treatment:'partial' as const,credit:'1.30',expense:'1.10',
  credit8:'0.60',credit16:'0.70',vat8:'0.80',vat16:'1.60'};

test('El auxiliar distribuye el IVA por tasa y comprueba la suma antes de enviar al contador',()=>conPantalla(async p=>{
  const read=spyOn(iva,'loadVat').mockResolvedValue({...base,options,decisions:[]});
  const send=spyOn(iva,'sendVat').mockResolvedValue({...base,request,packet:request,revision:1,step:'prepare'});
  try{
    await p.render(<DictamenComisiones {...props}/>);
    const {find,press,fill,text,button}=driver(p);
    await press('Consultar dictámenes');
    await p.click(find('[name=vatInvoice]'));
    await fill({vatTreatment:'partial',vatCredit:'1.30',vatCredit8:'0.81'});
    expect(text()).toContain('debe quedar entre cero');
    expect(p.root.querySelector('[name=vatVerified]')).toBeNull();
    await fill({vatCredit8:'0.60',vatReason:reason});
    expect(text()).toContain('0.70 MXN en 118-01-001');
    expect(button('Enviar dictamen').disabled).toBeTrue();
    await p.click(find('[name=vatVerified]'));
    await press('Enviar dictamen');
    await press('Volver al dictamen');
    expect(send).not.toHaveBeenCalled();
    await press('Enviar dictamen');
    await press('Confirmar decisión');
    expect(send.mock.calls[0]!.slice(1)).toEqual(['prepare',reason,true,
      {invoice:doc.id,treatment:'partial',credit:'1.30',credit8:'0.60'}]);
    expect(text()).toContain(request);
    read.mockRejectedValueOnce(Error('El diario está ocupado por otro usuario'));
    await press('Actualizar dictámenes');
    expect(text()).toContain('El diario está ocupado');
  }finally{read.mockRestore();send.mockRestore();}
}));

test('Sólo la segunda firma comunica el cambio a los reportes del ejercicio',()=>conPantalla(async p=>{
  const read=spyOn(iva,'loadVat').mockResolvedValue({...base,options,permission:'review',revision:1,decisions:[],
    pending:{detail,packet,mine:false,reason,stale:false}});
  const send=spyOn(iva,'sendVat').mockResolvedValue({...base,request,packet,revision:2,step:'approve'});
  let refreshed=0;
  const updates:unknown[]=[];
  window.addEventListener('lp:exercise-activated',e=>updates.push((e as CustomEvent).detail));
  try{
    await p.render(<DictamenComisiones {...props} onApproved={async()=>{refreshed++;}}/>);
    const {find,press,fill}=driver(p);
    await press('Consultar dictámenes');
    await fill({vatReason:reason});
    await p.click(find('[name=vatVerified]'));
    await press('Aprobar dictamen');
    expect(updates).toHaveLength(0);
    await press('Confirmar decisión');
    expect(send.mock.calls[0]![1]).toBe('approve');
    expect(updates).toEqual([scope]);
    expect(refreshed).toBe(1);
  }finally{read.mockRestore();send.mockRestore();}
}));

test('La autorización de emisor requiere cuenta, RFC, vigencia y soporte',()=>conPantalla(async p=>{
  const account={bankId:id(),bank:'Local',currency:'USD' as const,last4:'0112',
    from:'2026-01-01',to:'2026-12-31',binding:digest};
  const support={...proof,kind:'support' as const};
  const read=spyOn(issuer,'loadIssuers').mockResolvedValue({...base,accounts:[account],documents:[support],active:[],affected:0});
  const send=spyOn(issuer,'sendIssuer').mockResolvedValue({...base,request,packet:request,revision:1,step:'prepare'});
  try{
    await p.render(<EmisoresComisiones {...props}/>);
    const {fill,press,find,text,button}=driver(p);
    await press('Consultar emisores');
    await fill({issuerBank:account.bankId,issuerRfc:doc.issuer,issuerFrom:account.from,
      issuerTo:account.to,issuerDocument:support.id,issuerReason:reason});
    expect(button('Proponer emisor').disabled).toBeTrue();
    await p.click(find('[name=issuerVerified]'));
    await press('Proponer emisor');
    await press('Volver');
    expect(send).not.toHaveBeenCalled();
    await press('Proponer emisor');
    await press('Confirmar decisión del emisor');
    expect(send.mock.calls[0]!.slice(1)).toEqual(['prepare',reason,true,{
      bankId:account.bankId,rfc:doc.issuer,from:account.from,to:account.to,document:support.id}]);
    expect(text()).toContain(request);
    read.mockRejectedValueOnce(Error('Acceso revocado'));
    await press('Actualizar emisores');
    expect(text()).toContain('Consulta el historial');
  }finally{read.mockRestore();send.mockRestore();}
}));
