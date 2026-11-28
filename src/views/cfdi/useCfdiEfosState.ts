import { useEffect, useMemo, useState } from 'react';
import { checkCfdi69BBlock } from '../../shared/engine/efos-69b-block';
import type { CfdiDocument, ThirdPartyRecord } from '../../shared/types';
import { canOverrideEfos69B, resolveAllowEfos69B, type EfosLevel } from './cfdiContabilizarOptions';

/** Estado 69-B del modal Contabilizar: fuente única `checkCfdi69BBlock` (EMITIDO nunca bloquea). */
export function useCfdiEfosState(
  selectedCfdi: CfdiDocument | null,
  matchedThirdParty: ThirdPartyRecord | null
) {
  const [efosConfirmed, setEfosConfirmed] = useState<boolean>(false);
  useEffect(() => {
    setEfosConfirmed(false);
  }, [selectedCfdi?.id]);

  const efosState = useMemo(() => {
    if (!selectedCfdi) {
      return {
        isEfosWarning: false,
        isEfosDefinitivoBlocked: false,
        isEfosBlocked: false,
        efosSituacionLabel: 'EFOS',
        efosLevel: 'NONE' as EfosLevel
      };
    }
    const tp69B = matchedThirdParty?.estatus69B;
    const blockCheck = checkCfdi69BBlock(selectedCfdi, tp69B, undefined, {
      allowEfos69B: efosConfirmed
    });
    const infoCheck =
      selectedCfdi.direction === 'EMITIDO'
        ? checkCfdi69BBlock(
            {
              direction: 'RECIBIDO',
              emisorRfc: selectedCfdi.receptorRfc,
              receptorRfc: selectedCfdi.emisorRfc,
              validacionEfos: selectedCfdi.validacionEfos
            },
            tp69B
          )
        : blockCheck;

    const efosLevel: EfosLevel = infoCheck.severity ?? 'NONE';
    const isEfosWarning = efosLevel !== 'NONE';
    const isEfosDefinitivoBlocked = blockCheck.isBlocked && blockCheck.severity === 'DEFINITIVO';
    const isEfosBlocked = blockCheck.isBlocked;
    const efosSituacionLabel = infoCheck.situacion || 'EFOS';

    return { isEfosWarning, isEfosDefinitivoBlocked, isEfosBlocked, efosSituacionLabel, efosLevel };
  }, [selectedCfdi, matchedThirdParty, efosConfirmed]);

  const canOverrideEfos = canOverrideEfos69B(selectedCfdi, efosState.efosLevel);
  const allowEfos69B = resolveAllowEfos69B(selectedCfdi, efosState.efosLevel, efosConfirmed);

  return { ...efosState, canOverrideEfos, efosConfirmed, setEfosConfirmed, allowEfos69B };
}
