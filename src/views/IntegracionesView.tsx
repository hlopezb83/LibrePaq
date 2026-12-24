import { Link } from '@tanstack/react-router';
import { SectionCard } from '../components/ui';
import { useMcpAccess } from './librecarga/useMcpAccess';

export function IntegracionesView() {
  const { waiting, identity } = useMcpAccess();
  if (waiting) return <p role="status">Verificando tu autorización…</p>;
  return <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <h1 className="text-2xl font-semibold">Integraciones</h1>
    <SectionCard title="LibreCarga" bodyClassName="space-y-2">
      <p>Vincula tu empresa, configura las equivalencias y revisa documentos recibidos.</p>
      <Link to="/integraciones/librecarga" className="text-blue-800 underline">Abrir LibreCarga</Link>
    </SectionCard>
    {identity && <SectionCard title="Asistentes de IA y MCP" bodyClassName="space-y-2">
      <p>Conecta Codex, consulta sus permisos y administra las claves de esta empresa.</p>
      <Link to="/integraciones/asistentes-mcp" className="text-blue-800 underline">Administrar conexiones MCP</Link>
    </SectionCard>}
  </div>;
}
