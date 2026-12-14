import { RefreshCw } from 'lucide-react';
import { Button, FormField, Input, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { fromCents } from '../../shared/accounting-engine';
import type { PapelDia17ParamsFormProps } from './PapelDia17ParamsForm';

type PapelDia17IsrFieldsProps = Pick<PapelDia17ParamsFormProps,
  'isResico' | 'isResicoPf' | 'isPfGeneral' | 'isWriteLocked' | 'lockTitle' | 'draftParams' |
  'updateDraftField' | 'normalizeDraftField' | 'coefError' | 'lossSync' | 'onSyncLosses'
>;

export function PapelDia17IsrFields({
  isResico, isResicoPf, isPfGeneral, isWriteLocked, lockTitle, draftParams,
  updateDraftField, normalizeDraftField, coefError, lossSync, onSyncLosses
}: PapelDia17IsrFieldsProps) {
  return (
    <>
      {!isPfGeneral && !isResicoPf && (
        <FormField
          label="Coeficiente Utilidad (C.U.)"
          htmlFor="dia17-coef-utilidad"
          hint={isResico ? 'No aplica en RESICO' : undefined}
          error={coefError}
        >
          <Input
            id="dia17-coef-utilidad"
            size="sm"
            type="text"
            inputMode="decimal"
            disabled={isWriteLocked || isResico}
            title={
              isWriteLocked
                ? lockTitle
                : isResico
                  ? 'No aplica en RESICO (tributa sobre flujo de efectivo)'
                  : 'Coeficiente de Utilidad según última declaración anual (Art. 14 LISR)'
            }
            value={draftParams.coefUtilidad}
            onChange={(e) => updateDraftField('coefUtilidad', e.target.value)}
            onBlur={() => normalizeDraftField('coefUtilidad')}
            className="font-mono tabular-nums text-right"
          />
        </FormField>
      )}

      {!isResicoPf && (
        <>
          <FormField
            label="Pérdidas x Amortizar ($)"
            htmlFor="dia17-perdidas-amortizar"
            labelExtra={
              lossSync?.hasDiscrepancy ? (
                <StatusBadge tone="amber" shape="tag" className="font-mono">
                  Anual: {formatCurrency(fromCents(lossSync.suggestedCents))}
                </StatusBadge>
              ) : undefined
            }
            hint={
              lossSync?.hasDiscrepancy && onSyncLosses && !isWriteLocked ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onSyncLosses}
                  leftIcon={<RefreshCw className="w-3 h-3" aria-hidden="true" />}
                  className="mt-1 h-6! px-2! text-[11px]!"
                >
                  Sincronizar pérdidas
                </Button>
              ) : undefined
            }
          >
            <Input
              id="dia17-perdidas-amortizar"
              size="sm"
              type="text"
              inputMode="decimal"
              disabled={isWriteLocked}
              title={isWriteLocked ? lockTitle : 'Pérdidas fiscales pendientes de amortizar actualizadas (Art. 57 LISR)'}
              value={draftParams.perdidasAmortizar}
              onChange={(e) => updateDraftField('perdidasAmortizar', e.target.value)}
              onBlur={() => normalizeDraftField('perdidasAmortizar')}
              className="font-mono tabular-nums text-right"
            />
          </FormField>

          <FormField label="Pagos Prov. Anteriores ($)" htmlFor="dia17-pagos-previos">
            <Input
              id="dia17-pagos-previos"
              size="sm"
              type="text"
              inputMode="decimal"
              disabled={isWriteLocked}
              title={isWriteLocked ? lockTitle : 'Pagos provisionales de ISR enterados previamente en el ejercicio (Art. 14 LISR)'}
              value={draftParams.pagosPrevios}
              onChange={(e) => updateDraftField('pagosPrevios', e.target.value)}
              onBlur={() => normalizeDraftField('pagosPrevios')}
              className="font-mono tabular-nums text-right"
            />
          </FormField>

          <FormField label="PTU Pagada Ejercicio ($)" htmlFor="dia17-ptu-pagada">
            <Input
              id="dia17-ptu-pagada"
              size="sm"
              type="text"
              inputMode="decimal"
              disabled={isWriteLocked}
              title={isWriteLocked ? lockTitle : 'PTU pagada en el ejercicio disminuible en pagos provisionales (Art. 14 / Art. 106 LISR)'}
              value={draftParams.ptuPagadaEjercicio}
              onChange={(e) => updateDraftField('ptuPagadaEjercicio', e.target.value)}
              onBlur={() => normalizeDraftField('ptuPagadaEjercicio')}
              className="font-mono tabular-nums text-right"
            />
          </FormField>
        </>
      )}
    </>
  );
}
