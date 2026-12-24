import { expect,spyOn,test } from 'bun:test';
import { act } from 'react';
import { conPantalla } from './piloto-dom';
import { driver,id,proof,reason,scope,workspace } from './operador-ejercicio-datos';
import { PanelEjercicio } from '../src/views/reconstruccion/PanelEjercicio';
import { SoportesEjercicio } from '../src/views/reconstruccion/SoportesEjercicio';
import { OperacionesEjercicio } from '../src/views/reconstruccion/OperacionesEjercicio';
import { VersionEjercicio } from '../src/views/reconstruccion/VersionEjercicio';
import { PolizasNoBancarias } from '../src/views/reconstruccion/PolizasNoBancarias';
import { RectificarEjercicio } from '../src/views/reconstruccion/RectificarEjercicio';
import * as journals from '../src/lib/rebuild-journals';
import * as annual from '../src/lib/rebuild-year';
import * as rectifyApi from '../src/lib/rebuild-rectify';
import * as dossier from '../src/lib/fiscal-dossier';
import * as workspaceApi from '../src/lib/rebuild-workspace';

const params={companyId:scope.company,year:scope.year,period:13,rfc:'EMPRESA'};
test('Solo se consulta el corte al abrir. La pérdida de autorización retira sus datos',()=>conPantalla(async p=>{
  const allowed=spyOn(workspaceApi,'hasWorkspaceAccess').mockResolvedValue(true);
  const load=spyOn(workspaceApi,'loadWorkspace').mockResolvedValue(workspace('read'));
  try {
    await p.render(<PanelEjercicio {...params}/>);
    const {find,ready,press}=driver(p);
    await ready('Reconstrucción del ejercicio');
    expect(load).not.toHaveBeenCalled();
    await p.click(find('button'));
    await ready('Solo consulta');
    expect(load).toHaveBeenCalledWith(scope.company,scope.year);
    load.mockResolvedValue(null);
    await act(async()=>{window.dispatchEvent(new Event('focus'));});
    await ready('El acceso a la reconstrucción ya no está disponible');
    expect(p.root.textContent).not.toContain(proof.label);
    await press('Reintentar');
    await ready('Reconstrucción del ejercicio');
  } finally { allowed.mockRestore();load.mockRestore(); }
}));

test('Alta de corte con error de red, reintento idéntico y rechazo de respuesta de otro cliente',()=>conPantalla(async p=>{
  const w=workspace(), calls:workspaceApi.WorkspaceCommand[]=[];
  let other=true;
  await p.render(<PanelEjercicio {...params} load={async()=>({...w,company:other?'otra':w.company,model:null})}
    submit={async(_,cmd)=>{calls.push(cmd);if(calls.length===1)throw Error('Acuse pendiente');return w;}}/>);
  const {ready,press,find,text}=driver(p);
  await ready('No se pudo verificar');
  other=false;
  await press('Reintentar');
  await p.click(find('button'));
  await press('Preparar corte del ejercicio');
  expect(calls).toHaveLength(0);
  await press('Volver');
  await press('Preparar corte del ejercicio');
  await press('Confirmar en el borrador');
  expect(find('[role=alert]')).toBeTruthy();
  await press('Confirmar en el borrador');
  expect(calls[1]).toEqual(calls[0]!);
  expect(calls[0]?.action).toBe('start');
  expect(text()).toContain('Acuse de tu solicitud');
  await press('Actualizar ejercicio');
  await p.click(find('button'));
  expect(text()).not.toContain(proof.label);
}));

test('La revisión vincula la nueva cuenta con código propio, vigencia y huella documental',()=>conPantalla(async p=>{
  const w=workspace('review'), commands:workspaceApi.WorkspaceCommand[]=[];
  await p.render(<OperacionesEjercicio workspace={w} supports={w.documents} send={async c=>commands.push(c)}/>);
  const {press,fill,text}=driver(p);
  const bankId=w.banks[0]!.bankId;
  await fill({bankId,code:'102-01-002',validFrom:'2026-01-01',validTo:'2026-12-31',document:proof.id});
  await press('Revisar alta de cuenta');
  expect(text()).toContain('Hasta 2026-12-31');
  expect(commands).toHaveLength(0);
  await press('Confirmar en el borrador');
  expect(commands[0]).toMatchObject({action:'bank',bankId,code:'102-01-002',validFrom:'2026-01-01',
    validTo:'2026-12-31',evidence:proof.digest});
}));

test('El original sustituido no se descarga, incluso desde el enlace del acuse',()=>conPantalla(async p=>{
  const get=spyOn(dossier,'dossierRequest').mockResolvedValue({documents:[]});
  const save=spyOn(dossier,'downloadEvidence').mockResolvedValue(undefined);
  try {
    await p.render(<SoportesEjercicio workspace={workspace()}/>);
    const {find,press,text}=driver(p);
    await p.cambiar(find('select'),proof.id);
    await press('Descargar original');
    expect(text()).toContain('Este original cambió');
    get.mockRejectedValueOnce(Error('Acceso revocado'));
    await press('Descargar · '+proof.label);
    expect(text()).toContain('No se pudo verificar la descarga');
    expect(save).not.toHaveBeenCalled();
    get.mockResolvedValue({documents:[{...proof,hash:proof.digest.slice(7)}]});
    await press('Descargar original');
    expect(save).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(scope.company,proof.month,{action:'list'});
  } finally {get.mockRestore();save.mockRestore();}
}));

test('La póliza de ajustes requiere selección y evidencia antes de incorporarla',()=>conPantalla(async p=>{
  const w=workspace(), m=w.model!, report={...scope,permission:w.permission,run:m.run,revision:m.revision};
  const get=spyOn(journals,'previewJournals').mockResolvedValue({...report,blocked:false,
    items:[{id:'AJ',kind:'DIARIO',folio:'21',period:13,date:'2026-12-31',debit:'2.00',credit:'2.00',lines:2}]});
  const send=spyOn(journals,'confirmJournals').mockImplementation(async(_w,_r,cmd)=>({...report,...cmd,firstRevision:2,revision:2}));
  let refreshed=0;
  try{
    await p.render(<PolizasNoBancarias workspace={w} busy={false} refresh={async()=>{refreshed++;}}/>);
    const {press,find,button,text}=driver(p);
    await press('Consultar pólizas no bancarias');
    expect(text()).toContain('P13 · Ajustes');
    await p.click(find('input[type=checkbox]'));
    expect(button('Revisar selección · 1').disabled).toBeTrue();
    await p.cambiar(find('select'),proof.digest);
    await press('Revisar selección · 1');
    expect(send).not.toHaveBeenCalled();
    await press('Volver a la selección');
    await press('Revisar selección · 1');
    send.mockRejectedValueOnce(Error('Interrupción'));
    await press('Confirmar pólizas en B');
    expect(text()).toContain('Verifica los acuses');
    await press('Confirmar pólizas en B');
    expect(send.mock.calls[1]![2]).toEqual(send.mock.calls[0]![2]);
    expect(send.mock.calls[1]![2]).toMatchObject({journals:['AJ'],evidence:proof.digest});
    expect(refreshed).toBe(2);
  }finally{get.mockRestore();send.mockRestore();}
}));

test('Una sustitución de soporte requiere motivo antes de proponerla al despacho',()=>conPantalla(async p=>{
  const w=workspace(),signature='a'.repeat(64);
  const get=spyOn(rectifyApi,'rectify').mockResolvedValue({...scope,permission:w.permission,run:w.model!.run,revision:1,
    receiptRevision:null,request:null,sourceChanged:false,history:[],options:[{kind:'support',signature,
      target:id(),replacement:id(),oldDigest:proof.digest,newDigest:'sha256:'+'f'.repeat(64),
      before:'Original',after:'Nuevo soporte',revisions:[1]}]});
  try{
    await p.render(<RectificarEjercicio workspace={{...w,blocked:true}} busy={false} refresh={async()=>{}}/>);
    const {press,find,button,text}=driver(p);
    await press('Revisar rectificaciones');
    await press('Proponer rectificación');
    expect(button('Confirmar propuesta').disabled).toBeTrue();
    await press('Volver');
    await press('Proponer rectificación');
    await p.cambiar(find('input'),reason);
    await press('Confirmar propuesta');
    expect(get.mock.calls[1]![1]).toMatchObject({id:signature,action:'prepare',reason});
    await press('Proponer rectificación');
    await p.cambiar(find('input'),reason);
    get.mockRejectedValueOnce(Error('Corte modificado'));
    await press('Confirmar propuesta');
    expect(text()).toContain('No se pudo verificar el acuse');
  }finally{get.mockRestore();}
}));
test('El informe anual se sella con el documento de diciembre sin sustituir el ejercicio',()=>conPantalla(async p=>{
  const w=workspace(),m=w.model!;
  const periods=Array.from({length:13},(_,i)=>({period:i+1,journals:0,lines:0,debit:'0',credit:'0'}));
  const common={...scope,run:m.run,revision:m.revision,generation:0,active:m.books.snapshot.id,
    digest:'c'.repeat(64),simulation:true as const};
  const sample:annual.YearPreview={...common,owner:false,enabled:true,snapshotId:common.active,
    draftId:m.books.draft.id,target:m.books.draft.id,stage:'draft',document:null,packet:null,
    snapshot:periods,draft:periods,nextJournals:0,history:[],alerts:[]};
  const get=spyOn(annual,'loadYear').mockResolvedValue(sample);
  const send=spyOn(annual,'confirmYear').mockImplementation(async(_w,_r,cmd)=>({
    ...common,request:cmd.request,packet:cmd.request,step:cmd.step}));
  let refresh=0;
  try{
    await p.render(<VersionEjercicio workspace={{...w,yearEnabled:true,activeBook:common.active,generation:0}}
      busy={false} refresh={async()=>{refresh++;}}/>);
    const {press,fill,button,text}=driver(p);
    await press('Revisar sustitución anual');
    expect(button('Sellar informe anual').disabled).toBeTrue();
    await fill({yearDocument:proof.id,yearReason:reason});
    await press('Sellar informe anual');
    await press('Volver');
    expect(send).not.toHaveBeenCalled();
    await press('Sellar informe anual');
    await press('Confirmar en el laboratorio');
    expect(text()).toContain('Acuse anual');
    expect(send.mock.calls[0]![2]).toMatchObject({step:'seal',document:proof.id,reason});
    expect(refresh).toBe(1);
    await press('Ocultar revisión anual');
    get.mockRejectedValueOnce(Error('Permiso revocado'));
    await press('Revisar sustitución anual');
    expect(text()).toContain('Actualiza el ejercicio');
    expect(refresh).toBe(2);
  }finally{get.mockRestore();send.mockRestore();}
}));
