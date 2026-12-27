import { expect, mock, spyOn, test } from 'bun:test';
import * as React from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { QueryClientProvider } from '@tanstack/react-query';
import * as auth from '../src/context/AuthContext';
import * as companies from '../src/context/CompanyContext';
import * as documents from '../src/lib/fiscal-dossier';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { FiscalDossier } from '../src/views/fiscal-bancos/FiscalDossier';
import { ApprovalForm, EvidenceForm } from '../src/views/fiscal-bancos/FiscalDossierForms';
import type { DocumentRow, Dossier, DossierCommand } from '../src/shared/fiscal-dossier';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import { controls } from './fiscal-bancos-elementos';
import { exercise } from './fiscal-bancos-transiciones';

const scope = {companyId:company.id, year:2025, period:10};
const month = 202510;
const key = ['fiscal-workpaper',company.id,scope.year,scope.period];
const declaration: DocumentRow = {
  id:'d',kind:'declaration',name:'declaracion.pdf',hash:'huella',rfc:company.rfc,folio:'F-1',
  author:'auxiliar',created:'2025-11-16',replaces:'',reason:'Original SAT',filedOn:'2025-11-15',
  paidOn:'',reference:'',update:0,surcharge:0,
  concepts:[{code:'IVA-RET',cents:4000,update:25,surcharge:50},{code:'IVA',cents:0,favor:1200}]
};
const ack: DocumentRow = {...declaration,id:'a',name:'acuse.pdf',kind:'ack',concepts:[]};
const receipt: DocumentRow = {...declaration,id:'r',name:'recibo.pdf',kind:'receipt',filedOn:'',
  paidOn:'2025-11-15',reference:'BANCO-123',concepts:[{code:'IVA-RET',cents:4000}]};
const dossier: Dossier = {
  canApprove:true,documents:[declaration,ack,receipt],reviews:[],
  journal:[{id:'mov',code:'119-01-002',period:month,dr:4000,cr:0,ref:'P1',uuid:null,supplier:null,voucher:'pol-1'}]
};

function native<K extends 'form'|'button'|'select'|'input'>(tree: React.ReactNode, tag: K) {
  type Props = React.ComponentProps<K>;
  const found: Props[] = [];
  React.Children.forEach(tree,node => {
    if (!React.isValidElement<Props>(node)) return;
    if (node.type === tag) found.push(node.props);
    else found.push(...native(node.props.children,tag));
  });
  return found;
}
function click(tree: React.ReactNode, label: string) {
  const button = native(tree,'button').find(item => html(item.children).includes(label));
  if (!button?.onClick) throw Error('No se encontró el botón '+label);
  return Reflect.apply(button.onClick,undefined,[{}]);
}

function session() {
  const identity = {loading:false,isSuspended:false,hasAdminAccess:false,isGuest:false};
  const tenant = {actorId:'personal',effectiveCompanyRole:'CONTADOR',activeCompany:company,isRoleResolving:false};
  const user = spyOn(auth,'useOptionalAuth').mockReturnValue(identity as ReturnType<typeof auth.useOptionalAuth>);
  const org = spyOn(companies,'useOptionalCompany').mockReturnValue(tenant as ReturnType<typeof companies.useOptionalCompany>);
  return { identity,tenant,restore:()=>{user.mockRestore();org.mockRestore();} };
}

test('El panel privado sólo abre para la empresa, el periodo y la sesión activos',()=>{
  const ctx = session();
  try {
    const view = (changes={}) => html(<FiscalDossier {...scope} {...changes} />);
    expect(view()).toContain('aria-expanded="false"');
    expect(view({companyId:'ajena'})).toBe('');
    for(const period of [0,13]) expect(view({period})).toBe('');
    for(const flag of ['isGuest','loading','hasAdminAccess','isSuspended'] as const) {
      ctx.identity[flag]=true;
      expect(view()).toBe('');
      ctx.identity[flag]=false;
    }
    ctx.tenant.effectiveCompanyRole='CLIENTE_LECTURA';
    expect(view()).toBe('');
    ctx.tenant.effectiveCompanyRole='AUXILIAR';
    expect(view()).toContain('Expediente fiscal privado');
    ctx.tenant.isRoleResolving=true;
    expect(view()).toBe('');
  } finally { ctx.restore(); }
});

// El render de servidor no conserva estado entre solicitudes. Conservamos sólo las
// actualizaciones de la vista del mes para volver a renderizar tras cada promesa.
function panel() {
  const ctx = session();
  const opened = (() => {
    try { return exercise(()=>FiscalDossier(scope),[tree=>click(tree,'Expediente fiscal privado')])[1]; }
    finally { ctx.restore(); }
  })();
  const body = React.Children.toArray(opened?.props.children).find(n=>React.isValidElement(n) && typeof n.type==='function');
  if (!React.isValidElement(body) || typeof body.type!=='function') throw Error('No abrió el mes');
  const client = fiscalClient();
  const paper = client.getQueryData<Awaited<ReturnType<typeof localApiClient.getFiscalWorkpaper>>>(key)!;
  const current = {...paper,ivaDefinitivo:{...paper.ivaDefinitivo,ivaRetenidoPorPagar:40}};
  client.setQueryData(key,current);
  const calls = [localApiClient,supabaseCloudApi].map(api => spyOn(api,'getFiscalWorkpaper').mockResolvedValue(current));
  const request = spyOn(documents,'dossierRequest').mockResolvedValue(dossier);
  const download = spyOn(documents,'downloadEvidence').mockResolvedValue(undefined);
  const invalidate = spyOn(client,'invalidateQueries');
  const slots: unknown[] = [];
  const renderMonth = body.type;
  const props = body.props;
  let tree: React.ReactNode;
  function Capture() {
    const useState = React.useState;
    let cursor = 0;
    const state = spyOn(React,'useState').mockImplementation(((initial:unknown) => {
      if (typeof initial==='function') return useState(initial);
      const i = cursor++;
      if (!(i in slots)) slots[i]=initial;
      return [slots[i],(next:unknown)=>{ slots[i]=typeof next==='function' ? next(slots[i]) : next; }];
    }) as typeof React.useState);
    try { tree=Reflect.apply(renderMonth,undefined,[props]); return tree; }
    finally { state.mockRestore(); }
  }
  function draw() {
    const markup=html(<QueryClientProvider client={client}><Capture /></QueryClientProvider>);
    return {tree,markup};
  }
  return {client,current,request,download,invalidate,draw,restore(){
    for(const item of [...calls,request,download,invalidate]) item.mockRestore();
    client.clear();
  }};
}

test('Consultar el expediente limita el alcance, permite descargar versiones y oculta datos al perder la acreditación',async()=>{
  const p=panel();
  try {
    const first=p.draw();
    expect(first.markup).toContain('el titular tiene acceso automático');
    expect(p.request).not.toHaveBeenCalled();
    p.request.mockResolvedValueOnce({...dossier,documents:[]});
    await click(first.tree,'Consultar documentos');
    expect(p.request).toHaveBeenCalledWith(company.id,month,{action:'list'});
    const empty=p.draw();
    expect(empty.markup).toContain('Faltan declaración y acuse');
    expect(empty.markup).not.toContain('Descargar ZIP');
    await click(empty.tree,'Actualizar cotejo');
    const loaded=p.draw();
    for (const label of ['Folio F-1','A favor','Actualización','Recargos','BANCO-123','Proveedor por identificar',
      'Sin UUID','Pago por verificar','SHA-256 huella','Revisar entero']) expect(loaded.markup).toContain(label);
    await click(loaded.tree,'Descargar ZIP');
    await click(loaded.tree,'Declaración · declaracion.pdf');
    await click(loaded.tree,'acuse.pdf');
    expect(p.download.mock.calls).toEqual([undefined,declaration,ack].map(row=>[company.id,month,dossier,row]));
    expect(p.draw().markup).toContain('Descarga preparada');
    expect(JSON.stringify(p.client.getQueryCache().getAll().map(q=>q.state.data))).not.toContain('BANCO-123');
    p.request.mockRejectedValueOnce(new Error('Acreditación revocada'));
    await click(loaded.tree,'Actualizar cotejo');
    const denied=p.draw().markup;
    expect(denied).toContain('Acreditación revocada');
    for(const label of ['BANCO-123','Adjuntar al expediente','Descargar ZIP','Revisar entero']) expect(denied).not.toContain(label);
  } finally { p.restore(); }
});

test('El auxiliar no puede aprobar y una cédula de otra empresa no sirve de cotejo',async()=>{
  const p=panel();
  try {
    p.request.mockResolvedValueOnce({...dossier,canApprove:false});
    await click(p.draw().tree,'Consultar documentos');
    const assistant=p.draw().markup;
    expect(assistant).toContain('Adjuntar al expediente');
    expect(assistant).not.toContain('Aprobar revisión');
    await click(p.draw().tree,'Actualizar cotejo');
    p.client.setQueryData(key,{...p.current,company:{...company,id:'otra'}});
    const mismatch=p.draw().markup;
    expect(mismatch).toContain('Cotejo contable no disponible');
    expect(mismatch).not.toContain('Aprobar revisión');
  } finally { p.restore(); }
});

// Bun no proporciona HTMLFormElement. El constructor recibe la captura de los campos
// durante el evento y delega al FormData nativo el manejo de archivos y texto.
function submit(tree: React.ReactNode, fields: Record<string,string|File>) {
  const handler=native(tree,'form')[0]?.onSubmit;
  if (!handler) throw Error('No hay formulario activo');
  const NativeForm=globalThis.FormData;
  const preventDefault=mock(()=>{});
  globalThis.FormData=class extends NativeForm {
    constructor() {
      super();
      for(const [name,value] of Object.entries(fields)) this.set(name,value);
    }
  };
  try { Reflect.apply(handler,undefined,[{preventDefault,currentTarget:{}}]); }
  finally { globalThis.FormData=NativeForm; }
  expect(preventDefault).toHaveBeenCalledTimes(1);
}

function forms(tree:React.ReactNode) {
  let pending: Promise<void> | undefined;
  const upload = controls(tree,EvidenceForm)[0]!;
  const approval = controls(tree,ApprovalForm)[0]!;
  const run = (operation:()=>Promise<DossierCommand>) => { pending=Promise.resolve(upload.run(operation)); };
  return {
    async attach(kind:DocumentRow['kind'],fields:Record<string,string|File>) {
      const [initial,chosen]=exercise(()=>EvidenceForm({...upload,run}),[view=>{
        const type=native(view,'select')[0]!;
        Reflect.apply(type.onChange!,undefined,[{target:{value:kind}}]);
      }]);
      expect(html(initial)).toContain('Importes declarados');
      expect(html(chosen).includes('Referencia bancaria única')).toBe(kind==='receipt');
      submit(chosen,fields);
      await pending;
    },
    async approve(fields:Record<string,string>) {
      const form=ApprovalForm({...approval,run:operation=>{pending=Promise.resolve(approval.run(operation));}});
      submit(form,fields);
      await pending;
    }
  };
}

test('Adjuntar una versión y un recibo separa accesorios del principal y conserva la clasificación de duplicados',async()=>{
  const p=panel();
  try {
    await click(p.draw().tree,'Consultar documentos');
    const original=new File(['%PDF-ficticio'],'archivo.pdf',{type:'application/pdf'});
    const common={original,rfc:company.rfc.toLowerCase(),folio:'f-1',reason:'Cotejo de prueba'};
    const fields={...common,replaces:'d',filedOn:'2025-11-15'};
    const form=forms(p.draw().tree);
    for(const concepts of ['IVA-RET 12,5','IVA-RET 1 2']) {
      await form.attach('declaration',{...fields,concepts});
      expect(p.draw().markup).toContain(concepts.includes(',') ? 'sin comas' : 'Use clave e importe');
    }
    expect(p.request).toHaveBeenCalledTimes(1);
    p.request.mockResolvedValueOnce({id:'nuevo'});
    await form.attach('declaration',{...fields,concepts:'iva-ret 40 0 0.25 0.50\r\n\nIVA 0 12 0 0'});
    expect(p.request.mock.calls[1]).toEqual([company.id,month,{action:'upload',pdf:btoa('%PDF-ficticio'),data:{
      reason:fields.reason,replaces:'d',filedOn:fields.filedOn,name:'archivo.pdf',folio:'F-1',rfc:company.rfc,concepts:[
        {code:'IVA-RET',cents:4000,favor:0,update:25,surcharge:50},{code:'IVA',cents:0,favor:1200,update:0,surcharge:0}
      ],kind:'declaration',update:0,surcharge:0,paidOn:'',reference:''
    }}]);
    expect(p.draw().markup).toContain('Original conservado');
    p.request.mockResolvedValueOnce({duplicate:true});
    await forms(p.draw().tree).attach('receipt',{...common,concepts:'IVA-RET 40',paidOn:'2025-11-15',
      reference:'banco-123',update:'1.35',surcharge:'0.99'});
    expect(p.request.mock.calls[3]?.[2]).toMatchObject({action:'upload',data:{kind:'receipt',reference:'BANCO-123',
      concepts:[{code:'IVA-RET',cents:4000}],update:135,surcharge:99}});
    expect(p.draw().markup).toContain('Se conservó su clasificación');
    expect(p.invalidate).not.toHaveBeenCalled();
  } finally { p.restore(); }
});

test('La revisión valida el principal antes de enviar, actualiza Día 17 y muestra el historial de sustitución',async()=>{
  const p=panel();
  try {
    await click(p.draw().tree,'Consultar documentos');
    const form=forms(p.draw().tree);
    const fields={origins:'UUID-1 y P1',reason:'Revisión confirmada en banco',credit:'25',expense:'10',deferred:'40'};
    await form.approve({...fields,validated:'41'});
    expect(p.draw().markup).toContain('no respalda la aplicación');
    expect(p.request).toHaveBeenCalledTimes(1);
    const data={folio:'F-1',book:4000,documents:['a','d','r'],previous:'',validated:4000,deferred:4000,
      credit:2500,expense:1000,origins:fields.origins,reason:fields.reason};
    const review={...data,id:'revision',author:'contador',created:'2025-11-16',target:202511,journal:dossier.journal};
    const evidence={...ack,id:'extra',kind:'support',created:'2025-11-17',name:'soporte.pdf'};
    p.request.mockResolvedValueOnce({id:review.id}).mockResolvedValueOnce({...dossier,
      documents:[...dossier.documents,evidence],reviews:[review]});
    await form.approve({...fields,validated:'40'});
    expect(p.request.mock.calls[1]).toEqual([company.id,month,{action:'approve',data}]);
    expect(p.invalidate).toHaveBeenCalledTimes(1);
    const after=p.draw();
    for(const label of ['Revisión registrada','Última aprobación','Principal validado sin distribuir',
      'Hay evidencia posterior','sustituye la aplicación completa','Revisado','202511']) expect(after.markup).toContain(label);
    await forms(after.tree).approve({...fields,validated:'40',credit:'30'});
    expect(p.request.mock.calls[3]?.[2]).toMatchObject({action:'approve',data:{previous:'revision',credit:3000}});
  } finally { p.restore(); }
});

test('Acuses ofrece sólo declaraciones vigentes sin acuse y permite volver a la captura manual',()=>{
  const run=mock(()=>{});
  const original={...declaration,id:'old',folio:'VIEJA'};
  const pending={...declaration,id:'new',folio:'F-2',replaces:original.id};
  const docs={...dossier,documents:[...dossier.documents,original,pending,{...declaration,id:'foreign',rfc:'otro',folio:'OTRA'}]};
  const choose=(index:number,value:string)=>(view:React.ReactNode)=>{
    Reflect.apply(native(view,'select')[index]!.onChange!,undefined,[{target:{value}}]);
  };
  const [,manual,prefilled,reset] = exercise(()=>EvidenceForm({dossier:docs,month,rfc:company.rfc,run}),[
    choose(0,'ack'),choose(1,pending.id),choose(1,''),
  ]);
  expect(html(manual)).toContain('Declaración pendiente de acuse');
  expect(html(prefilled)).toContain('F-2 · 2025-11-15');
  expect(html(prefilled)).toContain('Si la fecha es distinta, usa la captura manual.');
  for(const label of ['F-1 · 2025-11-15','VIEJA','OTRA','Versión anterior']) expect(html(prefilled)).not.toContain(label);
  for(const field of ['folio','filedOn']){
    const input=native(prefilled,'input').find(el=>el.name===field);
    expect(input?.readOnly).toBe(true);
    expect(input?.defaultValue).toBe(field==='folio'?'F-2':'2025-11-15');
    expect(native(reset,'input').find(el=>el.name===field)?.readOnly).toBe(false);
  }
  expect(html(reset)).toContain('Versión anterior');
  expect(run).not.toHaveBeenCalled();
});

test('El expediente diferencia acuse pendiente, fecha distinta e IVA retenido sin inferir un pago',async()=>{
  const p=panel();
  try{
    p.request.mockResolvedValueOnce({...dossier,documents:[declaration]});
    await click(p.draw().tree,'Consultar documentos');
    const pending=p.draw();
    expect(pending.markup).toContain('Una declaración sin acuse');
    expect(pending.markup).toContain('Falta acuse');
    expect(pending.markup.replace(/<[^>]+>/g,'')).toContain('1 documento · 0 revisiones');
    p.request.mockResolvedValueOnce({...dossier,documents:[declaration,{...ack,filedOn:'2025-11-16'}]});
    await click(pending.tree,'Actualizar cotejo');
    const different=p.draw();
    expect(different.markup).toContain('Fechas de presentación distintas');
    expect(different.markup).not.toContain('misma fecha de presentación');
    await click(different.tree,'Actualizar cotejo');
    expect(p.draw().markup).toContain('Declaración y acuse con la misma fecha de presentación');
    expect(p.draw().markup).toContain('IVA retenido · Pago por verificar');
    expect(p.request.mock.calls.every(call=>call[2].action==='list')).toBe(true);
  } finally {p.restore();}
});
