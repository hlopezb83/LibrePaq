import {company, fiscalClient} from './fiscal-bancos-escenarios';
import {SAMPLE_ACCOUNT as bank} from './fiscal-bancos-datos';
import {CatalogoCuentasView} from '../src/views/CatalogoCuentasView';
import {AccountLedgerModal} from '../src/components/account-ledger/AccountLedgerModal';
import {AccountPickerCombobox} from '../src/components/account-picker/AccountPickerCombobox';
import {AccountEditorModal} from '../src/views/catalogo/AccountEditorModal';
import {CatalogoCsvImportPreviewModal} from '../src/views/catalogo/CatalogoCsvImportPreviewModal';
import {ReclassifyAccountModal} from '../src/views/catalogo/ReclassifyAccountModal';
import {buildCatalogoImportPreview} from '../src/lib/services/catalogo-csv.service';
import type {AccountLedgerResponse} from '../src/shared/types';
export const noop=()=>{};
export const accounts=[{...bank,code:'102-01',id:'padre',isAffectable:false,level:2,parentCode:'102'},
  bank,{...bank,id:'destino',code:'102-01-002',name:'Banco Destino'}];
export const ledger:AccountLedgerResponse={
  account:bank,ejercicio:company.currentYear,periodo:company.currentPeriod,initialBalance:1000,totalCharges:500,totalCredits:200,
  finalBalance:1300,entries:[{movementId:'abono',polizaId:'pol-1',fecha:'2025-10-05',periodo:10,tipoPoliza:'DIARIO',folioPoliza:31,
    accountCode:bank.code,accountName:bank.name,referencia:'Ref-1',concepto:'Prueba auxiliar',cfdiUuid:null,cargo:500,abono:200,runningBalance:1300}]
};
export const ledgerKey=['account-ledger',company.id,bank.id,company.currentYear,10,10];
export function catalogClient(response=ledger){
  const q=fiscalClient();
  q.setQueryData(['accounts',company.id,company.currentYear,10],accounts);
  q.setQueryData(ledgerKey,response);
  return q;
}
export const csv=['Código,Nombre,Código Agrupador SAT,Tipo,Naturaleza,Nivel,Afectable,Saldo Inicial',
 '102-01-001,Banco,102.01,ACTIVO,DEUDORA,3,Sí,1000',
 '601-01-099,Otro gasto,601.84,GASTOS,DEUDORA,3,Sí,200'].join('\n');
export const editor={
  dialogRef:{current:null},isOpen:true,editingAccountId:null,formError:null,parentCode:'102-01',parentAccounts:accounts.slice(0,1),
  accounts,code:bank.code,name:bank.name,satGroupCode:bank.satGroupCode,type:bank.type,nature:bank.nature,initialBalanceRaw:'1000',
  setParentCode:noop,setCode:noop,setName:noop,setSatGroupCode:noop,setType:noop,setNature:noop,setLevel:noop,
  setInitialBalanceRaw:noop,suggestNextCodeForParent:()=>bank.code,onClose:noop,onSave:noop,isSaving:false,activeCompany:company,
};
const reclass={isOpen:true,companyId:company.id,currentYear:company.currentYear,currentPeriod:10,isPeriodLocked:false,
  isReadOnlyClient:false,accounts,onClose:noop};
const imp={preview:buildCatalogoImportPreview('catalogo.csv',csv,accounts),isImporting:false,onClose:noop,onConfirm:noop};
export const catalogViews={
  cuentas:<CatalogoCuentasView/>,
  auxiliar:<AccountLedgerModal accountId={bank.id} companyId={company.id} onClose={noop}/>,
  alta:<AccountEditorModal {...editor}/>,
  cambios:<AccountEditorModal {...editor} editingAccountId={bank.id} setCurrency={noop} currency="USD" isPeriodLocked/>,
  agrupadora:<AccountEditorModal {...editor} isAffectable={false} formError="Cuenta inválida" isJanLocked/>,
  pendientes:<AccountEditorModal {...editor} isSaving isWriteBlocked/>,
  selector:<AccountPickerCombobox accounts={accounts} value={bank.id} onChange={noop}/>,
  vacio:<AccountPickerCombobox accounts={[]} value="" disabled onChange={noop}/>,
  archivo:<CatalogoCsvImportPreviewModal {...imp}/>,
  importando:<CatalogoCsvImportPreviewModal {...imp} isImporting hasPolizas={false}/>,
  reemplazar:<CatalogoCsvImportPreviewModal {...imp} hasPolizas={false} replaceBaseCatalog/>,
  reclasificar:<ReclassifyAccountModal {...reclass}/>,
  bloqueado:<ReclassifyAccountModal {...reclass} isPeriodLocked/>,
  lectura:<ReclassifyAccountModal {...reclass} isReadOnlyClient/>
};
