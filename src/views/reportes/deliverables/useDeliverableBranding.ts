import { useState } from 'react';
import { useToast } from '../../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { apiClient } from '../../../lib/api-client';
import { DEFAULT_DELIVERABLE_CONFIG, hasAnyDefaultSignature } from '../../../lib/deliverable-branding';
import { MEXICO_TIMEZONE } from '../../../shared/date-utils';
import type { Company } from '../../../shared/types';
import { useMembreteLocal } from './useMembreteLocal';

export { DEFAULT_DELIVERABLE_CONFIG, hasAnyDefaultSignature };

export function useDeliverableBranding(
  company: Company,
  isReadOnly: boolean,
  year?: number,
  period?: number
) {
  const toast = useToast();
  const [isSavingBranding, setIsSavingBranding] = useState(false);
  const [isSavingOrgBranding, setIsSavingOrgBranding] = useState(false);
  const canSaveAtOrgLevel = Boolean(company.organizationId) && !isReadOnly;
  const effectiveYear = year ?? company.currentYear;
  const effectivePeriod = period ?? company.currentPeriod;

  const {
    cfg, updateField, isUserDirtyRef, lastPersistedJsonRef, autoSaveTimerRef,
    flushPendingSave
  } = useMembreteLocal(company, effectiveYear, effectivePeriod, isReadOnly, toast);
  const [issuanceDate, setIssuanceDate] = useState(() =>
    new Date().toLocaleDateString('es-MX', {
      timeZone: MEXICO_TIMEZONE,
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  );

  const persistBranding = async (saveAtOrgLevel: boolean) => {
    if (isReadOnly) return;
    if (saveAtOrgLevel && !company.organizationId) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const setLoading = saveAtOrgLevel ? setIsSavingOrgBranding : setIsSavingBranding;
    try {
      setLoading(true);
      const { savedToCloud } = await apiClient.saveDeliverableBranding(company.id, cfg, {
        isReadOnly,
        organizationId: company.organizationId ?? null,
        saveAtOrgLevel,
        year: effectiveYear,
        period: effectivePeriod
      });
      lastPersistedJsonRef.current = JSON.stringify(cfg);
      if (savedToCloud) {
        isUserDirtyRef.current = false;
        toast.success(
          saveAtOrgLevel
            ? 'Membrete aplicado a nivel Despacho y empresa actual'
            : 'Membrete y notas guardados en la Nube.'
        );
      } else {
        if (saveAtOrgLevel) {
          toast.success(
            'Membrete guardado en este equipo',
            'Conecta el almacenamiento en la nube para sincronizarlo con todo el despacho.'
          );
        } else {
          toast.success('Membrete guardado localmente.');
        }
      }
    } catch (err) {
      toast.error(
        toFriendlyErrorMessage(
          err,
          saveAtOrgLevel
            ? 'No se pudo aplicar el membrete a nivel Despacho.'
            : 'No se pudo guardar el membrete.'
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSaveBranding = () => persistBranding(false);
  const handleSaveOrgBranding = () => persistBranding(true);

  const isUsingDefaultSignatures = hasAnyDefaultSignature({
    firmName: cfg.firmName,
    auditorName: cfg.auditorName,
    auditorCedula: cfg.auditorCedula,
    legalRepName: cfg.legalRepName
  });

  return {
    isSavingBranding,
    isSavingOrgBranding,
    canSaveAtOrgLevel,
    handleSaveBranding,
    handleSaveOrgBranding,
    flushPendingSave,
    isUsingDefaultSignatures,
    firmName: cfg.firmName,
    setFirmName: (v: string) => updateField('firmName', v),
    preparerName: cfg.preparerName,
    setPreparerName: (v: string) => updateField('preparerName', v),
    auditorName: cfg.auditorName,
    setAuditorName: (v: string) => updateField('auditorName', v),
    auditorCedula: cfg.auditorCedula,
    setAuditorCedula: (v: string) => updateField('auditorCedula', v),
    legalRepName: cfg.legalRepName,
    setLegalRepName: (v: string) => updateField('legalRepName', v),
    legalRepTitle: cfg.legalRepTitle,
    setLegalRepTitle: (v: string) => updateField('legalRepTitle', v),
    issuanceCity: cfg.issuanceCity,
    setIssuanceCity: (v: string) => updateField('issuanceCity', v),
    issuanceDate,
    setIssuanceDate,
    logoDataUrl: cfg.logoDataUrl,
    setLogoDataUrl: (v: string) => updateField('logoDataUrl', v),
    accountantNotes: cfg.accountantNotes,
    setAccountantNotes: (v: string) => updateField('accountantNotes', v)
  };
}
