import { useEffect, useMemo, useState } from 'react';
import { checkRfc69BStatus } from '../../shared/sat-69b';
import type { CfdiDocument, ThirdPartyRecord } from '../../shared/types';
import { canOverrideEfos69B, resolveAllowEfos69B, resolveEfosLevel } from './cfdiContabilizarOptions';

/** Estado 69-B del modal Contabilizar: advertencia, bloqueo y confirmación explícita (solo Presunto RECIBIDO). */
export function useCfdiEfosState(
  selectedCfdi: CfdiDocument | null,
  matchedThirdParty: ThirdPartyRecord | null
) {
  const [efosConfirmed, setEfosConfirmed] = useState<boolean>(false);
  useEffect(() => {
    setEfosConfirmed(false);
  }, [selectedCfdi?.id]);

  const counterpartyRfc = selectedCfdi
    ? (selectedCfdi.direction === 'EMITIDO' ? selectedCfdi.receptorRfc : selectedCfdi.emisorRfc).trim().toUpperCase()
    : '';
  const efosState = useMemo(() => {
    const efosCheck = counterpartyRfc ? checkRfc69BStatus(counterpartyRfc) : { isEfos: false, status: 'LIMPIO' as const };
    const valEfosUpper = String(selectedCfdi?.validacionEfos || '').trim().toUpperCase();
    const tp69B = matchedThirdParty?.estatus69B;
    const isEfosWarning =
      efosCheck.isEfos ||
      tp69B === 'PRESUNTO_EFOS' ||
      tp69B === 'DEFINITIVO_EFOS' ||
      valEfosUpper.startsWith('100') ||
      valEfosUpper.includes('PRESUNT') ||
      valEfosUpper.includes('DEFINITIV');
    const efosLevel = resolveEfosLevel({
      rfcStatus: efosCheck.status,
      tp69B,
      validacionEfos: selectedCfdi?.validacionEfos
    });
    const isEfosDefinitivoBlocked = efosLevel === 'DEFINITIVO';
    const efosSituacionLabel =
      ('record' in efosCheck ? efosCheck.record?.situacion : undefined) ||
      (tp69B === 'DEFINITIVO_EFOS' ? 'DEFINITIVO' : tp69B === 'PRESUNTO_EFOS' ? 'PRESUNTO' : valEfosUpper || 'EFOS');
    return { isEfosWarning, isEfosDefinitivoBlocked, efosSituacionLabel, efosLevel };
  }, [counterpartyRfc, selectedCfdi?.validacionEfos, matchedThirdParty]);

  const canOverrideEfos = canOverrideEfos69B(selectedCfdi, efosState.efosLevel);
  // Presunto sin confirmación (o emitido) bloquea; el flag solo viaja si el usuario confirma.
  const isEfosBlocked =
    efosState.isEfosDefinitivoBlocked ||
    (efosState.efosLevel === 'PRESUNTO' && !(canOverrideEfos && efosConfirmed));
  const allowEfos69B = resolveAllowEfos69B(selectedCfdi, efosState.efosLevel, efosConfirmed);

  return { ...efosState, canOverrideEfos, isEfosBlocked, efosConfirmed, setEfosConfirmed, allowEfos69B };
}
