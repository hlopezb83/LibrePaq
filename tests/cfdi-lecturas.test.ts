import { expect, test } from 'bun:test';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-mappers';
import { mapCfdiRow, type CfdiDbRow } from '../src/server/connection';
import { mapCfdiRowWithExtras } from '../src/server/repositories/cfdi-repo-helpers';
import { computeRepDocBreakdown } from '../src/shared/engine/auto-poliza-related';

const rep = {
  id:'rep', company_id:'local', uuid:'rep-1', fecha:'2026-12-10', tipo_comprobante:'P',
  direction:'RECIBIDO', serie:'P', folio:'1', emisor_rfc:'AAA010101AAA', emisor_nombre:'Proveedor',
  receptor_rfc:'BBB010101BBB', receptor_nombre:'Empresa', concepto_principal:'Pago',
  clave_prod_serv:'84111506', moneda:'MXN', tipo_cambio:1, subtotal:0, descuento:0,
  iva_trasladado:0, isr_retenido:0, iva_retenido:0, total:500, metodo_pago:'PPD',
  forma_pago:'03', uso_cfdi:'CP01', uuid_relacionado:'PARCIAL', status_sat:'VIGENTE',
  poliza_id:null, xml_raw:'',
} satisfies CfdiDbRow;
const docs = [{idDocumento:'PARCIAL',numParcialidad:1,impSaldoAnt:1000,impPagado:500,impSaldoInsoluto:500}];
const taxes = {base16:0,iva16:0,base8:0,iva8:0,base0:500,baseExento:0,ieps:0};
const via = { nube: mapSupabaseCfdi, local: mapCfdiRow, localConExtras: mapCfdiRowWithExtras };
for (const [name,map] of Object.entries(via)) {
  test(name+' · un REP ilegible nunca recurre al total de cabecera',()=>{
    for (const value of ['{','{}','[null]','[{"idDocumento":"X","impPagado":"5OO"}]']) {
      expect(()=>computeRepDocBreakdown(map({...rep,related_docs:value}),50000,0)).toThrow(/CFDI/);
    }
    expect(()=>map({...rep,tax_breakdown:'{"iva16":"ilegible"}'})).toThrow(/fiscal/);
    expect(map({...rep, related_docs:null}).relatedDocs).toBeNull();
  });
  test(name+' · conserva relaciones, impuestos, información global y Carta Porte válidos',()=>{
    const global = {periodicidad:'01',meses:'12',anio:'2026'};
    const porte = {version:'3.1',idCcp:'CCP',idCcpValid:false,transpInternac:'No',totalDistRec:125.75};
    const mapped=map({...rep, related_docs:JSON.stringify(docs), tax_breakdown:JSON.stringify(taxes),
      informacion_global:JSON.stringify(global), carta_porte:JSON.stringify(porte)});
    expect(mapped.relatedDocs).toEqual(docs);
    expect(mapped.taxBreakdown).toEqual(taxes);
    expect(mapped.informacionGlobal).toEqual(global);
    expect(mapped.cartaPorte).toEqual(porte);
    expect(()=>map({...rep,informacion_global:'[]'})).toThrow(/global/);
    expect(()=>map({...rep,carta_porte:'{"version":6}'})).toThrow(/Carta Porte/);
  });
}
test('PostgREST entrega también columnas JSON ya materializadas',()=>{
  const mapped=mapSupabaseCfdi({...rep,related_docs:docs,tax_breakdown:taxes});
  expect(mapped.relatedDocs).toEqual(docs);
  expect(mapped.taxBreakdown).toEqual(taxes);
});
