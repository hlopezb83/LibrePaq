import type { Dispatch, RefObject, SetStateAction } from 'react';
import type {
  Account,
  BusinessSegment,
  CfdiDocument,
  Company,
  PolizaTemplate,
  PolizaType
} from '../../shared/types';
import type { PolizaEditorSnapshot } from './polizaDirtyCheck';

export interface DraftMovement {
  _rowId?: string;
  _ivaBaseRowId?: string;
  accountId: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
  cfdiUuid?: string | null;
  paymentMethodSat?: string | null;
  bankCodeOri?: string | null;
  accountOri?: string | null;
  bankCodeDest?: string | null;
  accountDest?: string | null;
  beneficiaryName?: string | null;
  beneficiaryRfc?: string | null;
  chequeNum?: string | null;
  businessSegmentId?: string | null;
}

export interface PolizaEditorDraftState {
  editingPolizaId: string | null;
  missingApproval?: boolean;
  editingFolio?: number;
  editingPolizaPeriodo?: number | null;
  tipo: PolizaType;
  fecha: string;
  concepto: string;
  cfdiUuid: string;
  cfdiUuids: string[];
  formError: string | null;
  movements: DraftMovement[];
  totalCargos: number;
  totalAbonos: number;
  difference: number;
  isBalanced: boolean;
  isDateDifferentPeriod: boolean;
  editorSessionId?: number;
  initialSnapshot?: PolizaEditorSnapshot | null;
}

export interface PolizaEditorContext {
  activeCompany?: Company | null;
  currentYear?: number;
  currentPeriod?: number;
  isPeriodLocked: boolean;
  predictedNextFolio: number;
  pendingCfdis: CfdiDocument[];
  allCfdis?: CfdiDocument[];
  accounts: Account[];
  affectableAccounts: Account[];
  businessSegments?: BusinessSegment[];
  polizaTemplates?: PolizaTemplate[];
  isSavingTemplate?: boolean;
  isPendingSave: boolean;
}

export interface PolizaEditorActions {
  onClose: () => void;
  setTipo: (t: PolizaType) => void;
  setFecha: (f: string) => void;
  setConcepto: (c: string) => void;
  handleSelectCfdiForForm: (uuid: string, options?: { confirmed?: boolean }) => void;
  handleAddCfdiUuid: (uuid: string) => void;
  handleRemoveCfdiUuid: (uuid: string) => void;
  setFormError: (e: string | null) => void;
  setMovements: Dispatch<SetStateAction<DraftMovement[]>>;
  applyQuickTemplate: (tpl: 'GASTO_16' | 'VENTA_PPD' | 'PAGO_IMPUESTOS') => void;
  applySavedTemplate?: (tpl: PolizaTemplate, baseAmount?: number) => void;
  onSaveAsTemplate?: (name: string) => Promise<void>;
  addIva16Line: (idx: number) => void;
  autoBalanceDifference: () => void;
  applyBalanceToRow: (idx: number, type: 'cargo' | 'abono') => void;
  onUseActivePeriodDate?: () => void;
  onSave: () => void;
}

export interface PolizaEditorModalProps {
  dialogRef: RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  draftState: PolizaEditorDraftState;
  context: PolizaEditorContext;
  actions: PolizaEditorActions;
}

export function buildPolizaEditorGroups(
  m: PolizaEditorDraftState &
    Omit<PolizaEditorContext, 'isPendingSave'> &
    Omit<PolizaEditorActions, 'onClose' | 'onSave' | 'onSaveAsTemplate' | 'onUseActivePeriodDate'> & {
      isEditorPeriodLocked: boolean;
      cfdis: CfdiDocument[];
      handleSaveAsTemplate?: (name: string) => Promise<void>;
      handleUseActivePeriodDate?: () => void;
      isPendingSave: boolean;
      onClose: () => void;
      onSave: () => void;
    }
): {
  draftState: PolizaEditorDraftState;
  context: PolizaEditorContext;
  actions: PolizaEditorActions;
} {
  return {
    draftState: {
      editingPolizaId: m.editingPolizaId,
      missingApproval: m.missingApproval, editingFolio: m.editingFolio,
      editingPolizaPeriodo: m.editingPolizaPeriodo,
      tipo: m.tipo,
      fecha: m.fecha,
      concepto: m.concepto,
      cfdiUuid: m.cfdiUuid,
      cfdiUuids: m.cfdiUuids,
      formError: m.formError,
      movements: m.movements,
      totalCargos: m.totalCargos,
      totalAbonos: m.totalAbonos,
      difference: m.difference,
      isBalanced: m.isBalanced,
      isDateDifferentPeriod: m.isDateDifferentPeriod,
      editorSessionId: m.editorSessionId,
      initialSnapshot: m.initialSnapshot
    },
    context: {
      activeCompany: m.activeCompany,
      currentYear: m.currentYear,
      currentPeriod: m.currentPeriod,
      isPeriodLocked: m.isEditorPeriodLocked,
      predictedNextFolio: m.predictedNextFolio,
      pendingCfdis: m.pendingCfdis,
      allCfdis: m.cfdis,
      accounts: m.accounts,
      affectableAccounts: m.affectableAccounts,
      businessSegments: m.businessSegments,
      polizaTemplates: m.polizaTemplates,
      isSavingTemplate: m.isSavingTemplate,
      isPendingSave: m.isPendingSave
    },
    actions: {
      onClose: m.onClose,
      setTipo: m.setTipo,
      setFecha: m.setFecha,
      setConcepto: m.setConcepto,
      handleSelectCfdiForForm: m.handleSelectCfdiForForm,
      handleAddCfdiUuid: m.handleAddCfdiUuid,
      handleRemoveCfdiUuid: m.handleRemoveCfdiUuid,
      setFormError: m.setFormError,
      setMovements: m.setMovements,
      applyQuickTemplate: m.applyQuickTemplate,
      applySavedTemplate: m.applySavedTemplate,
      onSaveAsTemplate: m.handleSaveAsTemplate,
      addIva16Line: m.addIva16Line,
      autoBalanceDifference: m.autoBalanceDifference,
      applyBalanceToRow: m.applyBalanceToRow,
      onUseActivePeriodDate: m.handleUseActivePeriodDate,
      onSave: m.onSave
    }
  };
}
