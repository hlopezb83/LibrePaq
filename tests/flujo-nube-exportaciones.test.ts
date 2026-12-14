import {expect,test} from 'bun:test';
import {strFromU8,unzipSync} from 'fflate';
import {exportBankReconciliationXlsx,printBankReconciliationPdf} from '../src/views/fiscal-bancos/BankReconciliationExport';
import {exportFixedAssetsXlsx} from '../src/views/fiscal-bancos/ActivosFijosExport';
import {exportCxcCxpStatementXlsx} from '../src/views/fiscal-bancos/CxcCxpExport';
import {computeFixedAssetsTotals} from '../src/shared/engine/fixed-assets-totals';
import type {CxcCxpPartyStatementGroup} from '../src/shared/engine/cxc-cxp-helpers';
import {SAMPLE_RECON,SAMPLE_ASSET} from './fiscal-bancos-datos';

const title={companyName:'Industria <Prueba> & Cía',companyRfc:'AAA010101AAA'};
const reconciliation={...title,reconData:{...SAMPLE_RECON,statementLines:[
  {...SAMPLE_RECON.statementLines[0]!,referencia:'=1+2',descripcion:'Servicio <marítimo>'},
  {...SAMPLE_RECON.statementLines[0]!,id:'otro',matchedMovementId:'mov-2',matchedPolizaFolio:'E-002'}
]},reconFormula:{cargosBancoNoRegistrados:250,depositosBancoNoRegistrados:0,cargosContablesEnTransito:0,
  abonosContablesEnTransito:250,saldoConciliadoEstimado:750},bankStatementFinalBalance:1000};

// Se genera el XLSX real. Se intercepta únicamente la descarga local y se inspeccionan las hojas.
async function workbook(download:()=>Promise<void>){
  const oldDoc=Object.getOwnPropertyDescriptor(globalThis,'document');
  const oldCreate=Object.getOwnPropertyDescriptor(URL,'createObjectURL');
  const blobs:Blob[]=[];
  const removed=Promise.withResolvers<void>();
  const names:string[]=[];
  try{
    Object.defineProperty(globalThis,'document',{configurable:true,value:{
      createElement:()=>({style:{},download:'',click(){names.push(this.download);}}),
      body:{appendChild:()=>{},removeChild:()=>removed.resolve()}
    }});
    Object.defineProperty(URL,'createObjectURL',{configurable:true,value:(blob:Blob)=>{
      blobs.push(blob);return 'blob:prueba';
    }});
    await download();
    expect(blobs).toHaveLength(1);
    await removed.promise;
    expect(names).toHaveLength(1);
    const zip=unzipSync(new Uint8Array(await blobs[0]!.arrayBuffer()));
    const xml=(file:string)=>strFromU8(zip['xl/'+file+'.xml']??new Uint8Array());
    return {name:names[0],meta:xml('workbook'),text:xml('sharedStrings'),
      sheet:(index:number)=>xml('worksheets/sheet'+index)};
  }finally{
    if(oldDoc)Object.defineProperty(globalThis,'document',oldDoc);else Reflect.deleteProperty(globalThis,'document');
    if(oldCreate)Object.defineProperty(URL,'createObjectURL',oldCreate);else Reflect.deleteProperty(URL,'createObjectURL');
  }
}

test('Conciliación en Excel exporta los dos lados, partidas pendientes y texto protegido de fórmulas',async()=>{
  const data=await workbook(()=>exportBankReconciliationXlsx(reconciliation));
  expect(data.name).toBe('Conciliacion_102-01-001_AAA010101AAA_P10-2026.xlsx');
  expect(data.meta).toContain('Resumen Conciliación');
  expect(data.meta).toContain('Detalle Banco');
  expect(data.sheet(1).match(/<v>750<\/v>/g)).toHaveLength(2);
  expect(data.sheet(2).match(/<row\b/g)).toHaveLength(4);
  expect(data.sheet(3).match(/<row\b/g)).toHaveLength(4);
  expect(data.sheet(3)).not.toContain('<f>');
  expect(data.text+data.sheet(3)).toMatch(/(?:'|&apos;|&#39;)=1\+2/);
});

test('La vista imprimible escapa datos, omite conciliados y reporta una diferencia de 6 centavos',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
  let html='';
  let prints=0;
  try{
    const popup={document:{write:(page:string)=>{html=page;},close:()=>{}},focus:()=>{},print:()=>{prints++;}};
    Object.defineProperty(globalThis,'window',{configurable:true,value:{open:()=>popup}});
    expect(printBankReconciliationPdf(reconciliation)).toBe(true);
    expect(html).toContain('CUADRADA');
    expect(html).toContain('Industria &lt;Prueba&gt; &amp; Cía');
    expect(html).toContain('Servicio &lt;marítimo&gt;');
    expect(html).not.toContain('E-002');
    expect(printBankReconciliationPdf({...reconciliation,bankStatementFinalBalance:1000.06})).toBe(true);
    expect(html).toContain('CON DIFERENCIA');
    expect(prints).toBe(2);
  }finally{
    if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');
  }
});

test('El Excel de activos conserva los valores de cada activo y excluye las bajas de totales',async()=>{
  const assets=[SAMPLE_ASSET,{...SAMPLE_ASSET,id:'baja',codigo:'AF-002',estatus:'BAJA' as const,
    fechaBaja:'2026-04-05',precioVenta:12500.99}];
  const data=await workbook(()=>exportFixedAssetsXlsx({...title,year:2026,period:5,
    data:{assets,totals:computeFixedAssetsTotals(assets)}}));
  expect(data.name).toBe('Cedula_Activos_Fijos_AAA010101AAA_P05-2026.xlsx');
  expect(data.sheet(1)).toContain('<v>12500.99</v>');
  expect(data.sheet(1).match(/<v>30000<\/v>/g)).toHaveLength(3);
  expect(data.sheet(1)).not.toContain('<v>60000</v>');
});

test('El estado de cuenta individual de proveedor conserva REP e insoluto y omite la balanza global',async()=>{
  const amounts={rfc:'XEXX010101000',nombre:'Proveedor',totalOriginalMxn:1250.75,totalPagadoMxn:400,saldoInsolutoMxn:850.75};
  const party:CxcCxpPartyStatementGroup={...amounts,docCount:1,maxDaysPast:42,
    buckets:{'0_30':0,'31_60':850.75,'61_90':0,'90_PLUS':0},
    documents:[{...amounts,cfdiId:'cfdi-prueba',uuid:'DOC-01',direction:'RECIBIDO',serieFolio:'FA-7',
      fecha:'2026-09-10',moneda:'MXN',tipoCambio:1,daysPast:42,bucket:'31_60',parcialidades:[]}]
  };
  const data=await workbook(()=>exportCxcCxpStatementXlsx({...title,mode:'CXP',groups:[party],items:party.documents,
    asOfDate:'2026-10-22',amarre:{saldoBalanza:125000,saldoCarteraPpd:124000,diferencia:1000,prefix:'201'}}));
  expect(data.name).toBe('Estado_Cuenta_CXP_AAA010101AAA_2026-10-22.xlsx');
  expect(data.sheet(1)).not.toContain('<v>125000</v>');
  expect(data.sheet(2)).toContain('<v>850.75</v>');
  expect(data.sheet(2)).toContain('<v>400</v>');
  expect(data.sheet(2)+data.text).toContain('DOC-01');
});
