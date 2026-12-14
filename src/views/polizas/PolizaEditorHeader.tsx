import React, { useRef } from 'react';
import type { CfdiDocument, PolizaTemplate, PolizaType } from '../../shared/types';
import { EncabezadoAsiento } from './EncabezadoAsiento';

interface PolizaEditorHeaderProps {
  editingPolizaId: string | null;
  currentYear?: number;
  currentPeriod?: number;
  isPeriodLocked: boolean;
  tipo: PolizaType;
  setTipo: (t: PolizaType) => void;
  fecha: string;
  setFecha: (f: string) => void;
  concepto: string;
  setConcepto: (c: string) => void;
  conceptoInputRef: React.RefObject<HTMLInputElement | null>;
  onConceptoEnter: () => void;
  cfdiUuids: string[];
  pendingCfdis: CfdiDocument[];
  allCfdis?: CfdiDocument[];
  handleSelectCfdiForForm: (uuid: string) => void;
  handleAddCfdiUuid: (uuid: string) => void;
  handleRemoveCfdiUuid: (uuid: string) => void;
  formError: string | null;
  isDateDifferentPeriod: boolean;
  onUseActivePeriodDate?: () => void;
  applyQuickTemplate: (tpl: 'GASTO_16' | 'VENTA_PPD' | 'PAGO_IMPUESTOS') => void;
  polizaTemplates?: PolizaTemplate[];
  applySavedTemplate?: (tpl: PolizaTemplate, baseAmount?: number) => void;
}

export function useEncabezadoEditor({
  editingPolizaId,
  currentYear,
  currentPeriod,
  isPeriodLocked,
  tipo,
  setTipo,
  fecha,
  setFecha,
  concepto,
  setConcepto,
  conceptoInputRef,
  onConceptoEnter,
  cfdiUuids,
  pendingCfdis,
  allCfdis,
  handleSelectCfdiForForm,
  handleAddCfdiUuid,
  handleRemoveCfdiUuid,
  formError,
  isDateDifferentPeriod,
  onUseActivePeriodDate,
  applyQuickTemplate,
  polizaTemplates = [],
  applySavedTemplate
}: PolizaEditorHeaderProps) {
  const fechaInputRef = useRef<HTMLInputElement>(null);
  const focusConcepto = () => {
    conceptoInputRef.current?.focus();
    conceptoInputRef.current?.select();
  };

  return {
    editingPolizaId, currentYear, currentPeriod, isPeriodLocked, tipo, setTipo, fecha,
    setFecha, concepto, setConcepto, conceptoInputRef, onConceptoEnter, cfdiUuids,
    pendingCfdis, allCfdis, handleSelectCfdiForForm, handleAddCfdiUuid, handleRemoveCfdiUuid,
    formError, isDateDifferentPeriod, onUseActivePeriodDate, applyQuickTemplate,
    polizaTemplates, applySavedTemplate, fechaInputRef, focusConcepto
  };
}

export function PolizaEditorHeader(props: PolizaEditorHeaderProps) {
  const estado = useEncabezadoEditor(props);
  return <EncabezadoAsiento {...estado} />;
}
