import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckCircle2, Eye, ShieldCheck } from 'lucide-react';
import { Button, StatusBadge } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import { startSupportSession, useSupportSession } from '../../lib/support-impersonation';
import { useToast } from '../../context/ToastContext';

interface AdminCompanySupportBarProps {
  companyId: string;
  companyName: string;
  companyRfc: string;
  ownerEmail?: string | null;
  onCloseDrawer: () => void;
}

export function AdminCompanySupportBar({
  companyId,
  companyName,
  companyRfc,
  ownerEmail,
  onCloseDrawer
}: AdminCompanySupportBarProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const supportSession = useSupportSession();
  const [supportLogged, setSupportLogged] = useState(false);
  const [enteringSupport, setEnteringSupport] = useState(false);

  const isActiveSupportForCompany = supportSession?.companyId === companyId;

  useEffect(() => {
    setSupportLogged(false);
  }, [companyId]);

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
    onError: (err: unknown) => toast.error('Error al registrar inspección', err instanceof Error ? err.message : 'Error inesperado.')
  });

  const isBusy = inspectMutation.isPending || enteringSupport;

  const handleOpenSupportView = async () => {
    if (isBusy || isActiveSupportForCompany) return;
    setEnteringSupport(true);
    try {
      await apiClient.recordAdminAuditLog({
        action: 'START_SUPPORT_IMPERSONATION',
        targetType: 'company',
        targetId: companyId,
        metadata: { rfc: companyRfc, name: companyName, ownerEmail: ownerEmail ?? null }
      });
    } catch {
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
    setEnteringSupport(false);
    onCloseDrawer();
    void navigate({ to: '/' });
  };

  return (
    <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <Button
          variant="secondary"
          size="sm"
          disabled={isBusy}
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
          variant="primary"
          size="sm"
          disabled={isBusy || isActiveSupportForCompany}
          loading={enteringSupport}
          title={
            isActiveSupportForCompany
              ? 'Ya tienes abierta una sesión de soporte en esta empresa'
              : isBusy
                ? 'Acción de soporte en curso...'
                : 'Abrir las vistas contables del cliente en Modo Soporte de solo lectura'
          }
          onClick={() => void handleOpenSupportView()}
          leftIcon={<Eye className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          {isActiveSupportForCompany ? 'Modo Soporte Activo' : 'Abrir en Modo Soporte'}
        </Button>
      </div>
    </div>
  );
}
