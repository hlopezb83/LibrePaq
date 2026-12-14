import { test, expect } from 'bun:test';
import { screenState } from './fiscal-bancos-render';
import { base } from './fiscal-bancos-escenarios';
import { makeCfdi } from './cfdi-escenarios';
import { useOperacionesCfdi } from '../src/views/cfdi/useOperacionesCfdi';

type Client=NonNullable<Parameters<typeof useOperacionesCfdi>[1]>;
const doc=makeCfdi({});
const xml={companyId:doc.companyId,xmlRaw:'<Comprobante/>'};

function mount(isPeriodLocked=false,isReadOnlyClient=false,deleted=true) {
  const sent:string[]=[];
  const flags:unknown[]=[];
  const client:Client={
    uploadCfdi:async payload=>{sent.push('archivo '+payload.companyId);return doc;},
    deleteCfdi:async id=>{sent.push('eliminar '+id);return {deleted};},
    autoPolizaFromCfdi:async(id,opts)=>{
      sent.push('póliza '+id);
      flags.push(opts);
      return {
        id:'p1',companyId:doc.companyId,tipo:'DIARIO',folio:1,fecha:'2025-10-15',
        ejercicio:base.year,periodo:base.period,concepto:'Prueba',cfdiUuid:doc.uuid,origin:'ADD_AUTO',
        totalCargos:1160,totalAbonos:1160,isBalanced:true,createdAt:'2025-10-15T12:00:00Z',movements:[],
      };
    },
  };
  const ops=screenState(()=>useOperacionesCfdi({
    activeCompanyId:doc.companyId,currentYear:base.year,currentPeriod:base.period,isPeriodLocked,isReadOnlyClient,
    setConfirmDeleteCfdiId:v=>sent.push('confirmación '+String(v)),setSelectedCfdiIds:()=>{},
    onUploadXmlSuccess:()=>sent.push('cargado'),onAutoPolizaSuccess:()=>sent.push('contabilizado'),
  },client));
  return {sent,flags,ops};
}

test('El usuario de consulta no puede importar, contabilizar ni eliminar comprobantes',async()=>{
  const {ops,sent}=mount(false,true);
  await expect(ops.uploadXmlMutation.mutateAsync(xml)).rejects.toThrow('solo lectura');
  await expect(ops.autoPolizaMutation.mutateAsync({cfdiId:doc.id})).rejects.toThrow('solo lectura');
  await expect(ops.deleteCfdiMutation.mutateAsync(doc.id)).rejects.toThrow('solo lectura');
  expect(sent).toEqual([]);
});

test('Un periodo bloqueado detiene pólizas y bajas antes del envío',async()=>{
  const {ops,sent}=mount(true);
  await expect(ops.autoPolizaMutation.mutateAsync({cfdiId:doc.id})).rejects.toThrow('cerrado');
  await expect(ops.deleteCfdiMutation.mutateAsync(doc.id)).rejects.toThrow('bloqueado');
  expect(sent).toEqual([]);
});

test('Las opciones de deducibilidad, segmento y 69-B corresponden al documento elegido',async()=>{
  const {ops,sent,flags}=mount();
  await ops.uploadXmlMutation.mutateAsync(xml);
  await ops.autoPolizaMutation.mutateAsync({cfdiId:doc.id,direction:'EMITIDO',allowEfos69B:true,deductiblePct:0});
  await ops.autoPolizaMutation.mutateAsync({cfdiId:doc.id,direction:'RECIBIDO',allowEfos69B:true,
    allowOverAppliedCredit:true,deductiblePct:50,businessSegmentId:'seg1'});
  await ops.deleteCfdiMutation.mutateAsync(doc.id);
  expect(flags[0]).not.toHaveProperty('allowEfos69B');
  expect(flags[0]).toHaveProperty('deductiblePct',0);
  expect(flags[1]).toMatchObject({allowEfos69B:true,allowOverAppliedCredit:true,deductiblePct:50,businessSegmentId:'seg1'});
  expect(sent).toEqual(['archivo '+doc.companyId,'cargado','póliza '+doc.id,'contabilizado',
    'póliza '+doc.id,'contabilizado','eliminar '+doc.id,'confirmación null']);
});

test('La vista individual exige confirmación positiva de la baja',async()=>{
  const {ops,sent}=mount(false,false,false);
  await expect(ops.deleteCfdiMutation.mutateAsync(doc.id)).rejects.toThrow('no confirmó');
  expect(sent).toEqual(['eliminar '+doc.id]);
});
