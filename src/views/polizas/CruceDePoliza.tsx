import { useQuery } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { checkReviewMode, reviewAccess } from '../../lib/bank-review';
import { apiClient } from '../../lib/api-client';
import type { Poliza } from '../../shared/types';
import { EnlaceAcuse } from '../fiscal-bancos/EnlaceAcuse';

export function CruceDePoliza({ pol }: { pol: Poliza }) {
  const session = useOptionalCompany();
  const banks = pol.movements.filter(m => m.accountCode.startsWith('102-'));
  const bank = banks[0];
  if (!bank || banks.length !== 1 || !checkReviewMode() || !session?.actorId || session.isRoleResolving ||
    session.activeCompanyId !== pol.companyId || session.isReadOnlyClient || session.isReadOnlySupportMode ||
    pol.periodo < 1 || pol.periodo > 12) return null;
  return <VinculoBanco pol={pol} bank={bank} actor={session.actorId} role={session.effectiveCompanyRole} />;
}

function VinculoBanco({ pol, bank, actor, role }: {
  pol: Poliza; bank: Poliza['movements'][number]; actor: string; role?: string | null;
}) {
  const { companyId: company, ejercicio: year, periodo: month } = pol;
  const scope = { company, year, month, account: bank.accountId };
  const query = useQuery({
    queryKey: ['bank-reconciliation', company, 'linked', actor, role, scope, pol.id, bank.id],
    gcTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      const access = await reviewAccess(company);
      if (!access.bank || access.legacy) return null;
      signal.throwIfAborted();
      const data = await apiClient.getBankReconciliation(company, bank.accountId, year, month);
      if (data.account.companyId !== company || data.account.id !== bank.accountId ||
        data.ejercicio !== year || data.periodo !== month || data.account.currency !== 'MXN') return null;
      const book = data.bookMovements.find(m => m.polizaId === pol.id && m.movementId === bank.id);
      const lines = data.statementLines.filter(l => l.matchedMovementId === bank.id);
      return book?.isMatched && lines.length === 1 ? lines[0] ?? null : null;
    },
  });
  const line = query.isSuccess && !query.isFetching && query.data;
  if (!line) return null;
  return <div className="flex flex-wrap gap-2 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
    <strong>Banco conciliado · {bank.accountName}</strong>
    <EnlaceAcuse scope={scope} actor={actor} line={line} movement={bank.id} />
  </div>;
}
