import { useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { Loader2, ShieldAlert } from 'lucide-react';
import { AlertBanner, EmptyState, getButtonClasses } from '../components/ui';
import { useSuperAdminManager, type SuperAdminTab } from './admin/useSuperAdminManager';
import { AdminSecciones } from './AdminSecciones';

export function SuperAdminView() {
  const m = useSuperAdminManager();

  useEffect(() => {
    if (!m.hasAdminAccess) return;
    const searchIdByTab: Partial<Record<SuperAdminTab, string>> = {
      users: 'admin-users-search',
      companies: 'admin-companies-search',
      integrations: 'admin-integrations-search',
      audit: 'admin-audit-search'
    };
    const targetId = searchIdByTab[m.activeTab];
    if (!targetId) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))
      ) {
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      const input = document.getElementById(targetId);
      if (input instanceof HTMLElement) {
        e.preventDefault();
        input.focus();
        if (input instanceof HTMLInputElement) input.select();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [m.activeTab, m.hasAdminAccess]);

  if (m.authLoading) {
    return (
      <div role="status" className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-blue-600" aria-hidden="true" />
        <p className="text-xs font-semibold text-slate-600">Verificando permisos administrativos...</p>
      </div>
    );
  }

  if (m.supportBlocked) {
    return <AlertBanner tone="warning">Sal del Modo Soporte para supervisar las integraciones.</AlertBanner>;
  }

  if (!m.hasAdminAccess) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <EmptyState
          variant="card"
          tone="red"
          icon={<ShieldAlert className="w-7 h-7" aria-hidden="true" />}
          title="Acceso Restringido — Consola de Plataforma"
          description={`Esta vista es de uso exclusivo para el equipo autorizado de LibrePaq Pro. Tu cuenta actual (${m.user?.email || 'Visitante'}) no cuenta con un rol administrativo.`}
          actions={
            <Link to="/" className={getButtonClasses('primary', 'md')}>
              Volver al Tablero Contable
            </Link>
          }
          className="max-w-lg w-full"
        />
      </div>
    );
  }
  return <AdminSecciones m={m} />;
}
