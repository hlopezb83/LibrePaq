import { useDirtyChange } from '../../hooks/useUnsavedChangesGuard';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useReleaseWhenIdle, useSubmitLock } from '../../hooks/useSubmitLock';
import type { Dia17SyncComparison } from '../../shared/engine/dia17-annual-sync';
import type { AnnualTaxInputs, AnnualTaxRegimeType, SaveAnnualTaxInputsPayload } from '../../shared/types/annual-tax.types';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { type InputFieldKey, FIELDS, buildDrafts, formatUpdatedAt } from './camposDeclaracionAnual';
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

  useReleaseWhenIdle(submitLock, isSaving);

  useEffect(() => {
    setDrafts(buildDrafts(inputs));
    setValidationError(null);
  }, [inputs]);

  const isDirty = useMemo(
    () =>
      visibleFields.some(
        (field) =>
          parseDecimalDraft(drafts[field.key], field.key.startsWith('inpc') ? 4 : 2) !== (inputs[field.key] ?? 0)
      ),
    [drafts, inputs, visibleFields]
  );

  useDirtyChange(isDirty, onDirtyChange);

  const handleDiscard = () => {
    setDrafts(buildDrafts(inputs));
    setValidationError(null);
  };

  const lastSavedText = formatUpdatedAt(inputs.updatedAt);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isReadOnly || isSaving || !isDirty) return;
    const inpcAnt = parseDecimalDraft(drafts.inpcCierreAnterior, 4);
    const inpcAct = parseDecimalDraft(drafts.inpcCierreActual, 4);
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
      cucaInicial: parseDecimalDraft(drafts.cucaInicial),
      aportacionesCapital: parseDecimalDraft(drafts.aportacionesCapital),
      reduccionesCapital: parseDecimalDraft(drafts.reduccionesCapital),
      cufinInicial: parseDecimalDraft(drafts.cufinInicial),
      dividendosPagados: parseDecimalDraft(drafts.dividendosPagados),
      ptuPagadaAnterior: parseDecimalDraft(drafts.ptuPagadaAnterior),
      noDeduciblesManual: parseDecimalDraft(drafts.noDeduciblesManual),
      deduccionesPersonales: parseDecimalDraft(drafts.deduccionesPersonales)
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
