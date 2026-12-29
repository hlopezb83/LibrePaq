import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalAuth } from '../../context/AuthContext';
import { useOptionalCompany } from '../../context/CompanyContext';
import { leerEquivalencias } from '../../lib/librecarga/equivalenciasBancarias';
import { showBridge } from '../../lib/librecarga/configuracion';
import { availableAccounts, type SourceStatus } from '../../lib/librecarga/bancos';
import type { Mapping } from '../../lib/librecarga/types';
import { isBankAccount } from '../../shared/bank-registry';
import type { Account } from '../../shared/types';

export function etiquetasBancarias(company: string, accounts: Account[], verified?: {
  status: SourceStatus; mappings: Mapping[];
}) {
  const banks = accounts.filter(a => a.companyId === company && isBankAccount(a));
  const labels = new Map(banks.map(a => [a.id, 'Vínculo sin verificar']));
  if (!verified) return labels;
  const { status, mappings } = verified;
  for (const account of banks) {
    const links = mappings.filter(m => m.company_id === company && m.account_id === account.id);
    const key = links[0]?.key;
    if (!key) {
      labels.set(account.id, 'Sin vínculo confirmado');
      continue;
    }
    const sources = status.accounts.filter(b => 'bank:' + b.bankId === key);
    const bank = sources[0];
    if (links.length !== 1 || sources.length !== 1 || !bank ||
        mappings.filter(m => m.company_id === company && m.key === key).length !== 1 ||
        !availableAccounts(company, bank, banks, mappings).includes(account)) continue;
    labels.set(account.id, 'Vinculada a LibreCarga · ' + bank.bank + ' •' + bank.last4);
  }
  return labels;
}

// Una lectura para todo el editor. La equivalencia es informativa y nunca filtra ni elige una cuenta.
export function useBancosVinculados(company: string, accounts: Account[], editor: boolean) {
  const session = useOptionalCompany();
  const auth = useOptionalAuth();
  const role = session?.effectiveCompanyRole;
  const enabled = !!(editor && auth && !auth.loading && !auth.hasAdminAccess && session?.actorId &&
    auth.user?.id === session.actorId &&
    !session.isRoleResolving && !session.isLoading && session.activeCompany?.id === company &&
    session.activeCompanyId === company &&
    showBridge(session.activeCompany, role, session.isReadOnlyClient || session.isReadOnlySupportMode));
  const query = useQuery({
    queryKey: ['lc', company, 'bancos-poliza', session?.actorId, role],
    enabled, retry: false, gcTime: 0, staleTime: 0,
    queryFn: ({ signal }) => leerEquivalencias(company, signal),
  });
  const verified = enabled && query.isSuccess && !query.isFetching ? query.data ?? undefined : undefined;
  return useMemo(() => etiquetasBancarias(company, accounts, verified), [company, accounts, verified]);
}
