import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { apiClient } from '../../../lib/api-client';
import { readLocalDeliverableBranding, type DeliverableBrandingConfig } from '../../../lib/deliverable-branding';
import type { Company } from '../../../shared/types';

export function useMembreteLocal(
  company: Company, effectiveYear: number, effectivePeriod: number,
  isReadOnly: boolean, toast: ReturnType<typeof useToast>
) {
  const initialBranding = useMemo(
    () => readLocalDeliverableBranding(company.id, { year: effectiveYear, period: effectivePeriod }),
    [company.id, effectiveYear, effectivePeriod]
  );
  const [cfg, setCfg] = useState<DeliverableBrandingConfig>(initialBranding);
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

  return {
    cfg, updateField, isUserDirtyRef, lastPersistedJsonRef, autoSaveTimerRef,
    flushPendingSave
  };
}
