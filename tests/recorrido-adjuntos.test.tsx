import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {useCargaCertificado} from '../src/views/cfdi/sat-soap/SatFielDropzone';
import {useFormularioCertificado} from '../src/views/cfdi/sat-soap/SatFielCredentialsCard';
import {useConciliarMetadatos} from '../src/views/cfdi/SatMetadataReconcileModal';
import {exercise} from './fiscal-bancos-transiciones';
import {doc,modal,noop} from './cfdi-escenarios';
import {files} from './cfdi-consulta-datos';
import {company} from './fiscal-bancos-escenarios';
import {replace} from './recorrido-archivos';

const cer=new File(['demo'],'DEMO.CRT'),key=new File(['demo'],'demo.der');
const selected=[cer,key];

test('La zona de e.firma distingue pasar entre hijos de salir y no recibe archivos en modo consulta',async()=>{
  const onFilesSelected=mock(async (_files:File[])=>{});
  const params={...files,onFilesSelected,hasCer:false,hasKey:false};
  const drop={stopPropagation:noop,preventDefault:noop,dataTransfer:{files:selected}};
  const choose={target:{files:selected}};
  const [initial,drag,inside,out]=exercise(()=>useCargaCertificado(params),[
    s=>Reflect.apply(s.handleDragOver,undefined,[drop]),
    s=>Reflect.apply(s.handleDragLeave,undefined,[{...drop,currentTarget:{contains:()=>true}}]),
    s=>Reflect.apply(s.handleDragLeave,undefined,[{...drop,currentTarget:{contains:()=>false}}])
  ]);
  expect(initial!.isDragging).toBe(false);
  expect(drag!.isDragging).toBe(true);
  expect(inside!.isDragging).toBe(true);
  expect(out!.isDragging).toBe(false);
  await Reflect.apply(out!.handleDrop,undefined,[drop]);
  const input={value:'selección'};
  Object.assign(out!.combinedInputRef,{current:input});
  await Reflect.apply(out!.handleCombinedChange,undefined,[choose]);
  expect(input.value).toBe('');
  expect(onFilesSelected.mock.calls).toEqual([[selected],[selected]]);
  const [locked]=exercise(()=>useCargaCertificado({...params,isReadOnlyClient:true}),[]);
  await Reflect.apply(locked!.handleDrop,undefined,[drop]);
  await Reflect.apply(locked!.handleCombinedChange,undefined,[choose]);
  expect(onFilesSelected).toHaveBeenCalledTimes(2);
});

test('El formulario de e.firma dirige certificado y clave a sus campos e identifica faltantes',async()=>{
  const mutation={isPending:false,mutate:noop};
  const handleCerSelect=mock(noop),handleKeySelect=mock(noop);
  const params={...files,fielStatus:null,passphrase:'',setPassphrase:noop,keyBase64:'',cerBase64:'',
    handleCerSelect,handleKeySelect,generateTestFielMutation:mutation,saveFielMutation:mutation,
    generatedTestFiles:null,onFilesSelected:undefined};
  const [blank]=exercise(()=>useFormularioCertificado(params),[noop],undefined,deps=>deps[0]==='');
  expect(blank!.isSubmitDisabled).toBe(true);
  expect(blank!.saveDisabledReason).toContain('.cer');
  await blank!.fallbackFilesSelected([...selected,new File(['extra'],'nota.txt')]);
  expect(handleCerSelect).toHaveBeenCalledWith({target:{files:[cer]}});
  expect(handleKeySelect).toHaveBeenCalledWith({target:{files:[key]}});
  const onFilesSelected=mock(async (_files:File[])=>{});
  const [cert]=exercise(()=>useFormularioCertificado({...params,onFilesSelected,cerBase64:'Y2Vy'}),[]);
  expect(cert!.saveDisabledReason).toContain('.key');
  await cert!.fallbackFilesSelected(selected);
  expect(onFilesSelected).toHaveBeenCalledWith(selected);
  expect(handleCerSelect).toHaveBeenCalledTimes(1);
  const [pair]=exercise(()=>useFormularioCertificado({...params,cerBase64:'Y2Vy',keyBase64:'a2V5'}),[]);
  expect(pair!.saveDisabledReason).toContain('contraseña');
  const [locked]=exercise(()=>useFormularioCertificado({...params,isReadOnlyClient:true}),[]);
  expect(locked!.saveDisabledReason).toContain('solo lectura');
});

test('Conciliar metadata TXT avisa sobre archivos con formato inválido, errores y reintento correcto',async()=>{
  class Reader {
    onload=noop;
    onerror=noop;
    result='';
    readAsText(file:File){
      if(!file.size)return this.onerror();
      void file.text().then(text=>{this.result=text;this.onload();});
    }
  }
  const header='Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~'+
    'FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion';
  const row=[doc.uuid,doc.emisorRfc,doc.emisorNombre,doc.receptorRfc,doc.receptorNombre,
    'PAC010101AAA',doc.fecha,doc.fecha,doc.total,'I',1,''].join('~');
  const [initial,panel]=exercise(()=>useConciliarMetadatos({...modal,cfdis:[doc],company}),[
    s=>s.handleClear()
  ],undefined,deps=>deps[0]===company.id);
  expect(initial!.loadedFiles).toEqual([]);
  expect(panel!.result).toBeNull();
  const upload=async (file:File)=>{
    const target={files:[file],value:file.name};
    await Reflect.apply(panel!.handleFilesSelected,undefined,[{target}]);
    expect(target.value).toBe('');
  };
  const restore=replace(globalThis,'FileReader',Reader);
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const warning=spyOn(toast,'warning').mockReturnValue('aviso');
  const error=spyOn(toast,'error').mockReturnValue('error');
  try{
    await upload(new File([],'fallido.txt'));
    expect(error.mock.calls[0]?.[0]).toContain('Error al leer');
    await upload(new File([header+'\nno-válido'],'dañado.txt'));
    expect(warning.mock.calls[0]?.[0]).toContain('Sin registros');
    await upload(new File([header+'\n'+row],'metadata.txt'));
    expect(success.mock.calls[0]?.[0]).toContain('Metadata SAT cargada');
  }finally{
    for(const spy of [success,warning,error])spy.mockRestore();
    restore();
  }
});
