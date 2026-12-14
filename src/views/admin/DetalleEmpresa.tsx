import { canMonitorIntegration } from '../../lib/librecarga/admin';
import { Building2, Check, Copy, Loader2 } from 'lucide-react';
import { AlertBanner, Button, IconButton, InlineConfirm, ModalShell, StatusBadge } from '../../components/ui';
import { canManageBillingAndQuotas } from '../../shared/superadmin';
import { SuperAdminQuotaCard } from './SuperAdminQuotaCard';
import { AdminCompanySupportBar } from './AdminCompanySupportBar';
import { AdminCompanyDeleteZone } from './AdminCompanyDeleteZone';
import type { useDetalleEmpresa } from './SuperAdminCompanyDrawer';
import { ResumenEmpresa } from './ResumenEmpresa';

export function DetalleEmpresa(estado: ReturnType<typeof useDetalleEmpresa>) {
  const {
    companyId, platformRole, onClose, onDeleteCompany, isDeletingCompany, navigate, support,
    dialogRef, copiedKey, copy, quotaState, confirmDiscardQuota, setConfirmDiscardQuota,
    enteringSupport, setEnteringSupport, busy, handleQuotaState, handleSafeClose, detail,
    isLoading, isError, refetch, canUseSupportImpersonation, resolvedWsId
  } = estado;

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
          <ResumenEmpresa {...estado} />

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
