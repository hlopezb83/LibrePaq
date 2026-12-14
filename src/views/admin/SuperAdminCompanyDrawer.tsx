import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { canMonitorIntegration } from '../../lib/librecarga/admin';
import { useSupportSession } from '../../lib/support-impersonation';
import { useQuery } from '@tanstack/react-query';
import {
  Building2, Calendar, Check, Copy, FileCode2, KeyRound, Landmark, Layers, Loader2, Lock, LockOpen, ReceiptText
} from 'lucide-react';
import { AlertBanner, Button, IconButton, InlineConfirm, KpiCard, ModalShell, StatusBadge } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import { canManageBillingAndQuotas } from '../../shared/superadmin';
import type { PlatformRole } from '../../shared/admin-types';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { SuperAdminQuotaCard } from './SuperAdminQuotaCard';
import { AdminCompanySupportBar } from './AdminCompanySupportBar';
import { AdminCompanyDeleteZone } from './AdminCompanyDeleteZone';
import { companyFielStatus } from './adminCompaniesHelpers';
import { formatAdminDate } from './adminFormatters';

interface SuperAdminCompanyDrawerProps {
  companyId: string | null;
  platformRole?: PlatformRole;
  workspaceIdHint?: string;
  onClose: () => void;
  onDeleteCompany?: (companyId: string) => Promise<void> | void;
  isDeletingCompany?: boolean;
}

export function SuperAdminCompanyDrawer({
  companyId,
  platformRole = 'NONE',
  workspaceIdHint,
  onClose,
  onDeleteCompany,
  isDeletingCompany = false
}: SuperAdminCompanyDrawerProps) {
  const navigate = useNavigate();
  const support = useSupportSession();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { copiedKey, copy, reset: resetCopy } = useCopyToClipboard<'rfc' | 'fiel'>();
  const [quotaState, setQuotaState] = useState<{ isDirty: boolean; isSaving: boolean }>({ isDirty: false, isSaving: false });
  const [confirmDiscardQuota, setConfirmDiscardQuota] = useState(false);
  const [enteringSupport, setEnteringSupport] = useState(false);
  const busy = isDeletingCompany || quotaState.isSaving || enteringSupport;

  const handleQuotaState = useCallback((next: { isDirty: boolean; isSaving: boolean }) => {
    setQuotaState(next);
    if (!next.isDirty || next.isSaving) setConfirmDiscardQuota(false);
  }, []);

  useEffect(() => {
    resetCopy();
    setEnteringSupport(false);
    setQuotaState({ isDirty: false, isSaving: false });
    setConfirmDiscardQuota(false);
  }, [companyId, resetCopy]);

  const handleSafeClose = () => {
    if (busy) return;
    if (quotaState.isDirty) {
      setConfirmDiscardQuota(true);
      return;
    }
    setConfirmDiscardQuota(false);
    onClose();
  };

  const { data: detail, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-company-detail', companyId],
    queryFn: () => apiClient.getAdminCompanyDetail(companyId!),
    enabled: Boolean(companyId)
  });

  const canUseSupportImpersonation = platformRole === 'SUPERADMIN' || platformRole === 'SUPPORT_READONLY';
  const fiel = companyFielStatus(detail ?? {});

  const resolvedWsId =
    detail?.company.userWorkspaceId ||
    workspaceIdHint ||
    (detail?.company.userId ? `ws_${detail.company.userId.slice(0, 8)}` : '');
  const stats = detail
    ? [
        { label: 'Cuentas', value: detail.accountsCount, icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" /> },
        { label: 'Pólizas', value: detail.polizasCount, icon: <ReceiptText className="w-3.5 h-3.5" aria-hidden="true" /> },
        { label: 'CFDIs', value: detail.cfdisCount, icon: <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" /> },
        { label: 'Mov. Bancarios', value: detail.bankLinesCount, icon: <Landmark className="w-3.5 h-3.5" aria-hidden="true" /> }
      ]
    : [];

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(companyId)}
      onClose={handleSafeClose}
      deferClose={true}
      busy={busy}
      usePortal
      maxWidth="xl"
      dialogClassName="sm:mx-auto md:ml-auto md:mr-4 my-auto"
      icon={<Building2 className="w-5 h-5" aria-hidden="true" />}
      iconTone="emerald"
      titleId="company-drawer-title"
      title={detail?.company.name || 'Expediente de Empresa Fiscal'}
      subtitle={
        <span className="inline-flex items-center gap-2 flex-wrap">
          {detail && (
            <span className="inline-flex items-center gap-1">
              <StatusBadge tone="blue" shape="tag" className="font-mono font-bold">
                {detail.company.rfc}
              </StatusBadge>
              <IconButton
                size="sm"
                variant="ghost"
                onClick={() => void copy(detail.company.rfc, 'rfc')}
                ariaLabel="Copiar RFC"
                title={copiedKey === 'rfc' ? 'RFC copiado' : 'Copiar RFC'}
                icon={copiedKey === 'rfc' ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
              />
            </span>
          )}
          <span className="font-mono text-[11px] text-slate-600 break-all">ID: {companyId || '—'}</span>
        </span>
      }
      closeLabel="Cerrar expediente de empresa"
      bodyClassName="space-y-4"
    >
      {isLoading ? (
        <div role="status" className="py-12 flex flex-col items-center justify-center gap-2 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-hidden="true" />
          <p className="text-xs font-semibold">Cargando expediente fiscal de la empresa...</p>
        </div>
      ) : isError || !detail ? (
        <AlertBanner
          tone="danger"
          action={
            <Button variant="danger" size="sm" onClick={() => void refetch()}>
              Reintentar
            </Button>
          }
        >
          No se pudo cargar el detalle fiscal de esta empresa.
        </AlertBanner>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {stats.map((stat) => (
              <KpiCard
                key={stat.label}
                label={stat.label}
                value={stat.value.toLocaleString('es-MX')}
                icon={stat.icon}
                iconTone="blue"
                className="p-3 sm:p-3.5"
              />
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
              <h3 className="font-bold text-slate-800 flex items-center gap-1.5"><KeyRound className="w-4 h-4 text-blue-700" aria-hidden="true" /> Certificado de e.firma</h3>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Estado</span>
                <StatusBadge tone={fiel.tone}>
                  {fiel.label}
                </StatusBadge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 shrink-0">Serie</span>
                <div className="flex items-center gap-1 min-w-0">
                  <span className="font-mono text-[11px] text-slate-900 truncate">{detail.fielNumeroSerie || 'N/D'}</span>
                  {detail.fielNumeroSerie && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      onClick={() => void copy(detail.fielNumeroSerie!, 'fiel')}
                      ariaLabel="Copiar número de serie e.firma"
                      title={copiedKey === 'fiel' ? 'Número de serie copiado' : 'Copiar número de serie e.firma'}
                      className="shrink-0"
                      icon={copiedKey === 'fiel' ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                    />
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Vencimiento</span>
                {detail.hasFiel && detail.fielValidTo ? (
                  <span className={`font-semibold ${fiel.tone === 'red' ? 'text-red-700' : 'text-slate-900'}`}>
                    {formatAdminDate(detail.fielValidTo, 'Fecha no disponible')}
                  </span>
                ) : (
                  <span className="text-slate-600">{detail.hasFiel ? 'Fecha no disponible' : 'No aplica'}</span>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
              <h3 className="font-bold text-slate-800 flex items-center gap-1.5"><Calendar className="w-4 h-4 text-blue-600" aria-hidden="true" /> Periodo y Actividad Reciente</h3>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Candado Periodo:</span>
                <StatusBadge
                  tone={detail.isCurrentPeriodLocked ? 'amber' : 'emerald'}
                  icon={detail.isCurrentPeriodLocked ? <Lock className="w-3 h-3" aria-hidden="true" /> : <LockOpen className="w-3 h-3" aria-hidden="true" />}
                >
                  P{String(detail.company.currentPeriod).padStart(2, '0')}/{detail.company.currentYear} {detail.isCurrentPeriodLocked ? 'Cerrado' : 'Abierto'}
                </StatusBadge>
              </div>
              <div className="flex items-center justify-between"><span className="text-slate-600">Última póliza:</span><span className="font-semibold text-slate-900">{formatAdminDate(detail.lastPolizaAt)}</span></div>
              <div className="flex items-center justify-between"><span className="text-slate-600">Último CFDI:</span><span className="font-semibold text-slate-900">{formatAdminDate(detail.lastCfdiDate)}</span></div>
            </div>
          </div>

          {detail.company.ownerType !== 'demo' && resolvedWsId && (
            <SuperAdminQuotaCard
              key={resolvedWsId}
              locked={enteringSupport || isDeletingCompany}
              workspaceId={resolvedWsId}
              userId={detail.company.userId}
              canEdit={canManageBillingAndQuotas(platformRole)}
              onStateChange={handleQuotaState}
            />
          )}

          {confirmDiscardQuota && quotaState.isDirty && (
            <InlineConfirm
              busy={busy}
              tone="warning"
              message="Tienes cambios de cuota sin guardar. ¿Descartarlos y cerrar el expediente?"
              cancelLabel="Seguir editando"
              confirmLabel="Descartar y cerrar"
              onCancel={() => setConfirmDiscardQuota(false)}
              onConfirm={() => {
                setConfirmDiscardQuota(false);
                onClose();
              }}
              className="w-full justify-between"
            />
          )}

          {companyId && detail.company.ownerType !== 'demo' && canMonitorIntegration(platformRole, !!support) && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm" variant="secondary"
                disabled={busy || quotaState.isDirty}
                onClick={() => {
                  if (busy || quotaState.isDirty) return;
                  onClose();
                  void navigate({ to: '/admin', search: { tab: 'integrations', companyId } });
                }}
              >
                Ver integración con LibreCarga
              </Button>
              {quotaState.isDirty && <p className="text-xs text-slate-600">Guarda o descarta la cuota antes de cambiar de sección.</p>}
            </div>
          )}

          {companyId && canUseSupportImpersonation && (
            <AdminCompanySupportBar
              companyId={companyId}
              companyName={detail.company.name}
              companyRfc={detail.company.rfc}
              ownerEmail={detail.company.userEmail}
              quotaDirty={quotaState.isDirty}
              blocked={quotaState.isSaving || isDeletingCompany || confirmDiscardQuota}
              enteringSupport={enteringSupport}
              onEnteringSupportChange={setEnteringSupport}
              onCloseDrawer={onClose}
            />
          )}

          {companyId && onDeleteCompany && !enteringSupport && (
            <AdminCompanyDeleteZone
              companyId={companyId}
              companyName={detail.company.name}
              companyRfc={detail.company.rfc}
              isDeleting={isDeletingCompany}
              onDeleteCompany={onDeleteCompany}
              onDeleted={onClose}
            />
          )}
        </>
      )}
      <span className="visually-hidden" aria-live="polite">
        {copiedKey === 'rfc' ? 'RFC copiado al portapapeles' : copiedKey === 'fiel' ? 'Número de serie e.firma copiado al portapapeles' : ''}
      </span>
    </ModalShell>
  );
}
