import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { checkReviewMode, reviewAccess } from '../../lib/bank-review';
import { receivedLines, type BankDocument, type InboxScope } from '../../lib/librecarga/recepcion-bancaria';
import { linkedPolizaSearch } from '../../lib/linked-poliza';
import type { Poliza } from '../../shared/types';

type Props = { item: BankDocument; scope: InboxScope };
function evidence(pol: Poliza) {
  if (pol.reviewStatus && pol.reviewStatus !== 'APROBADA') return 'Sin aprobación';
  if (pol.approvedBy && pol.approvedAt) return 'Con responsable y fecha';
  return 'Constancia pendiente en el registro original · ' + (pol.approvedBy ? 'falta la fecha' :
    pol.approvedAt ? 'falta el responsable' : 'faltan responsable y fecha') + (pol.origin === 'ADD_AUTO' ? '. Consulta la ratificación en la póliza.' : '');
}

async function consult({ item, scope }: Props, signal: AbortSignal) {
  const { company, year, month } = scope;
  const access = await reviewAccess(company);
  if (!access.bank || access.legacy || !item.accountId) return null;
  signal.throwIfAborted();
  const [data, source] = await Promise.all([
    apiClient.getBankReconciliation(company, item.accountId, year, month),
    receivedLines(scope, item, signal),
  ]);
  if (data.account.companyId !== company || data.account.id !== item.accountId ||
    data.ejercicio !== year || data.periodo !== month || data.account.currency !== item.currency) return null;
  // El original y el auxiliar tienen identificadores distintos. No atribuir líneas ambiguas.
  const key = (date: string, amount: number, ref: string, text: string) =>
    JSON.stringify([date.slice(0, 10), amount, ref, text]);
  const keys = new Set(source.map(l => key(l.date, l.amount, l.reference, l.description)));
  const rows = data.statementLines.filter(l => l.companyId === company && l.accountId === item.accountId &&
    l.ejercicio === year && l.periodo === month);
  const seen = new Set<string>();
  const ids = new Map<string, string>();
  const book = new Map(data.bookMovements.map(m => [m.movementId, m]));
  for (const line of rows) {
    const fingerprint = key(line.fecha, line.abonoBanco - line.cargoBanco, line.referencia, line.descripcion);
    if (!keys.has(fingerprint)) continue;
    if (seen.has(fingerprint)) return null;
    seen.add(fingerprint);
    if (!line.matchedMovementId) continue;
    const match = book.get(line.matchedMovementId);
    if (!match?.isMatched || ids.has(match.movementId)) return null;
    ids.set(match.movementId, match.polizaId);
  }
  if (seen.size !== item.count || ids.size !== item.posted) return null;
  signal.throwIfAborted();
  const list = await apiClient.getPolizas(company, year, month);
  const result = new Map<string, Poliza>();
  for (const pol of list) {
    if (pol.companyId !== company || pol.ejercicio !== year || pol.periodo !== month) continue;
    for (const m of pol.movements) {
      if (m.accountId !== item.accountId || ids.get(m.id) !== pol.id) continue;
      result.set(pol.id, pol);
      ids.delete(m.id);
    }
  }
  return ids.size ? null : [...result.values()];
}

export function ConstanciasBancarias({ item, scope }: Props) {
  const ctx = useOptionalCompany();
  if (!ctx?.actorId || ctx.actorId !== scope.actor || ctx.activeCompanyId !== scope.company ||
    ctx.isReadOnlyClient || ctx.isReadOnlySupportMode || ctx.isRoleResolving || !checkReviewMode() ||
    scope.company !== item.company || !item.posted) return null;
  const role = ctx.effectiveCompanyRole;
  return <Review key={[scope.actor, role, scope.company, item.id, item.version, item.posted].join(':')}
    item={item} scope={scope} role={role} />;
}

function Review({ item, scope, role }: Props & { role?: string | null }) {
  const [open, toggle] = useState(false);
  const query = useQuery({
    queryKey: ['bank-reconciliation', scope.company, 'approval', scope, role, item.id, item.version, item.accountId, item.posted],
    queryFn: ({ signal }) => consult({ item, scope }, signal),
    enabled: open, gcTime: 0, retry: false,
  });
  return <>
    <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => toggle(!open)}>
      {open ? 'Ocultar constancias' : 'Revisar constancias'}
    </Button>
    {open && <div className="w-full space-y-1 rounded-lg bg-slate-50 p-3 text-sm" aria-live="polite">
      {query.isFetching ? 'Consultando pólizas…' : !query.isSuccess || !query.data ?
        'No se pudieron comprobar los vínculos individuales. Revisa el detalle en Bancos.' :
        query.data.map(pol => <div key={pol.id} className="flex flex-wrap gap-x-3">
          <Link className="font-semibold text-blue-800 underline" to="/polizas" search={linkedPolizaSearch(pol)}>
            {pol.tipo} #{pol.folio}
          </Link>
          <span>{evidence(pol)}</span>
        </div>)}
    </div>}
  </>;
}
