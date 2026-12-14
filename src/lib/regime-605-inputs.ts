import { TUITION_LEVEL_CAPS_MXN, type TuitionLevelD10 } from '../shared/engine/sueldos-605.types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { annualTaxClient } from './annual-tax-client';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { isCloudBackendActive } from './supabase';
import { type Sueldos605ManualInputs } from '../shared/engine/sueldos-605.engine';
import type { AnnualTaxInputs } from '../shared/types/annual-tax.types';

const INPUTS_EVENT = 'librepaq-605-inputs-changed';

function getInputsStorageKey(companyId: string, ejercicio: number): string {
  return `librepaq_605_inputs_${companyId}_${ejercicio}`;
}

export const DEFAULT_SUELDOS_605_INPUTS: Sueldos605ManualInputs = {
  interesesHipotecariosD05: 0,
  interesesBancarios614: 0,
  isrRetenidoBancos614: 0,
  nivelColegiaturaD10: 'BACHILLERATO'
};

function amount(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function isLevel(value: unknown): value is TuitionLevelD10 {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TUITION_LEVEL_CAPS_MXN, value);
}

export function normalizeSueldos605ManualInputs(raw?: unknown): Sueldos605ManualInputs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_SUELDOS_605_INPUTS };
  const level = 'nivelColegiaturaD10' in raw ? raw.nivelColegiaturaD10 : null;
  return {
    interesesHipotecariosD05: amount('interesesHipotecariosD05' in raw ? raw.interesesHipotecariosD05 : null),
    interesesBancarios614: amount('interesesBancarios614' in raw ? raw.interesesBancarios614 : null),
    isrRetenidoBancos614: amount('isrRetenidoBancos614' in raw ? raw.isrRetenidoBancos614 : null),
    nivelColegiaturaD10: isLevel(level) ? level : DEFAULT_SUELDOS_605_INPUTS.nivelColegiaturaD10
  };
}

export function loadSueldos605ManualInputs(companyId: string, ejercicio: number): Sueldos605ManualInputs {
  if (!companyId || typeof localStorage === 'undefined') return DEFAULT_SUELDOS_605_INPUTS;
  try {
    const raw = localStorage.getItem(getInputsStorageKey(companyId, ejercicio));
    if (!raw) return DEFAULT_SUELDOS_605_INPUTS;
    const parsed: unknown = JSON.parse(raw);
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
