import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { resumenCruces } from '../../lib/aviso-cruces';
import { detalleCruces } from '../../lib/detalle-cruces';
import type { Poliza } from '../../shared/types';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { EnlaceAcuse } from '../../components/EnlaceAcuse';

export function CruceDePoliza({ pol, manual = false, onRefresh }: { pol: Poliza; manual?: boolean; onRefresh?:()=>void }) {
  const session = useOptionalCompany();
  const banks = pol.movements.filter(m => /^102[.-]/.test(m.accountCode));
  const bank = banks[0];
  if (!bank || !session?.actorId || session.isRoleResolving ||
    session.activeCompanyId !== pol.companyId || session.isReadOnlyClient || session.isReadOnlySupportMode ||
    pol.periodo < 1 || pol.periodo > 12) return null;
  return <VinculoBanco key={[session.actorId, session.effectiveCompanyRole, pol.companyId, pol.id, manual].join(':')}
    manual={manual} pol={pol} banks={banks} actor={session.actorId} role={session.effectiveCompanyRole} onRefresh={onRefresh} />;
}

function VinculoBanco({ pol, banks, actor, role, manual, onRefresh }: {
  manual: boolean; pol: Poliza; banks: Poliza['movements']; actor: string; role?: string | null; onRefresh?:()=>void;
}) {
  const { companyId: company, ejercicio: year, periodo: month } = pol;
  const scope = { company, year, month, account: banks[0]!.accountId };
  const [requested, request] = useState(!manual);
  const query = useQuery({
    enabled: requested,
    queryKey: ['bank-reconciliation', company, 'linked', actor, role, scope, pol.id, banks.map(b => b.id)],
    gcTime: 0, retry: false,
    queryFn: ({ signal }) => detalleCruces(scope,pol.id,banks,actor,signal),
  });
  const data = query.isSuccess && !query.isFetching ? query.data : undefined;
  const {impact, pairs = [], groups = []} = data ?? {};
  const label = banks.every(b => b.accountId === scope.account)
    ? banks[0]!.accountCode + ' · ' + banks[0]!.accountName : 'Varias cuentas';
  const message = !requested ? 'Sin consultar' : query.isFetching ? 'Consultando…' :
    impact?.status === 'denied' ? 'Sin acceso para verificar. Consulta a Contabilidad.' :
    impact?.status === 'stale' ? 'La póliza o la sesión cambió. Actualiza la ficha.' :
    impact?.status === 'verified' ? (
      !impact.individual && !impact.grouped ? 'Por conciliar. No se encontró un cruce para esta póliza.' :
      (impact.grouped ? 'Cruce agrupado · ' :
        pairs.length ? pairs.length + ' de ' + banks.length + ' partidas conciliadas · ' : '') + resumenCruces(impact)
    ) : 'No se pudo verificar el cruce. Revisa el acceso a Bancos.';
  return <div className="space-y-1 border-b border-slate-200 bg-white px-4 py-2 text-xs text-slate-800">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="min-w-0 wrap-anywhere">Cruce bancario · {label}</strong>
      <span role="status">{message}</span>
      <button type="button" disabled={query.isFetching}
        onClick={() => {
          // Los vínculos directos forman parte de la versión ratificada.
          onRefresh?.();
          if (requested) void query.refetch();
          else request(true);
        }}
        className="min-h-10 sm:min-h-8 cursor-pointer rounded-lg border border-blue-200 px-3 font-semibold text-blue-800 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700">
        {query.isFetching ? 'Consultando…' : requested ? 'Volver a consultar' : 'Consultar cruce'}
      </button>
    </div>
    {pairs.map(({ movement, line }) => <div key={line.id} className="flex flex-wrap items-center gap-x-3">
      <span>{formatShortDate(line.fecha)} · {formatCurrency(line.cargoBanco || line.abonoBanco)}</span>
      <EnlaceAcuse scope={scope} actor={actor} line={line} movement={movement} />
    </div>)}
    {groups.map(({ line, folios }) => <div key={line.id} className="flex flex-wrap items-center gap-x-3">
      <span>Grupo · {formatShortDate(line.fecha)} · Total de la línea {formatCurrency(line.cargoBanco || line.abonoBanco)}</span>
      <span>Pólizas visibles · {folios.join(', ')}</span>
      <EnlaceAcuse scope={scope} actor={actor} line={line} />
    </div>)}
    {impact?.status === 'verified' && (groups.length < impact.grouped || pairs.length < impact.individual) &&
      <p>El detalle de algunas líneas no está disponible aquí. Consulta Bancos.</p>}
  </div>;
}
