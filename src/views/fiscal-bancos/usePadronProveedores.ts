import { useCallback, useEffect, useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { getReadOnlyWriteErrorMessage, isReadOnlyWriteBlocked } from '../../lib/support-impersonation';
import { validateRfcModulo11 } from '../../shared/accounting-engine';
import { checkRfc69BStatus } from '../../shared/sat-69b';
import type { ThirdPartyRecord } from '../../shared/types';
import { useDirectorioTerceros } from './useDirectorioTerceros';
import { extractThirdPartyDraft } from './cuentasPredeterminadasPadron';
export { resolvePadronDefaultAccounts, extractThirdPartyDraft } from './cuentasPredeterminadasPadron';

export function usePadronProveedores(params: Parameters<typeof useDirectorioTerceros>[0]) {
  const toast = useToast();
  const datos = useDirectorioTerceros(params);
  const {
    companyId, accounts, isReadOnlyClient, queryClient, affectableAccounts,
    thirdParties, loadingTp, isErrorTp, refetchTp, defaultProveedorAccs, tpRfc, setTpRfc,
    tpNombre, setTpNombre, tpRol, setTpRol, tpTipoTercero, setTpTipoTercero, tpIdFiscal,
    setTpIdFiscal, tpPais, setTpPais, tpJurisdiccionFiscal, setTpJurisdiccionFiscal,
    tpContrapartidaAcc, setTpContrapartidaAcc, tpOperacion, setTpOperacion, tpExpenseAcc,
    setTpExpenseAcc, tpIvaRate, setTpIvaRate, tpRegionFronteriza, setTpRegionFronteriza,
    tpDeductiblePct, setTpDeductiblePct, tpArt5Classification, setTpArt5Classification,
    tpEfos, setTpEfos, editingId, setEditingId, editingRfc, setEditingRfc, is69BModalOpen,
    setIs69BModalOpen, searchQuery, setSearchQuery, handleRolChange, isEditing,
    filteredThirdParties
  } = datos;

  const selectThirdPartyForEdit = useCallback((tp: ThirdPartyRecord) => {
    const draft = extractThirdPartyDraft(tp, accounts);
    setEditingId(tp.id);
    setEditingRfc(draft.rfc);
    setTpRfc(draft.rfc);
    setTpNombre(draft.nombre);
    setTpRol(draft.rol);
    setTpTipoTercero(draft.tipoTerceroDiot);
    setTpIdFiscal(draft.idFiscal);
    setTpPais(draft.pais);
    setTpJurisdiccionFiscal(draft.jurisdiccionFiscal);
    setTpContrapartidaAcc(draft.cuentaContrapartidaCode);
    setTpExpenseAcc(draft.cuentaOperacionCode);
    setTpIvaRate(draft.tasaIvaDefault);
    setTpRegionFronteriza(draft.regionFronteriza);
    setTpDeductiblePct(draft.deductiblePct);
    setTpArt5Classification(draft.art5IvaClassification);
    setTpOperacion(draft.tipoOperacionDiot);
    setTpEfos(draft.estatus69B);
    document.getElementById('tp-nombre')?.focus();
  }, []);

  const resetForm = useCallback(() => {
    setEditingId(null);
    setEditingRfc(null);
    setTpRfc('');
    setTpNombre('');
    setTpRol('PROVEEDOR');
    setTpTipoTercero('04');
    setTpIdFiscal('');
    setTpPais('');
    setTpJurisdiccionFiscal('');
    setTpContrapartidaAcc(defaultProveedorAccs.cuentaContrapartidaCode);
    setTpExpenseAcc(defaultProveedorAccs.cuentaOperacionCode);
    setTpIvaRate(16);
    setTpRegionFronteriza('NORTE');
    setTpDeductiblePct(100);
    setTpArt5Classification('');
    setTpOperacion('03');
    setTpEfos('LIMPIO');
  }, [defaultProveedorAccs]);

  useEffect(() => {
    resetForm();
    setSearchQuery('');
    setIs69BModalOpen(false);
  }, [companyId, resetForm]);

  const tpRfcRes = useMemo(() => {
    if (!tpRfc.trim()) return null;
    return validateRfcModulo11(tpRfc);
  }, [tpRfc]);

  const handleRfcChange = (val: string) => {
    const clean = val.toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
    setTpRfc(clean);
    if (editingRfc && clean !== editingRfc) {
      setEditingRfc(null);
    }
    if (clean.length >= 12) {
      const check = checkRfc69BStatus(clean);
      setTpEfos(check.status);
    } else {
      setTpEfos('LIMPIO');
    }
  };

  const saveThirdPartyMutation = useMutation({
    mutationFn: async () => {
      if (isReadOnlyClient || isReadOnlyWriteBlocked()) {
        throw new Error(isReadOnlyWriteBlocked() ? getReadOnlyWriteErrorMessage() : 'Modo solo lectura: no es posible modificar el padrón de terceros.');
      }
      const paisNorm = tpPais.trim().toUpperCase();
      const payload = {
        ...(editingId ? { id: editingId } : {}),
        companyId,
        rfc: tpRfc,
        nombre: tpNombre,
        rol: tpRol,
        cuentaOperacionCode: tpExpenseAcc,
        cuentaContrapartidaCode: tpContrapartidaAcc,
        tipoTerceroDiot: tpTipoTercero,
        tipoOperacionDiot: tpOperacion as ThirdPartyRecord['tipoOperacionDiot'],
        tasaIvaDefault: tpIvaRate,
        regionFronteriza: tpIvaRate === 8 ? tpRegionFronteriza : undefined,
        deductiblePct: tpDeductiblePct,
        art5IvaClassification: tpArt5Classification || null,
        estatus69B: tpEfos,
        idFiscal: tpTipoTercero === '05' ? tpIdFiscal.trim() || null : null,
        pais: tpTipoTercero === '05' ? paisNorm || null : null,
        jurisdiccionFiscal:
          tpTipoTercero === '05' && paisNorm === 'ZZZ' ? tpJurisdiccionFiscal.trim() || null : null
      };
      return apiClient.saveThirdParty(payload);
    },
    onSuccess: (saved) => {
      const targetCompanyId = saved.companyId || companyId;
      void queryClient.invalidateQueries({ queryKey: ['third-parties', targetCompanyId] });
      void queryClient.invalidateQueries({ queryKey: ['diot', targetCompanyId] });
      void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', targetCompanyId] });
      resetForm();
      toast.success(
        `RFC ${saved.rfc} guardado en el Padrón Fiscal`,
        `Cuenta contable predeterminada: ${saved.cuentaOperacionCode}.`
      );
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo guardar el tercero en el padrón.'));
    }
  });

  const deleteThirdPartyMutation = useMutation({
    mutationFn: async (thirdPartyId: string) => {
      if (isReadOnlyClient || isReadOnlyWriteBlocked()) {
        throw new Error(isReadOnlyWriteBlocked() ? getReadOnlyWriteErrorMessage() : 'Modo solo lectura: no es posible eliminar terceros.');
      }
      return apiClient.deleteThirdParty(companyId, thirdPartyId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['third-parties', companyId] });
      void queryClient.invalidateQueries({ queryKey: ['diot', companyId] });
      toast.success('Tercero eliminado del Padrón Fiscal.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar el tercero.'))
  });

  const handle69BImportComplete = (count: number) => {
    if (isReadOnlyClient || isReadOnlyWriteBlocked()) return;
    void queryClient.invalidateQueries({ queryKey: ['third-parties', companyId] });
    void queryClient.invalidateQueries({ queryKey: ['diot', companyId] });
    void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', companyId] });
    toast.success('Lista 69-B del SAT actualizada', `${count.toLocaleString()} RFCs procesados.`);
  };

  return {
    affectableAccounts, thirdParties, filteredThirdParties, searchQuery, setSearchQuery,
    selectThirdPartyForEdit, resetForm, isEditing, loadingTp, isErrorTp, refetchTp,
    tpRfc, setTpRfc: handleRfcChange, tpNombre, setTpNombre,
    tpRol, setTpRol: handleRolChange, tpTipoTercero, setTpTipoTercero,
    tpIdFiscal, setTpIdFiscal, tpPais, setTpPais, tpJurisdiccionFiscal, setTpJurisdiccionFiscal,
    tpContrapartidaAcc, setTpContrapartidaAcc, tpOperacion, setTpOperacion,
    tpExpenseAcc, setTpExpenseAcc, tpIvaRate, setTpIvaRate,
    tpRegionFronteriza, setTpRegionFronteriza, tpDeductiblePct, setTpDeductiblePct,
    tpArt5Classification, setTpArt5Classification,
    tpEfos, setTpEfos, is69BModalOpen, setIs69BModalOpen, tpRfcRes,
    handleRfcChange, handle69BImportComplete, saveThirdPartyMutation, deleteThirdPartyMutation
  };
}
