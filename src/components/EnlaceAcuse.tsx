import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { bankTargetSearch } from '../lib/consulta-bancaria';
import { receivedStatements } from '../lib/librecarga/recepcion-bancaria';
import type { BankPeriod } from '../lib/bank-review';
import type { BankStatementLine } from '../shared/types';

export function EnlaceAcuse({ scope, actor, line, movement }: {
  scope: BankPeriod; actor: string; line: BankStatementLine; movement?: string;
}) {
  const { company, account } = scope;
  const source = { company, actor, year: line.ejercicio, month: line.periodo };
  const valid = company === line.companyId && account === line.accountId && source.month >= 1 && source.month <= 12;
  const query = useQuery({
    queryKey: ['erp27-lookup-receipt', source, account],
    queryFn: ({ signal }) => receivedStatements(source, signal),
    enabled: valid, gcTime: 0, retry: false,
  });
  if (!valid || query.isFetching || !query.isSuccess) return null;
  const date = line.fecha.slice(0, 10);
  const docs = query.data.flatMap(([doc]) => doc && doc.accountId === account && doc.integrated &&
    doc.status === 'verified' && doc.from <= date && doc.to >= date ? [doc] : []);
  const doc = docs[0];
  if (docs.length !== 1 || !doc) return null;
  const pair = movement ? { line: line.id, movement } : undefined;
  return <Link to="/fiscal-bancos" search={bankTargetSearch(source, doc, doc.bankId, pair)}
    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-800 underline underline-offset-2 hover:text-blue-900">
    {movement ? 'Ver cruce' : 'Ver estado y PDF del mes'}
  </Link>;
}
