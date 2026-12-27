import { useQuery } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { checkReviewMode, reviewAccess } from '../../lib/bank-review';
import { apiClient } from '../../lib/api-client';
import type { Poliza } from '../../shared/types';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { EnlaceAcuse } from '../../components/EnlaceAcuse';

export function CruceDePoliza({ pol }: { pol: Poliza }) {
  const session = useOptionalCompany();
  const banks = pol.movements.filter(m => m.accountCode.startsWith('102-'));
  const bank = banks[0];
  if (!bank || banks.some(b => b.accountId !== bank.accountId) || !checkReviewMode() || !session?.actorId || session.isRoleResolving ||
    session.activeCompanyId !== pol.companyId || session.isReadOnlyClient || session.isReadOnlySupportMode ||
    pol.periodo < 1 || pol.periodo > 12) return null;
  return <VinculoBanco pol={pol} banks={banks} actor={session.actorId} role={session.effectiveCompanyRole} />;
}

function VinculoBanco({ pol, banks, actor, role }: {
  pol: Poliza; banks: Poliza['movements']; actor: string; role?: string | null;
}) {
  const { companyId: company, ejercicio: year, periodo: month } = pol;
  const scope = { company, year, month, account: banks[0]!.accountId };
  const query = useQuery({
    queryKey: ['bank-reconciliation', company, 'linked', actor, role, scope, pol.id, banks.map(b => b.id)],
    gcTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      const access = await reviewAccess(company);
      if (!access.bank || access.legacy) return null;
      signal.throwIfAborted();
      const data = await apiClient.getBankReconciliation(company, scope.account, year, month);
      if (data.account.companyId !== company || data.account.id !== scope.account ||
        data.ejercicio !== year || data.periodo !== month || data.account.currency !== 'MXN') return null;
      return banks.flatMap(bank => {
        const book = data.bookMovements.find(m => m.polizaId === pol.id && m.movementId === bank.id);
        const lines = data.statementLines.filter(l => l.matchedMovementId === bank.id);
        const line = lines[0];
        if (!book?.isMatched || lines.length !== 1 || !line || line.companyId !== company || line.accountId !== scope.account) return [];
        return [{ bank, line }];
      });
    },
  });
  const pairs = query.isSuccess && !query.isFetching && query.data;
  if (!pairs || !pairs.length) return null;
  return <div className="space-y-1 bg-emerald-50 px-4 py-2 text-sm text-emerald-950">
    <strong>{pairs.length === 1 && banks.length === 1 ? 'Banco conciliado' : pairs.length + ' de ' + banks.length + ' partidas conciliadas'} · {banks[0]!.accountName}</strong>
    {pairs.map(({ bank, line }) => <div key={bank.id} className="flex flex-wrap items-center gap-x-3">
      <span>{formatShortDate(line.fecha)} · {formatCurrency(line.cargoBanco || line.abonoBanco)}</span>
      <EnlaceAcuse scope={scope} actor={actor} line={line} movement={bank.id} />
    </div>)}
  </div>;
}
