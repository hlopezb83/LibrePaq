import { BANK_CSV_PRESETS, type BankCsvPreset, type ParsedRawBankCsv } from '../src/shared/csv-bank-mapper';
import { type SatMetadataParseResult } from '../src/shared/sat-metadata-parser';
import { getLoaded69BDatabase, getLoaded69BMeta, reset69BDatabaseCache, save69BDatabase, setSat69BStorageAdapter,
  type Sat69BRecord } from '../src/shared/sat-69b';
import { extractSerialNumber, parseAsn1Time, parseAsn1Length } from '../src/shared/sat-asn1';
import { type IsrProvisionalSummary, type IvaDefinitivoSummary, type FixedAsset } from '../src/shared/types/fiscal.types';
import { reportData } from './reportes-escenarios';
import { withBooks } from './repositorios-escenarios';
import { createFixedAssetRecord } from '../src/server/repositories/fixed-assets.repo';
import { expect, test } from 'bun:test';
import { parseCatalogoCsvWithReport } from '../src/lib/services/catalogo-csv-lector';
import { parseContpaqiTxtCatalog } from '../src/lib/services/catalogo-migration-parsers';
import { parseBankStatementCsv } from '../src/shared/csv-bank-parser';
import { detectBankCsvMapping,parseRawBankCsv,mapBankCsvRows } from '../src/shared/csv-bank-mapper';
import { normalizeBankDate, normalizeNonNegativeAmount, parseGeminiBankJson,
  type ExtractedBankMovement, type ExtractedBankStatementData } from '../src/shared/gemini-bank-extractor';
import { parseGeminiCsfResponseText, normalizeCsfMimeType } from '../src/shared/gemini-csf-extractor';
import { buildSatCfdiOfflineFallbackResult } from '../src/shared/sat-cfdi-status';
import { parseSatMetadataTxt, type SatMetadataEstatus } from '../src/shared/sat-metadata-parser';
import { extractCompanyFromCsfText } from '../src/shared/sat-csf-extractor';

const bankCsv=[
  'Fecha,Descripcion,Referencia,Cargo,Abono',
  '2026-02-01,Pago,AB1,10.15,0',
  '2026-02-02,Recibo,AB2,0,26.45',
].join('\n');
const uuid='318087B6-BC5C-47A8-A5E3-AE832B27C00F';

test('El lector bancario reconoce tabulador y barra vertical, pero el mapeador sólo usa coma o punto y coma',()=>{
  for(const separator of ['\t','|',';',',']) {
    const row=['2026-01-03','Compra','-17.32'].join(separator);
    const csv=['2025-01-01;Ignorar;1', ['Fecha','Descripcion','Monto'].join(separator),row].join('\n');
    expect(parseBankStatementCsv(csv,'')).toMatchObject([{fecha:'2026-01-03',cargoBanco:17.32,abonoBanco:0}]);
    expect(parseRawBankCsv(row).delimiter).toBe(separator===';'?';':',');
  }
  expect(parseRawBankCsv('"a;b;c;d";b,c').delimiter).toBe(',');
  expect(parseRawBankCsv('"a,b,c,d";b;c').headers).toEqual(['a,b,c,d','b','c']);
  const rows=parseBankStatementCsv('Reporte de cuenta\n2026-01-03|Cargo|-1.05\n2026-01-04|Abono|2.25','',2);
  expect(rows.map(r=>[r.cargoBanco,r.abonoBanco])).toEqual([[1.05,0],[0,2.25]]);
});

test('El catálogo infiere los padres aunque lleguen después y conserva la marca explícita de afectable',()=>{
  const codes=['102-01-001','102-01-000','102-00-000','102-02-000'];
  const csv=['Código;Nombre;Afectable;Moneda',...codes.map(c=>c+';"Bancos, caja, efectivo, otros";;USD')].join('\n');
  const txt=codes.map(c=>'C|'+c+'|Banco|102.01|A|0.00').join('\n');
  for(const parsed of [parseCatalogoCsvWithReport(csv),parseContpaqiTxtCatalog(txt)]) {
    expect(parsed.skipped).toEqual([]);
    expect(parsed.rows.map(r=>[r.code,r.parentCode,r.isAffectable])).toEqual([
      ['102-01-001','102-01-000',true],['102-01-000','102-00-000',false],
      ['102-00-000',null,false],['102-02-000','102-00-000',true]
    ]);
  }
  const explicit=parseCatalogoCsvWithReport('Código;Nombre;Afectable;Padre\n102-01-001;Banco;no;102-00-000');
  expect(explicit.rows[0]).toMatchObject({isAffectable:false,parentCode:'102-00-000'});
});

test('El mapeador y el lector de estados preservan centavos y sentido del movimiento',()=>{
  const {headers,rows}:ParsedRawBankCsv=parseRawBankCsv(bankCsv);
  const mapped=mapBankCsvRows(rows,detectBankCsvMapping(headers,rows));
  expect(mapped.map(r=>[r.fecha,r.cargo,r.abono])).toEqual([
    ['2026-02-01',10.15,0],['2026-02-02',0,26.45],
  ]);
  const ledger=parseBankStatementCsv(bankCsv,'2026-02-28');
  expect(ledger.map(r=>[r.fecha,r.cargoBanco,r.abonoBanco])).toEqual(mapped.map(r=>[r.fecha,r.cargo,r.abono]));
});

test('Un estado bancario sintético mantiene el orden, la referencia y la divisa sin acceso a la red',()=>{
  const valid:ExtractedBankMovement={fecha:'2026-10-15',referencia:'AB1',descripcion:'Prueba',cargo:11.05,abono:0};
  const fromPdf:ExtractedBankStatementData={banco:'Banco',cuenta:'123',moneda:'USD',periodo:'10',movimientos:[valid]};
  const received={...fromPdf,moneda:' usd ',movimientos:[null,valid,{...valid,fecha:'31/02/2026'},{...valid,cargo:0}]};
  expect(parseGeminiBankJson('respuesta '+JSON.stringify(received))).toEqual(fromPdf);
  expect(normalizeBankDate('2024-02-29')).toBe('2024-02-29');
  expect(normalizeBankDate('2025-02-29')).toBe('');
  expect(normalizeNonNegativeAmount('1,320.715')).toBe(1320.72);
  expect(normalizeNonNegativeAmount(Infinity)).toBe(0);
  expect(parseGeminiBankJson('{')).toBeNull();
});

test('Lectura de constancia fiscal por texto y JSON sin credenciales ni archivos oficiales',()=>{
  const json={name:'Transportes de Prueba',rfc:'TDE260101A11',codigoPostal:'06600',regimenFiscal:'601'};
  const lines='RFC: TDE260101A11\nDenominación/Razón Social: Transportes de Prueba\nCódigo Postal: 06600\nRégimen General de Ley Personas Morales';
  const text=extractCompanyFromCsfText(lines);
  const parsed=parseGeminiCsfResponseText(JSON.stringify(json));
  expect(text?.rfc).toBe(json.rfc);
  expect(parsed?.rfc).toBe(text?.rfc);
  expect(parsed?.codigoPostal).toBe('06600');
  expect(normalizeCsfMimeType('application/pdf')).toBe('application/pdf');
});

test('Los metadatos y la simulación local no reactivan un comprobante cancelado',()=>{
  const line=[uuid,'AAA010101AAA','Origen','BBB010101BBB','Destino','CCC010101CCC',
    '2026-10-01','2026-10-01','11.05','I','0','2026-10-02'].join('~');
  const {rows}:SatMetadataParseResult=parseSatMetadataTxt(line);
  const status:SatMetadataEstatus='CANCELADO';
  expect(rows[0]).toMatchObject({estatusSat:status,monto:11.05});
  const result=buildSatCfdiOfflineFallbackResult({uuid,total:11.05,rfcEmisor:'XAXX010101000',currentStatus:status},'<stub/>');
  expect(result.estadoSat).toBe(status);
  expect(result.modoConsulta).toBe('SANDBOX_CRYPTO');
});

test('Los formatos bancarios públicos conservan las opciones del selector',()=>{
  const options:readonly BankCsvPreset[]=BANK_CSV_PRESETS;
  expect(options.map(p=>p.id)).toEqual(['AUTO','BBVA','BANAMEX','SANTANDER','BANORTE']);
});

test('Los resúmenes públicos de ISR e IVA corresponden a los resultados del papel de trabajo',()=>{
  const {workpaper}=reportData();
  const isr:IsrProvisionalSummary=workpaper.isrProvisional;
  const iva:IvaDefinitivoSummary=workpaper.ivaDefinitivo;
  expect(Number.isFinite(isr.isrNetoAPagar)).toBe(true);
  expect(iva.ivaNetoAPagar).toBeGreaterThanOrEqual(0);
  withBooks(c=>{
    const record:FixedAsset=createFixedAssetRecord(c.id,{
      codigo:'A',nombre:'Equipo',categoria:'COMPUTO_30',fechaAdquisicion:'2026-01-01',
      montoOriginalInversion:5000,tasaAnualPct:30,mesesDepreciadosPrevios:0,
    }).assets[0]!;
    expect(record).toMatchObject({companyId:c.id,montoOriginalInversion:5000,estatus:'ACTIVO'});
  });
});

test('El almacenamiento del padrón 69-B no hereda metadatos al cambiar de fuente',()=>{
  const record:Sat69BRecord={rfc:' tst-260101aaa ',nombre:'Prueba',situacion:'PRESUNTO',status:'PRESUNTO_EFOS'};
  const empty={loadRecords:()=>null,loadMeta:()=>null,saveRecords:()=>{}};
  try{
    setSat69BStorageAdapter({...empty,loadRecords:()=>[record]});
    expect(getLoaded69BDatabase().has('TST260101AAA')).toBe(true);
    save69BDatabase([record,record],{cloudSynced:true});
    expect(getLoaded69BMeta()).toMatchObject({totalCount:1,cloudSynced:true});
    setSat69BStorageAdapter(empty);
    expect(getLoaded69BMeta()).toBeNull();
    setSat69BStorageAdapter({...empty,loadMeta:()=>({totalCount:2,cloudSynced:false,updatedAt:'2026-10-03'})});
    expect(getLoaded69BDatabase().size).toBe(0);
  }finally{
    setSat69BStorageAdapter(null);
    reset69BDatabaseCache();
  }
});

test('Certificados sintéticos con número de serie decimal o binario y fechas UTC o generalizadas',()=>{
  const encoder=new TextEncoder();
  expect(parseAsn1Length(Uint8Array.of(0x82,1,3),0)).toEqual({length:259,headerSize:3});
  expect(parseAsn1Time(encoder.encode('20500614171309Z'),0,15,0x18)).toBe('2050-06-14T17:13:09.000Z');
  expect(parseAsn1Time(encoder.encode('991231235959Z'),0,13,0x17)).toBe('1999-12-31T23:59:59.000Z');
  expect(extractSerialNumber(encoder.encode('00001'),0,5)).toBe('00001');
  expect(extractSerialNumber(Uint8Array.of(0,171),0,2)).toBe('00AB');
});
