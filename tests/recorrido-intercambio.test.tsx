import {expect,mock,spyOn,test} from 'bun:test';
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import * as cloud from '../src/lib/cloud-session';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {useCfdiUploadAndExport} from '../src/views/cfdi/useCfdiUploadAndExport';
import {downloadCfdiXmlFile} from '../src/views/cfdi/cfdiXmlUploadHelpers';
import {exercise} from './fiscal-bancos-transiciones';
import {common,doc} from './cfdi-escenarios';
import {download} from './recorrido-archivos';

const rfc=common.activeCompany.rfc;
const xml='<Comprobante Folio="100"/>';
const file=new File([xml],'original.xml');
const twin={...doc,id:'local',uuid:doc.uuid.slice(0,-1)+'9',xmlRaw:xml,serie:'../A/'};
const unselected={...doc,id:'oculta',xmlRaw:'<Oculto/>'};

function setup(filteredCfdis=[doc],selectedCfdiIds=new Set<string>(),isReadOnlyClient=false){
  const uploadSingleXml=mock(async (_input:{companyId:string;xmlRaw:string})=>{});
  const state=exercise(()=>useCfdiUploadAndExport({...common,companyRfc:rfc,filteredCfdis,
    selectedCfdiIds,isReadOnlyClient,uploadSingleXml}),[])[0]!;
  const batch=mock<typeof localApiClient.batchUploadCfdiXmls>();
  const get=mock<typeof localApiClient.getCfdiXml>();
  const query=mock<typeof localApiClient.fetchCloudCfdiXmlBatch>();
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(false);
  const error=spyOn(toast,'error').mockReturnValue('error');
  const success=spyOn(toast,'success').mockReturnValue('correcto');
  const warning=spyOn(toast,'warning').mockReturnValue('alerta');
  const info=spyOn(toast,'info').mockReturnValue('estado');
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'batchUploadCfdiXmls').mockImplementation(batch),
    spyOn(api,'getCfdiXml').mockImplementation(get),
    spyOn(api,'fetchCloudCfdiXmlBatch').mockImplementation(query)
  ]);
  return {state,uploadSingleXml,batch,get,query,active,error,success,warning,info,
    restore:()=>{for(const spy of [...spies,active,error,success,warning,info])spy.mockRestore();}};
}

test('Importación individual limpia la selección aun al fallar y permite volver a cargar el mismo XML',async()=>{
  const p=setup();
  const target={files:[file],value:file.name};
  try{
    p.uploadSingleXml.mockRejectedValueOnce(Error('RFC no corresponde'));
    await Reflect.apply(p.state.handleFileUpload,undefined,[{target}]);
    expect(target.value).toBe('');
    expect(p.error).toHaveBeenCalledTimes(1);
    await p.state.processXmlFiles([file]);
    expect(p.uploadSingleXml).toHaveBeenCalledTimes(2);
    expect(p.uploadSingleXml).toHaveBeenLastCalledWith({companyId:common.activeCompanyId,xmlRaw:xml});
    await p.state.processXmlFiles([new File(['texto'],'vacio.txt')]);
    expect(p.warning.mock.calls.at(-1)?.[0]).toContain('No se encontraron');
    expect(p.batch).not.toHaveBeenCalled();
  }finally{p.restore();}
});

test('Soltar ZIP filtra archivos ajenos a XML, informa carga parcial y respeta consulta',async()=>{
  const bin=zipSync({'A.xml':strToU8(xml),'B.XML':strToU8('<Otro/>'),'C.pdf':strToU8('PDF')});
  const files=[new File([new Uint8Array(bin)],'boveda.zip')];
  const p=setup();
  const preventDefault=mock(()=>{});
  try{
    const res={uploaded:[doc],skippedDuplicates:0,rejectedForeign:1,rejectedErrors:['Empresa ajena']};
    p.batch.mockResolvedValueOnce(res);
    await Reflect.apply(p.state.handleDrop,undefined,[{preventDefault,dataTransfer:{files}}]);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(p.batch).toHaveBeenCalledWith(doc.companyId,[xml,'<Otro/>']);
    expect(p.warning.mock.calls.at(-1)?.[0]).toContain('Carga parcial XML');
  }finally{p.restore();}
  const q=setup([doc],new Set(),true);
  try{
    await q.state.processXmlFiles(files);
    await q.state.processXmlFiles([file]);
    expect(q.batch).not.toHaveBeenCalled();
    expect(q.uploadSingleXml).not.toHaveBeenCalled();
  }finally{q.restore();}
});

test('El CSV incluye sólo la vista filtrada, protege texto, liga la nota y conserva retenciones',async()=>{
  const p=setup([{...doc,emisorNombre:'=1+2',conceptoPrincipal:'A, "B"',uuidRelacionado:twin.uuid,
    tipoComprobante:'E',isrRetenido:11.25,ivaRetenido:30.19,total:1118.56}]);
  try{
    const x=await download(p.state.handleExportCsv);
    expect(x.name).toBe('Boveda_ADD_CFDI_'+rfc+'_2025_P10.csv');
    const lines=(await x.blob.text()).split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('UUID,UUID Relacionado');
    expect(lines[1]).toContain("'=1+2");
    expect(lines[1]).toContain('"A, ""B"""');
    expect(lines[1]).toContain('11.25,30.19,1118.56,"'+doc.uuid+'","'+twin.uuid+'"');
  }finally{p.restore();}
});

test('ZIP en nube respeta selección y filtra respuestas fuera de ella sin colisionar nombres',async()=>{
  const p=setup([doc,twin,unselected],new Set([doc.id,twin.id]));
  try{
    p.active.mockReturnValue(true);
    p.query.mockResolvedValueOnce([{id:doc.id,xml_raw:'<Nube/>'},{id:unselected.id,xml_raw:'<Oculto/>'}]);
    const x=await download(p.state.handleExportZipSelected);
    expect(x.name).toBe('XML_ADD_'+rfc+'_2025_P10.zip');
    expect(p.query).toHaveBeenCalledWith([doc.id]);
    const zip=unzipSync(new Uint8Array(await x.blob.arrayBuffer()));
    expect(Object.keys(zip)).toEqual(['CFDI_A_100_11111111.xml','CFDI_A_100_11111111_2.xml']);
    expect(Object.values(zip).map(bytes=>strFromU8(bytes))).toEqual([xml,'<Nube/>']);
    expect(p.get).not.toHaveBeenCalled();
  }finally{p.restore();}
});

test('ZIP parcial avisa de omisiones, evita descargar vacío y permite recuperar el XML individual',async()=>{
  const p=setup([doc,{...doc,id:'rechazo'}]);
  try{
    p.get.mockResolvedValueOnce(xml).mockRejectedValueOnce(Error('Sin acceso'));
    const x=await download(p.state.handleExportZipSelected);
    expect(Object.keys(unzipSync(new Uint8Array(await x.blob.arrayBuffer())))).toHaveLength(1);
    expect(p.success.mock.calls[0]?.[0]).toContain('1 comprobante(s) sin XML');
    p.active.mockReturnValue(true);
    p.query.mockRejectedValueOnce(Error('No disponible'));
    await p.state.handleExportZipSelected();
    expect(p.warning.mock.calls[0]?.[0]).toContain('Sin archivos XML');
    expect((p.warning.mock.calls[0]?.[1] as { description?: string } | undefined)?.description).toContain('Ninguno');
    p.get.mockResolvedValueOnce(xml);
    const single=await download(()=>downloadCfdiXmlFile(doc));
    expect(await single.blob.text()).toBe(xml);
    expect(single.name).toBe('CFDI_A_100_11111111.xml');
  }finally{p.restore();}
});

test('Sin coincidencias los dos formatos avisan sin consultar documentos',async()=>{
  const p=setup([]);
  try{
    p.state.handleExportCsv();
    await p.state.handleExportZipSelected();
    expect(p.info).toHaveBeenCalledTimes(2);
    expect(p.get).not.toHaveBeenCalled();
    expect(p.query).not.toHaveBeenCalled();
  }finally{p.restore();}
});
