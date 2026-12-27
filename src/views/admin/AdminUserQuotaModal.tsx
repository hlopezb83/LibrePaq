import { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge } from 'lucide-react';
import { InlineConfirm, ModalShell } from '../../components/ui';
import { SuperAdminQuotaCard } from './SuperAdminQuotaCard';
import { c191, c80 } from '../../components/ui/cls';

export interface AdminUserQuotaTarget {
  userId: string;
  fullName: string;
  email: string;
  workspaceId: string;
  workspaceName?: string;
}

interface AdminUserQuotaModalProps {
  target: AdminUserQuotaTarget | null;
  canEdit?: boolean;
  onClose: () => void;
}

export function AdminUserQuotaModal({ target, canEdit = true, onClose }: AdminUserQuotaModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const handleStateChange = useCallback((state: { isDirty: boolean; isSaving: boolean }) => {
    setIsDirty(state.isDirty);
    setIsSaving(state.isSaving);
    if (!state.isDirty || state.isSaving) setShowDiscardConfirm(false);
  }, []);

  const requestClose = useCallback(() => {
    if (isSaving) return;
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    setShowDiscardConfirm(false);
    onClose();
  }, [isSaving, isDirty, onClose]);

  const confirmDiscardAndClose = () => {
    setShowDiscardConfirm(false);
    setIsDirty(false);
    onClose();
  };

  useEffect(() => {
    if (target) setShowDiscardConfirm(false);
  }, [target]);

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(target)}
      onClose={requestClose}
      busy={isSaving}
      deferClose={isDirty}
      usePortal
      maxWidth="2xl"
      icon={<Gauge className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      titleId="admin-user-quota-modal-title"
      title={target ? `Plan y Cuota — ${target.workspaceName || target.fullName}` : 'Plan y Cuota del Despacho'}
      subtitle={
        target ? (
          <>
            {target.email} · <span className={c191}>{target.workspaceId}</span>
          </>
        ) : undefined
      }
      closeLabel="Cerrar modal de plan y cuota"
      bodyClassName="space-y-3"
    >
      {showDiscardConfirm && isDirty && (
        <InlineConfirm
          busy={isSaving}
          tone="warning"
          message="Tienes cambios sin guardar en la cuota. ¿Deseas descartarlos?"
          cancelLabel="Seguir editando"
          confirmLabel="Descartar y cerrar"
          onCancel={() => setShowDiscardConfirm(false)}
          onConfirm={confirmDiscardAndClose}
          className={c80}
        />
      )}

      {target && (
        <SuperAdminQuotaCard
          key={target.workspaceId}
          workspaceId={target.workspaceId}
          userId={target.userId}
          canEdit={canEdit}
          onStateChange={handleStateChange}
        />
      )}
    </ModalShell>
  );
}
