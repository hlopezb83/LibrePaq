import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckCircle2, Eye, ShieldCheck } from 'lucide-react';
import { Button, InlineConfirm, StatusBadge } from '../../components/ui';
import { cloudAdminAvailable, cloudSupportSession } from '../../lib/librecarga/admin';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { startSupportSession, useSupportSession } from '../../lib/support-impersonation';
import { useToast } from '../../context/ToastContext';

interface AdminCompanySupportBarProps {
  companyId: string;
  companyName: string;
  companyRfc: string;
  ownerEmail?: string | null;
  quotaDirty: boolean;
  blocked: boolean;
  enteringSupport: boolean;
  onEnteringSupportChange: (entering: boolean) => void;
  onCloseDrawer: () => void;
}

export function AdminCompanySupportBar({
  companyId,
  companyName,
  companyRfc,
  ownerEmail,
  quotaDirty,
  blocked,
  enteringSupport,
  onEnteringSupportChange,
  onCloseDrawer
}: AdminCompanySupportBarProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const supportSession = useSupportSession();
  const [supportLogged, setSupportLogged] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);

  const isActiveSupportForCompany = supportSession?.companyId === companyId;

  useEffect(() => {
    setSupportLogged(false);
    setConfirmDiscard(false);
  }, [companyId]);

  useEffect(() => {
    if (!quotaDirty || blocked) setConfirmDiscard(false);
  }, [quotaDirty, blocked]);

  const cancelDiscard = () => {
    setConfirmDiscard(false);
    openButton.current?.focus();
  };

  const inspectMutation = useMutation({
    mutationFn: async () => {
      await apiClient.recordAdminAuditLog({
        action: 'INSPECT_TENANT',
        targetType: 'company',
        targetId: companyId,
        metadata: { rfc: companyRfc, name: companyName }
      });
    },
    onSuccess: () => {
      setSupportLogged(true);
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] });
      toast.success('Inspección registrada en auditoría', 'El evento Modo Soporte quedó asentado en la bitácora.');
    },
    onError: (err: unknown) => toast.error('Error al registrar inspección', toFriendlyErrorMessage(err, 'No se pudo asentar la inspección en la bitácora.'))
  });

  const isBusy = blocked || inspectMutation.isPending || enteringSupport;

  const handleOpenSupportView = async (discard = false) => {
    if (isBusy || isActiveSupportForCompany) return;
    if (quotaDirty && !discard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onEnteringSupportChange(true);
    try {
      if (cloudAdminAvailable()) {
        await cloudSupportSession('start', companyId);
        queryClient.removeQueries({ queryKey: ['admin-integrations'] });
      } else await apiClient.recordAdminAuditLog({
        action: 'START_SUPPORT_IMPERSONATION',
        targetType: 'company',
        targetId: companyId,
        metadata: { rfc: companyRfc, name: companyName, ownerEmail: ownerEmail ?? null }
      });
    } catch (error) {
      if (cloudAdminAvailable()) {
        onEnteringSupportChange(false);
        toast.error('No se pudo iniciar el Modo Soporte', toFriendlyErrorMessage(error, 'Reintenta la operación.'));
        return;
      }
      toast.warning(
        'Modo Soporte abierto sin registro en bitácora',
        'No se pudo guardar el evento de auditoría previo; la vista continúa en solo lectura.'
      );
    }
    startSupportSession({
      companyId,
      companyName,
      companyRfc,
      ownerEmail: ownerEmail ?? undefined
    });
    void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] });
    onEnteringSupportChange(false);
    onCloseDrawer();
    void navigate({ to: '/' });
  };

  return (
    <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/60 flex flex-wrap items-center justify-between gap-3">
      <div className="text-xs space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-bold text-blue-950 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Modo Soporte en Vivo y Trazabilidad
          </p>
          {isActiveSupportForCompany && (
            <StatusBadge
              tone="emerald"
              icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
            >
              Sesión activa en esta empresa
            </StatusBadge>
          )}
        </div>
        <p className="text-blue-900/80">
          Abre las vistas del cliente bloqueando escrituras y registrando el acceso en auditoría.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={isBusy || confirmDiscard}
          loading={inspectMutation.isPending}
          title={isBusy ? 'Acción de soporte en curso...' : 'Asentar en bitácora la inspección administrativa sin cambiar de pantalla'}
          onClick={() => inspectMutation.mutate()}
          leftIcon={
            supportLogged ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            )
          }
        >
          {supportLogged ? 'Registrada' : 'Registrar en bitácora'}
        </Button>
        <Button
          ref={openButton}
          variant="primary"
          size="sm"
          disabled={isBusy || isActiveSupportForCompany}
          loading={enteringSupport}
          title={
            isActiveSupportForCompany
              ? 'Ya tienes abierta una sesión de soporte en esta empresa'
              : isBusy
                ? 'Espera a que termine la operación actual'
                : 'Abrir las vistas contables del cliente en Modo Soporte de solo lectura'
          }
          onClick={() => void handleOpenSupportView()}
          leftIcon={<Eye className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          {isActiveSupportForCompany ? 'Modo Soporte Activo' : 'Abrir en Modo Soporte'}
        </Button>
      </div>
      {confirmDiscard && quotaDirty && !blocked && (
        <InlineConfirm
          tone="warning"
          ariaLabel="Cambios de cuota sin guardar"
          message="Hay cambios de cuota sin guardar. ¿Quieres descartarlos y abrir Modo Soporte?"
          cancelLabel="Seguir editando"
          confirmLabel="Descartar y abrir soporte"
          onCancel={cancelDiscard}
          onConfirm={() => void handleOpenSupportView(true)}
          className="w-full justify-between"
        />
      )}
    </div>
  );
}
