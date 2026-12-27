import { Link } from '@tanstack/react-router';
import { Plug } from 'lucide-react';
import { getButtonClasses, LoadingState, PageHeader, SectionCard } from '../components/ui';
import { useMcpAccess } from './librecarga/useMcpAccess';

export function IntegracionesView() {
  const { waiting, identity } = useMcpAccess();
  if (waiting) return <LoadingState title="Verificando tu autorización…" />;
  return <div className="space-y-4">
    <PageHeader icon={<Plug className="w-5 h-5" aria-hidden="true" />} title="Integraciones"
      subtitle="Conecta herramientas externas y asistentes de IA para operar con esta empresa." />
    <SectionCard title="LibreCarga" bodyClassName="space-y-2.5">
      <p className="text-xs text-slate-600 leading-relaxed">Vincula tu empresa, configura las equivalencias y revisa documentos recibidos.</p>
      <Link to="/integraciones/librecarga" className={getButtonClasses('secondary', 'sm')}>Abrir LibreCarga</Link>
    </SectionCard>
    {identity && <SectionCard title="Asistentes de IA y MCP" bodyClassName="space-y-2.5">
      <p className="text-xs text-slate-600 leading-relaxed">Conecta Codex, consulta sus permisos y administra las claves de esta empresa.</p>
      <Link to="/integraciones/asistentes-mcp" className={getButtonClasses('secondary', 'sm')}>Administrar conexiones MCP</Link>
    </SectionCard>}
  </div>;
}
