import { InlineConfirm } from '../../components/ui';
import type { PolizaTemplate } from '../../shared/types';

export type PendingEditorTemplate =
  | { kind: 'quick'; tpl: 'GASTO_16' | 'VENTA_PPD' | 'PAGO_IMPUESTOS' }
  | { kind: 'saved'; tpl: PolizaTemplate };

interface PolizaEditorConfirmBannersProps {
  pendingQuickTemplate: PendingEditorTemplate | null;
  pendingCfdiUuid: string | null;
  onCancelTemplate: () => void;
  onConfirmTemplate: (pending: PendingEditorTemplate) => void;
  onCancelCfdi: () => void;
  onConfirmCfdi: (uuid: string) => void;
}

export function PolizaEditorConfirmBanners({
  pendingQuickTemplate,
  pendingCfdiUuid,
  onCancelTemplate,
  onConfirmTemplate,
  onCancelCfdi,
  onConfirmCfdi
}: PolizaEditorConfirmBannersProps) {
  return (
    <>
      {pendingQuickTemplate && (
        <div className="flex justify-end">
          <InlineConfirm
            tone="warning"
            message={
              pendingQuickTemplate.kind === 'saved'
                ? `¿Reemplazar las partidas actuales con la pre-póliza "${pendingQuickTemplate.tpl.name}"?`
                : '¿Reemplazar las partidas actuales con la plantilla rápida?'
            }
            confirmLabel="Sí, reemplazar"
            cancelLabel="Cancelar"
            ariaLabel="Confirmar reemplazo de partidas con plantilla rápida"
            onCancel={onCancelTemplate}
            onConfirm={() => onConfirmTemplate(pendingQuickTemplate)}
          />
        </div>
      )}
      {pendingCfdiUuid && (
        <div className="flex justify-end">
          <InlineConfirm
            tone="warning"
            message="¿Sobrescribir el borrador manual con los datos sugeridos por el CFDI?"
            confirmLabel="Sí, sobrescribir"
            cancelLabel="Cancelar"
            ariaLabel="Confirmar sobrescritura del borrador con CFDI"
            onCancel={onCancelCfdi}
            onConfirm={() => onConfirmCfdi(pendingCfdiUuid)}
          />
        </div>
      )}
    </>
  );
}
