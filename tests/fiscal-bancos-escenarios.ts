import type { InventoryPeriodRecord } from '../src/shared/types/cost-of-sales.types';
import { queryKeys } from '../src/lib/query-keys';
import { QueryClient } from '@tanstack/react-query';
import type { Company, CxcCxpAgingResponse, DiotReportResponse } from '../src/shared/types';
import { computeFiscalWorkpaper } from '../src/shared/engine/fiscal.engine';
import { computeFixedAssetsTotals } from '../src/shared/engine/fixed-assets-totals';
import { SAMPLE_ACCOUNT, SAMPLE_ASSET } from './fiscal-bancos-datos';

export const company: Company = {
  id:'comp-1', name:'Operación de prueba', rfc:'AAA010101AAA', regimenFiscal:'601',
  codigoPostal:'06600',maskFormat:'###-##-###',currentYear:2025,currentPeriod:10,createdAt:'2025-01-02',
};
const companyId=company.id;
const ejercicio=company.currentYear;
const periodo=company.currentPeriod;
export const base = { companyId, year:ejercicio, period:periodo, accounts:[SAMPLE_ACCOUNT], onFeedback:()=>{} };

export const diot:DiotReportResponse = {
  company,ejercicio,periodo,filename:'diot.txt',batchTxtContent:'04|03|AAA010101AAA',
  totals:{actosPagados16:1000,ivaAcreditable16:160,ivaRetenido:0,isrRetenido:0,ivaTrasladadoCobrado:200,ivaNetoCargoFavor:40},
  rows:[{
    rfc:'AAA010101AAA',nombre:'Proveedor de servicios',tipoTercero:'04',tipoOperacion:'03',
    actosPagados16:1000,ivaAcreditable16:160,ivaRetenido:0,isrRetenido:0,totalPagado:1160,cfdiCount:1,
    batchLine:'04|03|AAA010101AAA',
  }],
};
const buckets = {'0_30':0,'31_60':0,'61_90':0,'90_PLUS':0};
const cartera:CxcCxpAgingResponse = {
  companyId,asOfDate:'2025-10-31',cxcTotal:0,cxpTotal:0,cxcBuckets:buckets,cxpBuckets:buckets,cxcItems:[],cxpItems:[],
};
const inventory:InventoryPeriodRecord = {
  id:'inv',companyId,ejercicio,periodo,initialInventory:0,purchasesFromBalance:220,purchasesOverride:null,
  effectivePurchases:220,finalInventory:0,costOfSales:220,method:'ANALITICO',polizaId:null,
};
const workpaper = computeFiscalWorkpaper({
  company, ejercicio, periodo,
  parameters:{companyId,ejercicio,periodo,coeficienteUtilidad:0.2,perdidasFiscalesPendientes:0,
    pagosProvisionalesAnteriores:0,saldoFavorIvaAnterior:0,tipoCambioDofCierre:17.23},
  ingresosPeriodo:1200,ingresosAcumuladosEjercicio:9600,deduccionesAutorizadasPeriodo:220,
  ivaTrasladadoCobrado:192,ivaAcreditablePagado:160,isrRetenidoPorPagar:0,
  ivaRetenidoPorPagar:0,isrRetenidoFavorPeriodo:0,usdCfdis:[],
});

export function fiscalClient() {
  const client = new QueryClient({ defaultOptions:{queries:{enabled:false,retry:false,gcTime:Infinity}} });
  const period = [companyId,ejercicio,periodo];
  client.setQueryData(queryKeys.cfdis(companyId),[]);
  client.setQueryData(queryKeys.reports(companyId,ejercicio,periodo),{trialBalance:[]});
  client.setQueryData(['third-parties',companyId],[]);
  client.setQueryData(['accounts',...period],base.accounts);
  client.setQueryData(['polizas',...period],[]);
  client.setQueryData(['cxc-cxp',companyId,cartera.asOfDate],cartera);
  client.setQueryData(['inventory-cost',...period],inventory);
  client.setQueryData(['fixed-assets',...period],{assets:[SAMPLE_ASSET],totals:computeFixedAssetsTotals([SAMPLE_ASSET])});
  client.setQueryData(['fiscal-workpaper',...period],workpaper);
  return client;
}
