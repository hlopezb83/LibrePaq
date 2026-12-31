import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

  const cancelAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  const saveDraft = useCallback((draft: DeliverableBrandingConfig, immediate: boolean) => {
    if (isReadOnly || !hasLoadedBrandingRef.current || !isUserDirtyRef.current) return;
    const serialized = JSON.stringify(draft);
    if (serialized === lastPersistedJsonRef.current) return;
    const save = () => {
      autoSaveTimerRef.current = null;
      void apiClient.saveDeliverableBranding(company.id, draft, {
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
          const message = immediate
            ? 'No se pudo guardar el membrete pendiente.'
            : 'No se pudo autoguardar el membrete.';
          toast.error(toFriendlyErrorMessage(err, message));
        });
    };
    if (immediate) {
      cancelAutoSave();
      save();
      return;
    }
    autoSaveTimerRef.current = setTimeout(save, 600);
    return cancelAutoSave;
  }, [company.id, company.organizationId, effectiveYear, effectivePeriod, isReadOnly, toast, cancelAutoSave]);

  useEffect(() => saveDraft(cfg, false), [cfg, saveDraft]);

  const flushPendingSave = () => { saveDraft(cfgRef.current, true); };

  return { cfg, updateField, isUserDirtyRef, lastPersistedJsonRef, cancelAutoSave, flushPendingSave };
}
