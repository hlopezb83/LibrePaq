import * as React from 'react';
import {expect,mock,spyOn,test} from 'bun:test';
import {CfdiXmlViewerModal} from '../src/views/cfdi/CfdiXmlViewerModal';
import {Button,SearchInput} from '../src/components/ui';
import {
  useAddCfdiKeyboardShortcuts,useAddCfdiEscapeSelection,useSoapPanelUrlSync
} from '../src/views/cfdi/useAddCfdiViewActions';
import {useBeforeUnloadGuard} from '../src/views/cfdi/useCfdiSelection';
import {controls} from './fiscal-bancos-elementos';
import {exercise} from './fiscal-bancos-transiciones';
import {render} from './fiscal-bancos-render';
import {modal,doc} from './cfdi-escenarios';
import {download,replace} from './recorrido-archivos';

function keyboard(isReadOnlyClient:boolean,pending:boolean){
  const focus=mock(()=>{}), select=mock(()=>{}), click=mock(()=>{}), scroll=mock(()=>{});
  const simulate=mock((_open:boolean)=>{}),clear=mock(()=>{}),show=mock((_open:boolean)=>{});
  const elements={dialog:false,activeElement:{tagName:'BODY'},querySelector:()=>elements.dialog,
    getElementById:(id:string)=>id==='add-search'?{focus,select}:{scrollIntoView:scroll}};
  const effects:React.EffectCallback[]=[];
  exercise(()=>{
    const ref=React.useRef<HTMLInputElement|null>(null);
    Object.assign(ref,{current:{click}});
    const capture=spyOn(React,'useEffect').mockImplementation(effect=>{effects.push(effect);});
    try{
      useAddCfdiKeyboardShortcuts({fileInputRef:ref,isReadOnlyClient,setIsSimulatorOpen:simulate});
      useAddCfdiEscapeSelection({selectedCount:2,isAnyBatchPending:pending,clearSelection:clear});
      useSoapPanelUrlSync({isReadOnlyClient,setShowSoapFielPanel:show});
      useBeforeUnloadGuard(pending);
    }finally{capture.mockRestore();}
  },[]);
  const target=Object.assign(new EventTarget(),{location:{search:'?sat=open'}});
  const restore=[
    replace(globalThis,'window',target),replace(globalThis,'document',elements),
    replace(globalThis,'requestAnimationFrame',(callback:()=>void)=>callback())
  ];
  const key=(key:string,altKey=false)=>!target.dispatchEvent(Object.assign(
    new Event('keydown',{cancelable:true}),{key,altKey}));
  const unload=()=>!target.dispatchEvent(Object.assign(new Event('beforeunload',{cancelable:true}),{returnValue:true}));
  return {focus,select,click,scroll,simulate,clear,show,elements,key,unload,
    mount:()=>{for(const effect of effects){const cleanup=effect();if(cleanup)restore.push(cleanup);}},
    dispose:()=>{for(const cleanup of restore.reverse())cleanup();}};
}

test('Los atajos del ADD respetan diálogo, foco de captura y desmontaje de listeners',()=>{
  const k=keyboard(false,false);
  try{
    k.mount();
    expect(k.show).toHaveBeenCalledWith(true);
    expect(k.scroll).toHaveBeenCalledTimes(1);
    k.elements.dialog=true;
    expect(k.key('F3')).toBe(false);
    k.key('Escape');
    expect(k.clear).not.toHaveBeenCalled();
    k.elements.dialog=false;
    k.elements.activeElement.tagName='TEXTAREA';
    expect(k.key('s',true)).toBe(false);
    expect(k.key('F3')).toBe(true);
    expect(k.select).toHaveBeenCalledTimes(1);
    k.elements.activeElement.tagName='BODY';
    for(const shortcut of ['u','s','f'])expect(k.key(shortcut,true)).toBe(true);
    expect(k.key('/')).toBe(true);
    expect(k.focus).toHaveBeenCalledTimes(3);
    expect(k.click).toHaveBeenCalledTimes(1);
    expect(k.simulate).toHaveBeenCalledWith(true);
    k.key('Escape');
    expect(k.clear).toHaveBeenCalledTimes(1);
    expect(k.unload()).toBe(false);
  }finally{k.dispose();}
  expect(k.key('F3')).toBe(false);
});

test('Solo lectura cierra el acceso directo al SAT y el lote pendiente protege la navegación',()=>{
  const k=keyboard(true,true);
  try{
    k.mount();
    expect(k.show).toHaveBeenCalledWith(false);
    expect(k.scroll).not.toHaveBeenCalled();
    expect(k.key('u',true)).toBe(false);
    expect(k.key('s',true)).toBe(false);
    expect(k.key('f',true)).toBe(true);
    k.key('Escape');
    expect(k.click).not.toHaveBeenCalled();
    expect(k.simulate).not.toHaveBeenCalled();
    expect(k.clear).not.toHaveBeenCalled();
    expect(k.unload()).toBe(true);
  }finally{k.dispose();}
  expect(k.unload()).toBe(false);
});

test('El filtro del visor XML cambia sólo lo mostrado y la descarga preserva el timbre íntegro',async()=>{
  const xmlRaw='<Comprobante Serie="AZ"><TimbreF UUID="'+doc.uuid+'"/></Comprobante>';
  const selectedCfdi={...doc,xmlRaw};
  const onDownloadXml=mock(()=>{});
  const states=exercise(()=>CfdiXmlViewerModal({...modal,selectedCfdi,onDownloadXml}),[
    tree=>controls(tree,SearchInput)[0]!.onChange('TIMBREF'),
    tree=>controls(tree,SearchInput)[0]!.onChange('Inexistente')
  ],undefined,deps=>deps[0]===selectedCfdi);
  expect(render(states[0])).toContain('Serie=');
  expect(render(states[1])).toContain('TimbreF');
  expect(render(states[1])).not.toContain('Serie=');
  expect(render(states[2])).toContain('Sin coincidencias');
  const button=controls(states[2]!.props.headerExtra,Button)[0]!;
  expect(button.disabled).toBe(false);
  const x=await download(()=>Reflect.apply(button.onClick!,undefined,[{}]));
  expect(await x.blob.text()).toBe(xmlRaw);
  expect(x.name).toBe(doc.uuid+'.xml');
  expect(onDownloadXml).not.toHaveBeenCalled();
});

test('El visor sin documento no ofrece descargar y el aviso de error no se exporta como XML',()=>{
  const onDownloadXml=mock(()=>{});
  const [closed]=exercise(()=>CfdiXmlViewerModal({...modal,selectedCfdi:null,onDownloadXml}),
    [()=>{}],undefined,deps=>deps[0]===null);
  expect(closed!.props.headerExtra).toBeUndefined();
  const [failed]=exercise(()=>CfdiXmlViewerModal({...modal,
    selectedCfdi:{...doc,xmlRaw:'<!-- Error al cargar XML del comprobante -->'},onDownloadXml}),[]);
  expect(controls(failed!.props.headerExtra,Button)[0]!.disabled).toBe(true);
  expect(controls(failed!.props.footer,Button)[0]!.disabled).toBe(true);
});
