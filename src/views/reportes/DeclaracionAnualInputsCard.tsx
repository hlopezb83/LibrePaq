import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { Dia17SyncComparison } from '../../shared/engine/dia17-annual-sync';
import type { AnnualTaxInputs, AnnualTaxRegimeType, SaveAnnualTaxInputsPayload } from '../../shared/types/annual-tax.types';
import { type InputFieldKey, FIELDS, buildDrafts, parseDraftNumber, formatUpdatedAt } from './camposDeclaracionAnual';
import { FormularioAnual } from './FormularioAnual';

interface DeclaracionAnualInputsCardProps {
  inputs: AnnualTaxInputs;
  tipoRegimenAnual: AnnualTaxRegimeType;
  isSaving: boolean;
  isReadOnly?: boolean;
  onSave: (payload: SaveAnnualTaxInputsPayload) => void;
  onDirtyChange?: (dirty: boolean) => void;
  provisionalSync?: Dia17SyncComparison;
  suggestedCucaAportacionesCents?: number;
  onSyncDia17Provisional?: () => void;
}

export function useDatosAnuales({
  inputs,
  tipoRegimenAnual,
  isSaving,
  isReadOnly = false,
  onSave,
  onDirtyChange,
  provisionalSync,
  suggestedCucaAportacionesCents = 0,
  onSyncDia17Provisional
}: DeclaracionAnualInputsCardProps) {
  const submitLock = useSubmitLock();
  const [drafts, setDrafts] = useState<Record<InputFieldKey, string>>(() => buildDrafts(inputs));
  const [validationError, setValidationError] = useState<string | null>(null);

  const isPersonaFisica = tipoRegimenAnual === 'PF_RESICO' || tipoRegimenAnual === 'PF_ART152';
  const isPfResico = tipoRegimenAnual === 'PF_RESICO';
  const visibleFields = useMemo(
    () =>
      isPfResico
        ? []
        : isPersonaFisica
          ? FIELDS.filter((f) => !f.pmOnly)
          : FIELDS.filter((f) => !f.pfOnly),
    [isPfResico, isPersonaFisica]
  );

  useEffect(() => {
    if (!isSaving) submitLock.release();
  }, [isSaving, submitLock]);

  useEffect(() => {
    setDrafts(buildDrafts(inputs));
    setValidationError(null);
  }, [inputs]);

  const isDirty = useMemo(
    () =>
      visibleFields.some(
        (field) =>
          parseDraftNumber(drafts[field.key], field.key.startsWith('inpc') ? 4 : 2) !== (inputs[field.key] ?? 0)
      ),
    [drafts, inputs, visibleFields]
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const handleDiscard = () => {
    setDrafts(buildDrafts(inputs));
    setValidationError(null);
  };

  const lastSavedText = formatUpdatedAt(inputs.updatedAt);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isReadOnly || isSaving || !isDirty) return;
    const inpcAnt = parseDraftNumber(drafts.inpcCierreAnterior, 4);
    const inpcAct = parseDraftNumber(drafts.inpcCierreActual, 4);
    if (!isPersonaFisica && (inpcAnt <= 0 || inpcAct <= 0)) {
      setValidationError('Los índices INPC de cierre anterior y del ejercicio deben ser mayores a 0.');
      return;
    }
    if (!submitLock.tryAcquire()) return;
    setValidationError(null);
    onSave({
      companyId: inputs.companyId,
      ejercicio: inputs.ejercicio,
      inpcCierreAnterior: inpcAnt,
      inpcCierreActual: inpcAct,
      cucaInicial: parseDraftNumber(drafts.cucaInicial),
      aportacionesCapital: parseDraftNumber(drafts.aportacionesCapital),
      reduccionesCapital: parseDraftNumber(drafts.reduccionesCapital),
      cufinInicial: parseDraftNumber(drafts.cufinInicial),
      dividendosPagados: parseDraftNumber(drafts.dividendosPagados),
      ptuPagadaAnterior: parseDraftNumber(drafts.ptuPagadaAnterior),
      noDeduciblesManual: parseDraftNumber(drafts.noDeduciblesManual),
      deduccionesPersonales: parseDraftNumber(drafts.deduccionesPersonales)
    });
  };

  return {
    inputs, isSaving, isReadOnly, provisionalSync, suggestedCucaAportacionesCents,
    onSyncDia17Provisional, drafts, setDrafts, validationError, setValidationError,
    isPersonaFisica, isPfResico, visibleFields, isDirty, handleDiscard, lastSavedText,
    handleSubmit
  };
}

export function DeclaracionAnualInputsCard(props: DeclaracionAnualInputsCardProps) {
  const estado = useDatosAnuales(props);
  return <FormularioAnual {...estado} />;
}
