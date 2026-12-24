import { Link } from '@tanstack/react-router';
import { useMcpAccess } from './useMcpAccess';

export function McpProposalsLink({ label }: { label: string }) {
  const { waiting, identity } = useMcpAccess();
  if (waiting || !identity) return null;
  return <Link to="/propuestas-mcp" search={{}} className="inline-flex min-h-9 items-center text-sm font-medium text-blue-800 underline">
    {label}
  </Link>;
}
