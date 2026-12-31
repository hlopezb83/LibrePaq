import { expect, test } from 'bun:test';
import { appendRepRetentions } from '../src/shared/engine/rep-retentions';
import { computeRepDocBreakdown } from '../src/shared/engine/rep-valuation';
import { makeCfdi } from './cfdi-escenarios';
import { makeSeedCatalog } from './cuentas-prueba';
import { buildSatAnexo24Xml } from '../src/shared/sat-anexo24';
import { FISCAL_ACCOUNT_ROLES, SAT_GROUP_CODES } from '../src/shared/sat-constants';
import { TEMPLATES_RECIBIDOS, TEMPLATES_EMITIDOS } from '../src/shared/sat-monthly-templates';
import { extractPagosComplemento } from '../src/shared/cfdi-preview-payments';
import { parseCfdiPreview } from '../src/shared/cfdi-preview-parser';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { reportData } from './reportes-escenarios';
import { company } from './fiscal-bancos-escenarios';

import { SAT_NUM_ORDEN_REGEX, SAT_NUM_TRAMITE_REGEX } from '../src/shared/sat-anexo24-auxiliaries';
import { assertSolicitudAttrsIfStrict, buildAnexo24SolicitudAttrs } from '../src/shared/anexo24-solicitud';
import { validateAnexo24XmlXsd, type Anexo24XsdValidationResult } from '../src/shared/sat-anexo24-zip';

const stamp='B19C8BA8-3FA0-45B2-B513-5FC97FD99C81';
const replaced='D981ED36-3B17-4208-A36B-A0F12CC4BE2D';
const invoice='D74A1DCA-7350-4442-BA8D-5B42E55C89BB';
function xml(type:string,body:string){
  return '<cfdi:Comprobante Version="4.0" TipoDeComprobante="'+type+'" Fecha="2026-10-07T13:50:00" Moneda="MXN" SubTotal="100.01" Total="116.01">'+
    '<cfdi:Emisor Rfc="AAA010101AAA" Nombre="Origen"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="Destino"/>'+
    body+'<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="'+stamp+'"/></cfdi:Complemento></cfdi:Comprobante>';
}

test('Los catálogos de cuentas, agrupadores y plantillas mantienen identificadores y orden',()=>{
  const rows=[FISCAL_ACCOUNT_ROLES,SAT_GROUP_CODES,TEMPLATES_RECIBIDOS,TEMPLATES_EMITIDOS];
  expect(rows.map(r=>Object.keys(r).length)).toEqual([45,191,11,6]);
  expect(SAT_GROUP_CODES[0]?.code).toBe('101');
  expect(SAT_GROUP_CODES.at(-1)?.code).toBe('899');
});

test('La nota prioriza el UUID asociado al crédito y conserva la sustitución para consulta',()=>{
  const input=xml('E',
    '<cfdi:CfdiRelacionados TipoRelacion="04"><cfdi:CfdiRelacionado UUID="'+replaced+'"/></cfdi:CfdiRelacionados>'+
    '<cfdi:CfdiRelacionados TipoRelacion="01"><cfdi:CfdiRelacionado UUID="'+invoice+'"/></cfdi:CfdiRelacionados>'+
    '<cfdi:Conceptos><cfdi:Concepto Descripcion="Devolución" Importe="100.01"/></cfdi:Conceptos>');
  const document=parseCfdiXmlString(input,{requireStamp:true});
  expect(document.uuidRelacionado).toBe(invoice);
  expect(document.uuidsRelacionados).toEqual([invoice,replaced]);
  const preview=parseCfdiPreview({...document,companyId:company.id,id:stamp,direction:'EMITIDO',polizaId:null,statusSat:'VIGENTE'});
  expect(preview.comprobante.total).toBe(116.01);
  expect(preview.emisor.rfc).toBe('AAA010101AAA');
});

test('El REP conserva parcialidad, saldo y paridad y señala una equivalencia faltante',()=>{
  const body='<pago20:Pagos><pago20:Pago Monto="200" MonedaP="MXN" FechaPago="2026-10-06T12:00:00">'+
    '<pago20:DoctoRelacionado IdDocumento="'+invoice+'" MonedaDR="USD" EquivalenciaDR="0.05" '+
    'ImpPagado="10" NumParcialidad="2" ImpSaldoAnt="45" ImpSaldoInsoluto="35" ObjetoImpDR="01"/>'+
    '</pago20:Pago></pago20:Pagos>';
  const data=parseCfdiXmlString(xml('P',body));
  expect(data.total).toBe(200);
  expect(data.relatedDocs?.[0]).toMatchObject({
    idDocumento:invoice,monedaDr:'USD',numParcialidad:2,impSaldoInsoluto:35,impPagado:10,equivalenciaDr:0.05,
  });
  expect(parseCfdiXmlString(xml('P',body.replace('EquivalenciaDR="0.05"',''))).tipoCambioInvalido).toBe(true);
});

test('Cinco salidas de Anexo 24 para la misma empresa, periodo y asientos',()=>{
  const {current,polizas}=reportData();
  const entries=polizas.map((p,i)=>({...p,id:'p'+i,companyId:company.id}));
  const files=['catalogo','balanza','polizas','auxiliar_folios','auxiliar_cuentas'].map(type=>
    buildSatAnexo24Xml(company,2026,10,type,current.trialBalance,entries,{tipoSolicitud:'DE',numTramite:'DE1234567890'}));
  expect(new Set(files.map(file=>file.filename)).size).toBe(5);
  for(const file of files){
    expect(file.xml).toContain(company.rfc);
    expect(file.xml).toContain('2026');
  }
  expect(files.map(file=>file.filename.slice(-6))).toEqual(['CT.xml','BN.xml','PL.xml','XF.xml','XC.xml']);
});

test('Los impuestos del REP permanecen ligados a cada documento en la vista previa',()=>{
  const body='<pago20:Pagos><pago20:Pago Monto="106" MonedaP="MXN">'+
    '<pago20:DoctoRelacionado IdDocumento="'+invoice+'" MonedaDR="MXN" ImpPagado="106" ObjetoImpDR="02">'+
    '<pago20:ImpuestosDR><pago20:TrasladosDR><pago20:TrasladoDR BaseDR="100" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="16"/></pago20:TrasladosDR>'+
    '<pago20:RetencionesDR><pago20:RetencionDR BaseDR="100" ImpuestoDR="001" TipoFactorDR="Tasa" TasaOCuotaDR="0.100000" ImporteDR="10"/></pago20:RetencionesDR></pago20:ImpuestosDR>'+
    '</pago20:DoctoRelacionado></pago20:Pago></pago20:Pagos>';
  const doc=parseCfdiXmlString(xml('P',body));
  const preview=parseCfdiPreview({...doc,companyId:company.id,id:stamp,direction:'RECIBIDO',polizaId:null,statusSat:'VIGENTE'});
  expect(preview.pagos?.[0]?.doctosRelacionados[0]).toMatchObject({
    idDocumento:invoice,impPagado:106,objetoImpDr:'02',impuestosDr:[
      {tipo:'Traslado',impuesto:'002',base:100,tipoFactor:'Tasa',tasaOCuota:'0.160000',importe:16},
      {tipo:'Retencion',impuesto:'001',base:100,tipoFactor:'Tasa',tasaOCuota:'0.100000',importe:10},
    ],
  });
});

test('La vista previa del REP conserva el orden y los valores predeterminados sin claves DR',()=>{
  const pago = extractPagosComplemento({ Pago: { DoctoRelacionado: {
    '@_IdDocumento':invoice,
    RetencionDR: { '@_ImporteDR':'3.516' },
    TrasladoDR: { '@_BaseDR':'72.225', '@_ImporteDR':'11.556' }
  } } });
  expect(pago?.[0]?.doctosRelacionados[0]?.impuestosDr).toEqual([
    {tipo:'Traslado',impuesto:'002',base:72.22,tipoFactor:'Tasa',tasaOCuota:'',importe:11.56},
    {tipo:'Retencion',impuesto:'001',base:0,tipoFactor:'Tasa',tasaOCuota:'',importe:3.52}
  ]);
});

test('Un REP con retenciones distingue el importe al pago del histórico y respeta la prioridad del encabezado',()=>{
  const accounts=makeSeedCatalog(company.id);
  const entry={docUuid:invoice,histMxnCents:10000,payMxnCents:12500,histIvaCents:1280,payIvaCents:1600,
    deductiblePct:70,meta:{totalMxn:200,isrRetenidoMxn:12,ivaRetenidoMxn:8}};
  for(const direction of ['RECIBIDO','EMITIDO'] as const){
    const cfdi=makeCfdi({tipoComprobante:'P',direction,isrRetenido:10,ivaRetenido:5});
    const lines:Parameters<typeof appendRepRetentions>[2]=[];
    const details={...computeRepDocBreakdown(cfdi,12500,1600),entries:[entry]};
    const result=appendRepRetentions(cfdi,accounts,lines,'P-16',12500,10000,details);
    expect(result).toEqual({histIsr:800,payIsr:1000,histIva:400,payIva:500,deferredIva:direction==='RECIBIDO'?350:0});
    expect(lines.map(m=>[m.accountCode,m.cargo,m.abono])).toEqual(direction==='RECIBIDO'
      ? [['216-02-001',8,0],['216-01-004',0,10],['216-02-002',4,0],['216-01-002',0,5]]
      : [['113-02-001',10,0],['113-02-003',0,8],['113-01-002',5,0],['113-01-003',0,4]]);
  }
});

test('Sin desglose de retenciones el REP prorratea antes de redondear y rechaza un IVA ambiguo',()=>{
  const cfdi=makeCfdi({tipoComprobante:'P',direction:'RECIBIDO'});
  const accounts=makeSeedCatalog(company.id);
  const details=computeRepDocBreakdown(cfdi,12500,1600);
  const overrides={relatedPpdTotal:200,relatedPpdIsrRetenido:10.01,relatedPpdIvaRetenido:5.01};
  const run=()=>appendRepRetentions(cfdi,accounts,[],'P-17',12500,10000,details,overrides);
  expect(run()).toEqual({histIsr:501,payIsr:626,histIva:251,payIva:313,deferredIva:313});
  for(const docUuid of [invoice,replaced])details.entries.push({docUuid,histMxnCents:5000,payMxnCents:6250,
    histIvaCents:640,payIvaCents:800,deductiblePct:100});
  expect(run).toThrow('Falta el desglose de IVA retenido por UUID del REP múltiple.');
});

test('El Anexo 24 distingue entre orden y trámite y rechaza solicitudes incompletas en modo estricto',()=>{
  expect(SAT_NUM_ORDEN_REGEX.test('ABC0123456/26')).toBe(true);
  expect(SAT_NUM_TRAMITE_REGEX.test('DE123456789012')).toBe(true);
  expect(SAT_NUM_TRAMITE_REGEX.test('ABC0123456/26')).toBe(false);
  for(const tipoSolicitud of ['AF','FC','DE','CO'] as const) {
    const attrs=buildAnexo24SolicitudAttrs({tipoSolicitud});
    expect(()=>assertSolicitudAttrsIfStrict(attrs,true)).toThrow(['AF','FC'].includes(tipoSolicitud)?'NumOrden':'NumTramite');
    expect(()=>assertSolicitudAttrsIfStrict(attrs,false)).not.toThrow();
  }
  const result:Anexo24XsdValidationResult=validateAnexo24XmlXsd('polizas','');
  expect(result).toEqual({isValid:false,errors:['XML vacío.'],warnings:[]});
});
