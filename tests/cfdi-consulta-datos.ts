import { makeCfdi } from './cfdi-escenarios';
import { company } from './fiscal-bancos-escenarios';

export const invoice=makeCfdi({
  xmlRaw:'<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Moneda="MXN" SubTotal="1000" Total="1160">'+
    '<cfdi:Emisor Rfc="CCC010101CCC" Nombre="Prueba"/><cfdi:Receptor Rfc="AAA010101AAA"/>'+
    '<cfdi:Conceptos><cfdi:Concepto Cantidad="1" Descripcion="Flete" ClaveProdServ="78101800" Importe="1000" '+
    'ValorUnitario="1000" ObjetoImp="02"/></cfdi:Conceptos></cfdi:Comprobante>',
});
export const requestParams={
  companyId:company.id,companyRfc:company.rfc,defaultStartDate:'2025-10-01',defaultEndDate:'2025-10-31',
};
export const requests=[{
   id:'sat1',companyId:company.id,idSolicitudSat:'FOLIO-SIMULADO',tipoSolicitud:'RECIBIDOS' as const,
   fechaInicial:'2025-10-01',fechaFinal:'2025-10-31',estadoSolicitud:'EN_PROCESO' as const,codigoEstadoSat:'5000',
   mensajeSat:'En proceso',idPaqueteSat:null,cfdisDescargados:0,modoEjecucion:'SANDBOX_CRYPTO' as const,
   soapRequestXml:'',soapResponseXml:'',createdAt:'2025-10-31T21:20:00Z',
}];
export const files={cerInputRef:{current:null},keyInputRef:{current:null},cerFileName:'',keyFileName:'',
  onFilesSelected:async()=>{},companyRfc:company.rfc};
export const receipts=[{
  fechaPago:'2025-10-29',formaDePagoP:'03',monedaP:'USD',tipoCambioP:'17.25',monto:20,numOperacion:'OP1',
  doctosRelacionados:[{idDocumento:invoice.uuid,serie:'A',folio:'100',monedaDr:'USD',equivalenciaDr:'1',numParcialidad:'1',
    impSaldoAnt:60,impPagado:20,impSaldoInsoluto:40,impuestosDr:[]}],
}];
