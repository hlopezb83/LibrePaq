import { test, expect, mock, spyOn } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getRequiredSupabase } from '../src/lib/supabase';
import { pilot2027 } from '../src/shared/pilot2027';
import * as guest from '../src/lib/sandbox/guest-demo-mode';
import * as supabase from '../src/lib/supabase';
import { CfdiSimulatorModal } from '../src/views/cfdi/CfdiSimulatorModal';
import { render } from './fiscal-bancos-render';
import { usesReview, reviewAccess, fiscalReviews, previewBankReconciliation } from '../src/lib/bank-review';
import { BankPreview, FiscalInbox } from '../src/views/fiscal-bancos/RevisionDocumental';
import { CfdiSimulatorAmountsSection } from '../src/views/cfdi/CfdiSimulatorAmountsSection';
import { useCfdiSimulatorForm } from '../src/views/cfdi/useCfdiSimulatorForm';
import { exercise } from './fiscal-bancos-transiciones';
import { fiscalClient } from './fiscal-bancos-escenarios';

const scope = { company: 'test', month: 10, year: 2026, account: 'USD' };
const exact = {
  line_id: 'b1', movement_id: 'm1', bank_date: '2026-10-02', book_date: '2026-10-02', currency:'USD',
  bank_ref: 'BX', book_ref: 'BX', bank_label: 'Banco', book_label: 'Libro', amount: 35, token: 'v1', exact: true,
};
const manual = { ...exact, line_id: 'b2', movement_id: 'm2', book_date: '2026-10-03', exact: false };
const doc = {
  document:'i', version:'v3', folio:'INV-123', emisor_nombre:'Proveedor', total:50, moneda:'USD',
  poliza_id:'pol-1', decision:'Pendiente', nature:'Por identificar', reason:'Pendiente', percentage:null,
};
type Controls = {
  children?: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  onSubmit?: (e:{ preventDefault:()=>void }) => void;
  onChange?: (e:{ target:{ checked:boolean; value:string } }) => void;
};
function control(tree:ReactNode, type:string, text=''):Controls {
  const matches:Controls[] = [];
  function visit(nodes:ReactNode) {
    Children.forEach(nodes, child => {
      if (!isValidElement<Controls>(child)) return;
      if (child.type === type && renderToStaticMarkup(child).includes(text)) matches.push(child.props);
      visit(child.props.children);
    });
  }
  visit(tree);
  if (!matches.length) throw Error('Falta control '+type+' '+text);
  return matches[0]!;
}
const click = (tree:ReactNode,label:string) => {
  const button = control(tree,'button',label);
  expect(Boolean(button.disabled)).toBe(false);
  button.onClick!();
};
const noop=()=>{};

test('cada empresa verifica el permiso antes de capturar una invoice y al guardar', async () => {
  const previous=pilot2027;
  const ci=spyOn(supabase,'isCiMockSupabaseMode').mockReturnValue(true);
  const demo=spyOn(guest,'isGuestDemoMode').mockReturnValue(false);
  const allowed={bank:false,review:false,legacy:true};
  const rpc=spyOn(getRequiredSupabase(),'rpc').mockImplementation((()=>({data:allowed})) as never);
  try {
    mock.module('../src/shared/pilot2027',()=>({pilot2027:false}));
    expect(await usesReview('qa')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    ci.mockReturnValue(false);
    expect(await usesReview('qa')).toBe(false);
    allowed.legacy=false;
    await expect(usesReview('qa')).rejects.toThrow('empresa seleccionada');
    allowed.bank=true;
    expect(await usesReview('qa')).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(3);
    const modal=<CfdiSimulatorModal activeCompanyId="qa" currentPeriod={10} currentYear={2026}
      dialogRef={{current:null}} isOpen onClose={noop} onSubmit={noop} isPending={false}/>;
    expect(render(modal)).toContain('Verificando');
    const client=fiscalClient();
    const key=['erp27-capture','qa',undefined,undefined];
    client.setQueryData(key,true);
    expect(render(modal,false,client)).toContain('dialog');
    const failed=fiscalClient();
    await failed.prefetchQuery({queryKey:key,queryFn:async()=>{throw Error('denied')},retry:false});
    expect(render(modal,false,failed)).toContain('Reintentar');
  } finally {
    rpc.mockRestore();
    demo.mockRestore();
    ci.mockRestore();
    mock.module('../src/shared/pilot2027',()=>({pilot2027:previous}));
  }
});

test('el piloto solo envía confirmaciones humanas y conserva la versión del dictamen', async () => {
  const previous = pilot2027;
  const writes:unknown[] = [];
  const Form = globalThis.FormData;
  let denied = false;
  const rpc=spyOn(getRequiredSupabase(),'rpc').mockImplementation(((name:string,args:Record<string, unknown>)=>{
    if(denied) return {error:Error('denegado')};
    if(name==='erp27_access') return {data:{bank:true,review:false,legacy:false}};
    if(name==='erp27_bank') {
      if(args.p_selection) writes.push(args.p_selection);
      return {data:args.p_selection ? {matchedCount:1} : [exact,manual]};
    }
    if(name!=='erp27_fiscal') throw Error('RPC inesperada');
    if(args.p_decision) writes.push(args.p_decision);
    return {data:[doc]};
  }) as never);
  try {
    mock.module('../src/shared/pilot2027',()=>({pilot2027:true}));
    expect(await reviewAccess(scope.company)).toEqual({bank:true,review:false,legacy:false});
    expect(await usesReview(scope.company)).toBe(true);
    const rows=await previewBankReconciliation(scope);
    const client=fiscalClient();
    client.setQueryData(['erp27-bank',scope],[...rows,{...manual,line_id:'b3',book_date:exact.book_date,bank_ref:null},
      {...manual,line_id:'b4',book_date:exact.book_date}]);
    let refreshed=0;
    const refresh=()=>{refreshed++};
    async function settled(expected:number) {
      for(let attempt=0;attempt<50 && refreshed<expected;attempt++)await Bun.sleep(2);
      expect(refreshed).toBe(expected);
    }
    const bank=()=>BankPreview({scope,refresh});
    exercise(bank,[
      t=>{expect(control(t,'button','Confirmar selección').disabled).toBe(true);click(t,'Seleccionar exactas');},
      t=>{expect(writes).toHaveLength(0);expect(renderToStaticMarkup(t)).toContain('Confirmar selección (1)');
        control(t,'input','checkbox').onChange!({target:{checked:false,value:''}});},
      t=>control(t,'input','checkbox').onChange!({target:{checked:true,value:''}}),
      t=>click(t,'Revisar individualmente'),
      t=>control(t,'input','Justificación').onChange!({target:{checked:false,value:'Solo para el otro cruce'}}),
      t=>click(t,'Confirmar selección'),
    ],client);
    await settled(1);
    expect(writes).toEqual([[{line_id:'b1',movement_id:'m1',token:'v1',reason:''}]]);
    const second=fiscalClient();
    second.setQueryData(['erp27-bank',scope],[manual]);
    exercise(bank,[
      t=>click(t,'Revisar individualmente'),
      t=>{expect(control(t,'button','Confirmar este vínculo').disabled).toBe(true);
        control(t,'input','Justificación').onChange!({target:{checked:false,value:'  Comprobante  '}});},
      t=>click(t,'Confirmar este vínculo'),
    ],second);
    await settled(2);
    expect(writes[1]).toEqual([{line_id:'b2',movement_id:'m2',token:'v1',reason:'Comprobante'}]);
    const third=fiscalClient();
    third.setQueryData(['erp27-fiscal',scope],await fiscalReviews(scope));
    const fields={nature:'Costo',decision:'Parcial',reason:'Evidencia',percentage:'42.50'};
    globalThis.FormData=class extends Form {
      constructor(){super();for(const [k,v] of Object.entries(fields))this.set(k,v);}
    };
    exercise(()=>FiscalInbox({scope,refresh}),[
      t=>click(t,'INV-123'),
      t=>control(t,'form').onSubmit!({preventDefault:noop}),
    ],third);
    await settled(3);
    expect(writes[2]).toEqual({document:'i',version:'v3',...fields});
    expect(refreshed).toBe(3);
    denied=true;
    await expect(reviewAccess(scope.company)).rejects.toThrow('permisos');
    await expect(previewBankReconciliation(scope)).rejects.toThrow('vigencia');
    await expect(fiscalReviews(scope)).rejects.toThrow('autorización');
  } finally {
    globalThis.FormData=Form;
    mock.module('../src/shared/pilot2027',()=>({pilot2027:previous}));
    rpc.mockRestore();
  }
});

test('la captura requiere país para la invoice y reserva la deducibilidad al despacho',()=>{
  const previous=pilot2027;
  try{
    mock.module('../src/shared/pilot2027',()=>({pilot2027:true}));
    const params={activeCompanyId:'qa',currentYear:2026,currentPeriod:10,onSubmit:noop,isOpen:true};
    const states=exercise(()=>useCfdiSimulatorForm(params),[
      s=>s.setCountry(''),
      s=>s.handleSubmit({preventDefault:noop} as React.FormEvent),
    ]);
    expect(states.at(-1)?.fieldErrors.taxId).toContain('país');
    const html=renderToStaticMarkup(<CfdiSimulatorAmountsSection mode="GASTO_SIN_CFDI" moneda="MXN"
      onMonedaChange={noop} tipoCambio={1} tipoCambioDisplay="1" dofRateInfo={null} onApplyDofRate={noop}
      subtotalDisplay="25" ivaDisplay="" deductiblePct={100} onDeductiblePctChange={noop}
      onDecimalBlur={noop} onDecimalChange={noop} fieldErrors={{}}/>);
    expect(html).toContain('Dictamen fiscal pendiente');
    expect(html).not.toContain('deductiblePct');
  }finally{
    mock.module('../src/shared/pilot2027',()=>({pilot2027:previous}));
  }
});
