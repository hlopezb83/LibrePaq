import { base, company } from './fiscal-bancos-escenarios';
import type { CfdiDocument } from '../src/shared/types';
export function makeCfdi(overrides: Partial<CfdiDocument>): CfdiDocument {
  return {
    id: 'cfdi-1',
    companyId: 'comp-1',
    uuid: '11111111-1111-4111-8111-111111111111',
    serie: 'A',
    folio: '100',
    fecha: '2025-10-15T12:00:00',
    direction: 'RECIBIDO',
    tipoComprobante: 'I',
    emisorRfc: 'CCC010101CCC',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'AAA010101AAA',
    receptorNombre: 'Mi Empresa SA',
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    moneda: 'MXN',
    tipoCambio: 1,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    conceptoPrincipal: 'Servicios contables',
    claveProdServ: '84111500',
    statusSat: 'VIGENTE',
    validacionEfos: 'NO_LISTADO',
    polizaId: null,
    xmlRaw: '',
    createdAt: '2025-10-15T12:00:00Z',
    ...overrides
  };
}

export const noop=()=>{};
export const doc=makeCfdi({});
export const selectedCfdiIds=new Set([doc.id]);
export const common={currentYear:base.year,currentPeriod:base.period,activeCompanyId:base.companyId,activeCompany:company};
export const modal={isOpen:true,onClose:noop,onConfirm:noop,isPending:false,dialogRef:{current:null}};
export const accounts={operationAccountCode:'601-01-001',counterAccountCode:'201-01-001',setOperationAccountCode:noop,
  setCounterAccountCode:noop,affectableAccounts:base.accounts};
export const previewMovements=[{code:'601-01-001',name:'Servicio',concepto:'Compra',cargo:1160,abono:0},
  {code:'201-01-001',name:'Proveedor',concepto:'Compra',cargo:0,abono:1160}];
export const table={isLoading:false,filteredCfdis:[doc],selectedCfdiIds,toggleSelectAll:noop,toggleSelectOne:noop,
  copiedUuid:null,handleCopyUuid:noop,onPreviewInvoice:noop,onOpenContabilizarModal:noop,onOpenXmlViewer:noop,
  onVerifySat:noop,isVerifySatPending:false,confirmDeleteCfdiId:null,setConfirmDeleteCfdiId:noop,onConfirmDelete:noop,
  isDeletePending:false,filteredTotals:{subtotal:doc.subtotal,iva:doc.ivaTrasladado,retenciones:0,total:doc.total}};
