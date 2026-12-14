import {expect,mock,spyOn,test} from 'bun:test';
import {strFromU8,unzipSync} from 'fflate';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {buildSatAnexo24Xml} from '../src/shared/sat-anexo24';
import {useAnexo24} from '../src/views/reportes/Anexo24Tab';
import {exercise} from './fiscal-bancos-transiciones';
import {reportData} from './reportes-escenarios';
import {noop} from './cfdi-escenarios';
import {download} from './recorrido-archivos';

const {common,current}=reportData();
const company={...common.company,rfc:'AAA010101AAA'};
const prefix=company.rfc+'202610';
const catalog=buildSatAnexo24Xml(company,2026,10,'catalogo',current.trialBalance);
const balance=buildSatAnexo24Xml(company,2026,10,'balanza',current.trialBalance,[],{tipoEnvio:'N'});
const args={
  companyId:company.id,companyRfc:company.rfc,ejercicio:2026,periodo:10,
  satXmlType:'balanza' as const,setSatXmlType:noop,
  anexo24Options:{tipoEnvio:'N' as const,fechaModBal:'',tipoSolicitud:'AF' as const,numOrden:'',numTramite:''},
  setAnexo24Options:noop,satXmlData:balance,isLoadingXml:false,onDownloadXml:noop
};

test('La descarga de balanza individual preserva el XML revisado y no duplica advertencias',async()=>{
  const onDownloadXml=mock(noop);
  const [panel]=exercise(()=>useAnexo24({...args,onDownloadXml,
    satXmlData:{...balance,warnings:['Prueba','Prueba']}}),[]);
  expect(panel!.xsdValidation.errors).toEqual([]);
  expect(panel!.isDownloadBlocked).toBe(false);
  expect(panel!.combinedWarnings.filter(w=>w==='Prueba')).toHaveLength(1);
  panel!.handleDownloadFilteredXml();
  expect(onDownloadXml).toHaveBeenCalledTimes(1);
  const success=spyOn(toast,'success').mockReturnValue('ok');
  try{
    const x=await download(panel!.handleDownloadZip);
    expect(x.name).toBe(prefix+'BN.zip');
    const entries=unzipSync(new Uint8Array(await x.blob.arrayBuffer()));
    expect(strFromU8(entries[prefix+'BN.xml']!)).toBe(balance.xml);
    expect(success).toHaveBeenCalledTimes(1);
  }finally{success.mockRestore();}
});

test('El paquete mensual sólo se genera si pasan los dos XML y conserva el mismo RFC y periodo',async()=>{
  const [panel]=exercise(()=>useAnexo24(args),[]);
  const get=mock<typeof localApiClient.getSatXml>()
    .mockImplementation(async (_company,type)=>type==='catalogo'?catalog:balance);
  const spies=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getSatXml').mockImplementation(get));
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const error=spyOn(toast,'error').mockReturnValue('error');
  try{
    const x=await download(panel!.handleDownloadCombinedZip);
    expect(get.mock.calls).toEqual((['catalogo','balanza'] as const).map(type=>[company.id,type,2026,10,args.anexo24Options]));
    expect(x.name).toBe(prefix+'CT_BN.zip');
    const entries=unzipSync(new Uint8Array(await x.blob.arrayBuffer()));
    expect(Object.keys(entries)).toHaveLength(2);
    expect(strFromU8(entries[prefix+'CT.xml']!)).toBe(catalog.xml);
    expect(strFromU8(entries[prefix+'BN.xml']!)).toBe(balance.xml);
    get.mockResolvedValueOnce(catalog).mockResolvedValueOnce({...balance,xml:'<Balanza/>'});
    await panel!.handleDownloadCombinedZip();
    expect(error).toHaveBeenCalledTimes(1);
    get.mockRejectedValueOnce(Error('Desconexión'));
    await panel!.handleDownloadCombinedZip();
    expect(error.mock.calls[1]?.[0]).toContain('paquetes mensuales');
    expect(success).toHaveBeenCalledTimes(1);
  }finally{for(const spy of [...spies,success,error])spy.mockRestore();}
});

test('El panel bloquea la descarga sin datos y respeta la operación de paquete delegada',async()=>{
  const onDownloadCombinedZip=mock(noop),onDownloadXml=mock(noop);
  const [pending]=exercise(()=>useAnexo24({...args,satXmlData:undefined,onDownloadXml,
    onDownloadCombinedZip,isLoadingXml:true}),[]);
  expect(pending!.isDownloadBlocked).toBe(true);
  pending!.handleDownloadFilteredXml();
  expect(onDownloadXml).not.toHaveBeenCalled();
  await pending!.handleDownloadCombinedZip();
  expect(onDownloadCombinedZip).toHaveBeenCalledTimes(1);
  const [invalid]=exercise(()=>useAnexo24({...args,satXmlData:{...balance,xml:'<Balanza/>'}}),[]);
  expect(invalid!.isDownloadBlocked).toBe(true);
  expect(invalid!.blockedDownloadTitle).toBe(invalid!.xsdValidation.errors[0]!);
});
