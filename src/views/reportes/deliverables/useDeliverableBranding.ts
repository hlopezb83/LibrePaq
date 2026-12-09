import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { apiClient } from '../../../lib/api-client';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  hasAnyDefaultSignature,
  readLocalDeliverableBranding,
  type DeliverableBrandingConfig
} from '../../../lib/deliverable-branding';
import { MEXICO_TIMEZONE } from '../../../shared/date-utils';
import type { Company } from '../../../shared/types';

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

  const initialBranding = useMemo(
    () => readLocalDeliverableBranding(company.id, { year: effectiveYear, period: effectivePeriod }),
    [company.id, effectiveYear, effectivePeriod]
  );
  const [cfg, setCfg] = useState<DeliverableBrandingConfig>(initialBranding);
  const [issuanceDate, setIssuanceDate] = useState(() =>
    new Date().toLocaleDateString('es-MX', {
      timeZone: MEXICO_TIMEZONE,
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  );

  const hasLoadedBrandingRef = useRef(false);
  const isUserDirtyRef = useRef(false);
  const lastPersistedJsonRef = useRef(JSON.stringify(initialBranding));
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateField = <K extends keyof DeliverableBrandingConfig>(key: K, val: DeliverableBrandingConfig[K]) => {
    isUserDirtyRef.current = true;
    setCfg((prev) => ({ ...prev, [key]: val }));
  };

  useEffect(() => {
    let active = true;
    hasLoadedBrandingRef.current = false;
    isUserDirtyRef.current = false;
    const local = readLocalDeliverableBranding(company.id, { year: effectiveYear, period: effectivePeriod });
    lastPersistedJsonRef.current = JSON.stringify(local);
    setCfg(local);

    void apiClient.loadDeliverableBranding(company.id, {
      organizationId: company.organizationId ?? null,
      year: effectiveYear,
      period: effectivePeriod
    })
      .then((loaded) => {
        if (!active) return;
        if (!isUserDirtyRef.current) {
          setCfg(loaded);
          lastPersistedJsonRef.current = JSON.stringify(loaded);
        }
        hasLoadedBrandingRef.current = true;
      })
      .catch((err) => {
        if (!active) return;
        hasLoadedBrandingRef.current = true;
        toast.error(toFriendlyErrorMessage(err, 'No se pudo cargar la configuración del membrete.'));
      });
    return () => {
      active = false;
    };
  }, [company.id, company.organizationId, effectiveYear, effectivePeriod, toast]);

  useEffect(() => {
    if (isReadOnly || !hasLoadedBrandingRef.current || !isUserDirtyRef.current) return;
    const serialized = JSON.stringify(cfg);
    if (serialized === lastPersistedJsonRef.current) return;
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void apiClient.saveDeliverableBranding(company.id, cfg, {
        isReadOnly,
        organizationId: company.organizationId ?? null,
        year: effectiveYear,
        period: effectivePeriod
      })
        .then(({ savedToCloud }) => {
          lastPersistedJsonRef.current = serialized;
          if (savedToCloud) isUserDirtyRef.current = false;
        })
        .catch((err) => {
          toast.error(toFriendlyErrorMessage(err, 'No se pudo autoguardar el membrete.'));
        });
    }, 600);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [company.id, company.organizationId, effectiveYear, effectivePeriod, cfg, isReadOnly, toast]);

  const flushPendingSave = () => {
    if (isReadOnly || !hasLoadedBrandingRef.current || !isUserDirtyRef.current) return;
    const currentCfg = cfgRef.current;
    const serialized = JSON.stringify(currentCfg);
    if (serialized === lastPersistedJsonRef.current) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    void apiClient.saveDeliverableBranding(company.id, currentCfg, {
      isReadOnly,
      organizationId: company.organizationId ?? null,
      year: effectiveYear,
      period: effectivePeriod
    })
      .then(({ savedToCloud }) => {
        lastPersistedJsonRef.current = serialized;
        if (savedToCloud) isUserDirtyRef.current = false;
      })
      .catch((err) => {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo guardar el membrete pendiente.'));
      });
  };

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
        toast.success(
          saveAtOrgLevel
            ? 'Membrete aplicado localmente (conecta Supabase para sincronizar con todo el Despacho).'
            : 'Membrete guardado localmente.'
        );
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
