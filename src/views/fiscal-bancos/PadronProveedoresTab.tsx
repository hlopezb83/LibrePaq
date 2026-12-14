import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { isReadOnlyWriteBlocked } from '../../lib/support-impersonation';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import type { AccountWithBalance } from '../../shared/types';
import { extractThirdPartyDraft, usePadronProveedores } from './usePadronProveedores';
import { PadronProveedoresContenido } from './PadronProveedoresContenido';

export interface PadronProveedoresTabProps {
  companyId: string;
  accounts: AccountWithBalance[];
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
  initialRfcToClassify?: { rfc: string; nombre?: string; tipoTercero?: '04' | '05' | '15'; tipoOperacion?: DiotTipoOperacion } | null;
  onClearInitialClassify?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function usePanelPadron({
  companyId,
  accounts,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  initialRfcToClassify,
  onClearInitialClassify,
  onDirtyChange
}: PadronProveedoresTabProps) {
  const { isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const {
    affectableAccounts,
    thirdParties,
    filteredThirdParties,
    searchQuery,
    setSearchQuery,
    selectThirdPartyForEdit,
    resetForm,
    isEditing,
    loadingTp,
    isErrorTp,
    refetchTp,
    tpRfc,
    tpNombre,
    setTpNombre,
    tpRol,
    setTpRol,
    tpTipoTercero,
    setTpTipoTercero,
    tpIdFiscal,
    setTpIdFiscal,
    tpPais,
    setTpPais,
    tpJurisdiccionFiscal,
    setTpJurisdiccionFiscal,
    tpContrapartidaAcc,
    setTpContrapartidaAcc,
    tpOperacion,
    setTpOperacion,
    tpExpenseAcc,
    setTpExpenseAcc,
    tpIvaRate,
    setTpIvaRate,
    tpRegionFronteriza,
    setTpRegionFronteriza,
    tpDeductiblePct,
    setTpDeductiblePct,
    tpArt5Classification,
    setTpArt5Classification,
    tpEfos,
    setTpEfos,
    is69BModalOpen,
    setIs69BModalOpen,
    tpRfcRes,
    handleRfcChange,
    handle69BImportComplete,
    saveThirdPartyMutation,
    deleteThirdPartyMutation
  } = usePadronProveedores({ companyId, accounts, isReadOnlyClient: isReadOnly, onFeedback });

  const editingTp = isEditing ? thirdParties.find((tp) => tp.rfc === tpRfc.trim()) : undefined;
  const editingDraft = editingTp ? extractThirdPartyDraft(editingTp, accounts) : null;
  const isFormDirty = editingDraft
    ? tpNombre !== editingDraft.nombre ||
      tpRol !== editingDraft.rol ||
      tpTipoTercero !== editingDraft.tipoTerceroDiot ||
      tpIdFiscal !== editingDraft.idFiscal ||
      tpPais !== editingDraft.pais ||
      tpJurisdiccionFiscal !== editingDraft.jurisdiccionFiscal ||
      tpContrapartidaAcc !== editingDraft.cuentaContrapartidaCode ||
      tpExpenseAcc !== editingDraft.cuentaOperacionCode ||
      tpIvaRate !== editingDraft.tasaIvaDefault ||
      tpRegionFronteriza !== editingDraft.regionFronteriza ||
      tpDeductiblePct !== editingDraft.deductiblePct ||
      tpArt5Classification !== editingDraft.art5IvaClassification ||
      tpOperacion !== editingDraft.tipoOperacionDiot ||
      tpEfos !== editingDraft.estatus69B
    : Boolean(isEditing) || tpRfc.trim() !== '' || tpNombre.trim() !== '';

  useEffect(() => {
    onDirtyChange?.(isFormDirty);
    return () => onDirtyChange?.(false);
  }, [isFormDirty, onDirtyChange]);

  const queryClient = useQueryClient();
  const cloud69bRfcs = useMemo(
    () =>
      Array.from(
        new Set(thirdParties.map((tp) => tp.rfc.trim().toUpperCase()).filter((r) => r.length >= 12))
      ).sort(),
    [thirdParties]
  );
  const cloud69bRfcsKey = cloud69bRfcs.join(',');
  useQuery({
    queryKey: queryKeys.cloud69bCheck(companyId, cloud69bRfcsKey),
    queryFn: async () => {
      const res = await apiClient.checkRfcsAgainstCloud69B(cloud69bRfcs, companyId);
      if (res.matches.length > 0) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.thirdParties(companyId) });
      }
      return res;
    },
    enabled: Boolean(!isReadOnly && !isReadOnlyWriteBlocked() && companyId && cloud69bRfcs.length > 0),
    staleTime: 5 * 60_000,
    retry: false
  });

  useEffect(() => {
    if (!initialRfcToClassify) return;
    const match = thirdParties.find((tp) => tp.rfc === initialRfcToClassify.rfc);
    if (match) {
      selectThirdPartyForEdit(match);
    } else if (!loadingTp) {
      handleRfcChange(initialRfcToClassify.rfc);
      if (initialRfcToClassify.nombre) setTpNombre(initialRfcToClassify.nombre);
      if (initialRfcToClassify.tipoTercero) setTpTipoTercero(initialRfcToClassify.tipoTercero);
      if (initialRfcToClassify.tipoOperacion) setTpOperacion(initialRfcToClassify.tipoOperacion);
      document.getElementById('tp-operacion-diot')?.focus();
    }
    if (!loadingTp) {
      onClearInitialClassify?.();
    }
  }, [
    initialRfcToClassify,
    thirdParties,
    loadingTp,
    selectThirdPartyForEdit,
    handleRfcChange,
    setTpNombre,
    setTpTipoTercero,
    setTpOperacion,
    onClearInitialClassify
  ]);

  return {
    isReadOnly, affectableAccounts, thirdParties, filteredThirdParties, searchQuery,
    setSearchQuery, selectThirdPartyForEdit, resetForm, isEditing, loadingTp, isErrorTp,
    refetchTp, tpRfc, tpNombre, setTpNombre, tpRol, setTpRol, tpTipoTercero, setTpTipoTercero,
    tpIdFiscal, setTpIdFiscal, tpPais, setTpPais, tpJurisdiccionFiscal,
    setTpJurisdiccionFiscal, tpContrapartidaAcc, setTpContrapartidaAcc, tpOperacion,
    setTpOperacion, tpExpenseAcc, setTpExpenseAcc, tpIvaRate, setTpIvaRate,
    tpRegionFronteriza, setTpRegionFronteriza, tpDeductiblePct, setTpDeductiblePct,
    tpArt5Classification, setTpArt5Classification, tpEfos, setTpEfos, is69BModalOpen,
    setIs69BModalOpen, tpRfcRes, handleRfcChange, handle69BImportComplete,
    saveThirdPartyMutation, deleteThirdPartyMutation
  };
}

export function PadronProveedoresTab(props: PadronProveedoresTabProps) {
  const estado = usePanelPadron(props);
  return <PadronProveedoresContenido {...estado} />;
}
