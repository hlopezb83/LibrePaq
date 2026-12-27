import { Link } from '@tanstack/react-router';
import { linkedPolizaTarget } from '../../lib/linked-poliza';
import type { BankReconciliationResponse } from '../../shared/types';

type Row = BankReconciliationResponse['bookMovements'][number];

export function FolioEnLibros({ companyId, row }: { companyId?: string; row: Row }) {
  const { polizaId, polizaFolio, polizaEjercicio, polizaPeriodo } = row;
  if (!companyId || !polizaId.trim() || !polizaFolio.trim()) return <>{polizaFolio}</>;
  // Una partida en tránsito puede pertenecer a otro periodo. No inferirlo de la fecha del banco.
  const search = { companyId, polizaId, search: polizaFolio,
    ejercicio: String(polizaEjercicio), periodo: String(polizaPeriodo) };
  if (!linkedPolizaTarget(search, companyId, polizaFolio)) return <>{polizaFolio}</>;
  return <Link to="/polizas" search={search} target="_blank" rel="noopener"
    onClick={e => e.stopPropagation()}
    className="inline-flex min-h-9 items-center rounded text-blue-800 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-600">
    {polizaFolio}<span className="sr-only"> · Ver póliza en otra pestaña</span>
  </Link>;
}
