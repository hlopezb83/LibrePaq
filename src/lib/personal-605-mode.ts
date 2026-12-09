import { useCallback, useEffect, useRef, useState } from 'react';
import { annualTaxClient } from './annual-tax-client';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { isCloudBackendActive } from './supabase';
import { isCompanyRegimen605, type Sueldos605ManualInputs } from '../shared/engine/sueldos-605.engine';
import type { AnnualTaxInputs } from '../shared/types/annual-tax.types';
import type { Company } from '../shared/types';

const MODE_EVENT = 'librepaq-605-mode-changed';
const INPUTS_EVENT = 'librepaq-605-inputs-changed';

function getModeStorageKey(companyId: string): string {
  return `librepaq_force_full_erp_${companyId}`;
}

function getInputsStorageKey(companyId: string, ejercicio: number): string {
  return `librepaq_605_inputs_${companyId}_${ejercicio}`;
}

export function getForceFullErpForCompany(companyId?: string | null): boolean {
  if (!companyId || typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(getModeStorageKey(companyId)) === 'true';
  } catch {
    return false;
  }
}

export function setForceFullErpForCompany(companyId: string, forceFull: boolean): void {
  if (!companyId || typeof localStorage === 'undefined') return;
  try {
    if (forceFull) {
      localStorage.setItem(getModeStorageKey(companyId), 'true');
    } else {
      localStorage.removeItem(getModeStorageKey(companyId));
    }
    window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: { companyId } }));
  } catch {
    // Ignore storage errors
  }
}

export function usePersonal605Mode(company?: Pick<Company, 'id' | 'rfc' | 'regimenFiscal'> | null) {
  const companyId = company?.id || '';
  const isRegimen605 = isCompanyRegimen605(company);
  const [forceFullErp, setForceState] = useState<boolean>(() => getForceFullErpForCompany(companyId));

  useEffect(() => {
    setForceState(getForceFullErpForCompany(companyId));
  }, [companyId]);

  useEffect(() => {
    const handler = () => setForceState(getForceFullErpForCompany(companyId));
    window.addEventListener(MODE_EVENT, handler);
    return () => window.removeEventListener(MODE_EVENT, handler);
  }, [companyId]);

  const setForceFullErp = useCallback(
    (next: boolean) => {
      if (!companyId) return;
      setForceFullErpForCompany(companyId, next);
      setForceState(next);
    },
    [companyId]
  );

  return {
    isRegimen605,
    forceFullErp,
    isPersonal605Active: isRegimen605 && !forceFullErp,
    setForceFullErp
  };
}

export const DEFAULT_SUELDOS_605_INPUTS: Sueldos605ManualInputs = {
  interesesHipotecariosD05: 0,
  interesesBancarios614: 0,
  isrRetenidoBancos614: 0,
  nivelColegiaturaD10: 'BACHILLERATO'
};

export function normalizeSueldos605ManualInputs(
  raw?: Partial<Sueldos605ManualInputs> | null
): Sueldos605ManualInputs {
  return {
    interesesHipotecariosD05: Math.max(0, Number(raw?.interesesHipotecariosD05 || 0)),
    interesesBancarios614: Math.max(0, Number(raw?.interesesBancarios614 || 0)),
    isrRetenidoBancos614: Math.max(0, Number(raw?.isrRetenidoBancos614 || 0)),
    nivelColegiaturaD10: raw?.nivelColegiaturaD10 || 'BACHILLERATO'
  };
}

export function loadSueldos605ManualInputs(companyId: string, ejercicio: number): Sueldos605ManualInputs {
  if (!companyId || typeof localStorage === 'undefined') return DEFAULT_SUELDOS_605_INPUTS;
  try {
    const raw = localStorage.getItem(getInputsStorageKey(companyId, ejercicio));
    if (!raw) return DEFAULT_SUELDOS_605_INPUTS;
    const parsed = JSON.parse(raw) as Partial<Sueldos605ManualInputs>;
    return normalizeSueldos605ManualInputs(parsed);
  } catch {
    return DEFAULT_SUELDOS_605_INPUTS;
  }
}

export function saveSueldos605ManualInputs(
  companyId: string,
  ejercicio: number,
  inputs: Sueldos605ManualInputs
): void {
  if (!companyId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getInputsStorageKey(companyId, ejercicio), JSON.stringify(inputs));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(INPUTS_EVENT, { detail: { companyId, ejercicio } }));
    }
  } catch {
    // Ignore storage errors
  }
}

export async function hydrateSueldos605ManualInputs(
  companyId: string,
  ejercicio: number
): Promise<{ inputs: Sueldos605ManualInputs; snapshotInputs: AnnualTaxInputs | null }> {
  const localFallback = loadSueldos605ManualInputs(companyId, ejercicio);
  if (!companyId || !isCloudBackendActive() || isGuestDemoMode()) {
    return { inputs: localFallback, snapshotInputs: null };
  }
  const summary = await annualTaxClient.getAnnualTaxSummary(companyId, ejercicio);
  const remote = summary.inputs?.sueldos605Inputs;
  if (!remote) {
    return { inputs: localFallback, snapshotInputs: summary.inputs };
  }
  const normalized = normalizeSueldos605ManualInputs(remote);
  saveSueldos605ManualInputs(companyId, ejercicio, normalized);
  return { inputs: normalized, snapshotInputs: summary.inputs };
}

export async function persistSueldos605ManualInputs(
  companyId: string,
  ejercicio: number,
  next: Sueldos605ManualInputs,
  cachedSnapshotInputs?: AnnualTaxInputs | null
): Promise<{ inputs: Sueldos605ManualInputs; snapshotInputs: AnnualTaxInputs | null }> {
  const normalized = normalizeSueldos605ManualInputs(next);
  if (!companyId) return { inputs: normalized, snapshotInputs: null };

  if (!isCloudBackendActive() || isGuestDemoMode()) {
    saveSueldos605ManualInputs(companyId, ejercicio, normalized);
    return { inputs: normalized, snapshotInputs: null };
  }

  const base =
    cachedSnapshotInputs &&
    cachedSnapshotInputs.companyId === companyId &&
    cachedSnapshotInputs.ejercicio === ejercicio
      ? cachedSnapshotInputs
      : (await annualTaxClient.getAnnualTaxSummary(companyId, ejercicio)).inputs;

  const updated = await annualTaxClient.saveAnnualTaxInputs(companyId, {
    ...base,
    companyId,
    ejercicio,
    sueldos605Inputs: normalized
  });
  const persisted = normalizeSueldos605ManualInputs(updated.inputs?.sueldos605Inputs ?? normalized);
  saveSueldos605ManualInputs(companyId, ejercicio, persisted);
  return { inputs: persisted, snapshotInputs: updated.inputs };
}

export function useSueldos605ManualInputs(companyId: string, ejercicio: number) {
  const [inputs, setInputs] = useState<Sueldos605ManualInputs>(() =>
    loadSueldos605ManualInputs(companyId, ejercicio)
  );
  const [isSaving, setIsSaving] = useState(false);
  const snapshotInputsRef = useRef<AnnualTaxInputs | null>(null);

  useEffect(() => {
    snapshotInputsRef.current = null;
    setInputs(loadSueldos605ManualInputs(companyId, ejercicio));
    if (!companyId || !isCloudBackendActive() || isGuestDemoMode()) return;
    let cancelled = false;
    void hydrateSueldos605ManualInputs(companyId, ejercicio)
      .then((res) => {
        if (cancelled) return;
        snapshotInputsRef.current = res.snapshotInputs;
        setInputs(res.inputs);
      })
      .catch(() => {
        // Fallback silencioso a caché local si aún no hay conexión/datos en nube
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, ejercicio]);

  useEffect(() => {
    const handler = () => setInputs(loadSueldos605ManualInputs(companyId, ejercicio));
    window.addEventListener(INPUTS_EVENT, handler);
    return () => window.removeEventListener(INPUTS_EVENT, handler);
  }, [companyId, ejercicio]);

  const updateInputs = useCallback(
    async (next: Sueldos605ManualInputs) => {
      const normalized = normalizeSueldos605ManualInputs(next);
      setIsSaving(true);
      try {
        const res = await persistSueldos605ManualInputs(
          companyId,
          ejercicio,
          normalized,
          snapshotInputsRef.current
        );
        snapshotInputsRef.current = res.snapshotInputs;
        setInputs(res.inputs);
      } finally {
        setIsSaving(false);
      }
    },
    [companyId, ejercicio]
  );

  return { inputs, updateInputs, isSaving };
}

const BLOCKED_605_PREFIXES = ['/polizas', '/cuentas', '/fiscal-bancos'];

export function usePersonal605RouteGuard(params: {
  isPersonal605Active: boolean;
  isOwner: boolean;
  currentPath: string;
  onRedirect: () => void;
}) {
  const { isPersonal605Active, isOwner, currentPath, onRedirect } = params;
  useEffect(() => {
    if (isPersonal605Active && !isOwner && BLOCKED_605_PREFIXES.some((p) => currentPath.startsWith(p))) {
      onRedirect();
    }
  }, [isPersonal605Active, isOwner, currentPath, onRedirect]);
}
