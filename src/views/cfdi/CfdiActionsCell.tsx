import React from 'react';
import {
  Code2,
  FileText,
  Loader2,
  Lock,
  MoreVertical,
  ShieldCheck,
  Sparkles,
  Trash2
} from 'lucide-react';
import { Button, DropdownMenu, InlineConfirm, type DropdownMenuItem } from '../../components/ui';
import type { CfdiDocument } from '../../shared/types';
import { hasLibreCargaPdf } from '../../lib/librecarga/acceso';
import {
  formatSerieFolio,
  getCfdiContabilizarDisabledReason,
  isCfdiNonContabilizable
} from '../../lib/services/cfdi-display.helpers';
import { c166, c24, c26 } from '../../components/ui/cls';

interface CfdiActionsCellProps {
  row: CfdiDocument;
  confirmDeleteCfdiId: string | null;
  setConfirmDeleteCfdiId: (id: string | null) => void;
  onConfirmDelete: (id: string) => void;
  isDeletePending: boolean;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  onOpenContabilizarModal: (cfdi: CfdiDocument) => void;
  onVerifySat: (id: string) => void;
  isVerifySatPending: boolean;
  isVerifyingThisRow?: boolean;
  onPreviewInvoice: (cfdi: CfdiDocument) => void;
  onOpenXmlViewer: (cfdi: CfdiDocument) => void;
}

function CfdiActionsCellBase({
  row,
  confirmDeleteCfdiId,
  setConfirmDeleteCfdiId,
  onConfirmDelete,
  isDeletePending,
  isPeriodLocked,
  isReadOnlyClient = false,
  onOpenContabilizarModal,
  onVerifySat,
  isVerifySatPending,
  isVerifyingThisRow = false,
  onPreviewInvoice,
  onOpenXmlViewer
}: CfdiActionsCellProps) {
  const isConfirmingDelete = confirmDeleteCfdiId === row.id;
  const isNoCfdi = Boolean(row.isForeignNoCfdi) || /^(?:EXT|NOCFDI)-/i.test(row.uuid || '');
  const hasOriginalPdf = hasLibreCargaPdf(row);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const isContabilizarDisabled = isWriteBlocked || isCfdiNonContabilizable(row);
  const folioLabel = formatSerieFolio(row.serie, row.folio);
  const contabilizarDisabledReason = getCfdiContabilizarDisabledReason(row, {
    isReadOnlyClient,
    isPeriodLocked
  });

  if (isConfirmingDelete) {
    return (
      <div className="flex justify-end">
        <InlineConfirm
          tone="danger"
          busy={isDeletePending}
          confirmLabel={isDeletePending ? 'Eliminando...' : 'Confirmar'}
          cancelLabel="No"
          ariaLabel={`Confirmar eliminación de ${folioLabel}`}
          onConfirm={() => onConfirmDelete(row.id)}
          onCancel={() => setConfirmDeleteCfdiId(null)}
        />
      </div>
    );
  }

  const menuItems: DropdownMenuItem[] = [
    {
      id: 'verify-sat',
      label: isVerifyingThisRow ? 'Consultando SAT...' : 'Verificar SAT',
      icon: <ShieldCheck className={c26} aria-hidden="true" />,
      disabled: isVerifySatPending || isReadOnlyClient || isNoCfdi,
      onSelect: () => onVerifySat(row.id)
    },
    {
      id: 'view-xml',
      label: 'Ver XML',
      icon: <Code2 className={c24} aria-hidden="true" />,
      onSelect: () => onOpenXmlViewer(row)
    },
    ...(!row.polizaId
      ? [
          {
            id: 'delete',
            label: 'Eliminar del ADD',
            icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
            tone: 'danger',
            disabled: isWriteBlocked,
            onSelect: () => {
              if (isWriteBlocked) return;
              setConfirmDeleteCfdiId(row.id);
            }
          } satisfies DropdownMenuItem
        ]
      : [])
  ];

  return (
    <div className="flex items-center justify-end gap-1 whitespace-nowrap">
      {!row.polizaId && !row.repSustituto && (
        <Button
          variant="primary"
          size="sm"
          disabled={isContabilizarDisabled}
          onClick={() => onOpenContabilizarModal(row)}
          aria-label={`Contabilizar ${folioLabel}`}
          title={contabilizarDisabledReason ?? 'Contabilizar CFDI y generar póliza cuadrada'}
          leftIcon={
            isWriteBlocked ? (
              <Lock className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3 h-3" aria-hidden="true" />
            )
          }
        >
          Contabilizar
        </Button>
      )}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => onPreviewInvoice(row)}
        title={hasOriginalPdf ? isReadOnlyClient ? 'Ver documento' : 'Abrir documento y descargar el PDF original' : 'Ver Representación Impresa CFDI 4.0'}
        aria-label={hasOriginalPdf ? isReadOnlyClient ? `Ver documento ${folioLabel}` : `Ver documento y PDF original ${folioLabel}` : `Ver factura impresa ${folioLabel}`}
        leftIcon={<FileText className={c166} aria-hidden="true" />}
      >
        {hasOriginalPdf ? 'Documento' : 'Factura'}
      </Button>
      {!hasOriginalPdf && <DropdownMenu
        triggerLabel=""
        triggerIcon={
          isVerifyingThisRow ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" aria-hidden="true" />
          ) : (
            <MoreVertical className="w-4 h-4" aria-hidden="true" />
          )
        }
        triggerVariant="ghost"
        triggerSize="sm"
        showCaret={false}
        triggerAriaLabel={`Más acciones para ${folioLabel}`}
        popoverAriaLabel={`Acciones adicionales para ${folioLabel}`}
        items={menuItems}
      />}
    </div>
  );
}

export const CfdiActionsCell = React.memo(CfdiActionsCellBase);
