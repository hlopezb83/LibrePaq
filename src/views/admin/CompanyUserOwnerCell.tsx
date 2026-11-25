import { Crown, Database, Mail, UserCheck } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { AdminCompanySummary } from '../../shared/admin-types';

interface CompanyUserOwnerCellProps {
  company: AdminCompanySummary & {
    resolvedOwnerType: 'user' | 'superadmin' | 'demo';
  };
}

export function CompanyUserOwnerCell({ company }: CompanyUserOwnerCellProps) {
  if (company.resolvedOwnerType === 'demo') {
    return (
      <div className="inline-flex items-center gap-2">
        <div className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 flex items-center justify-center shrink-0">
          <Database className="w-3.5 h-3.5" aria-hidden="true" />
        </div>
        <div>
          <StatusBadge tone="slate">Sistema / Demo</StatusBadge>
          <p className="text-[11px] text-slate-600 mt-0.5">Sin usuario asignado</p>
        </div>
      </div>
    );
  }

  const initials = (company.userFullName || 'US')
    .split(/\s+/)
    .map((w) => w[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="flex items-center gap-2.5">
      <div
        aria-hidden="true"
        className={`w-8 h-8 rounded-lg font-bold text-[11px] flex items-center justify-center shrink-0 border ${
          company.userIsSuperAdmin
            ? 'bg-amber-100 text-amber-800 border-amber-300'
            : 'bg-blue-100 text-blue-700 border-blue-200'
        }`}
      >
        {initials || 'US'}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-bold text-slate-900 truncate">{company.userFullName}</span>
          {company.userIsSuperAdmin ? (
            <StatusBadge tone="amber" icon={<Crown className="w-2.5 h-2.5" aria-hidden="true" />}>
              SuperAdmin
            </StatusBadge>
          ) : (
            <StatusBadge tone="emerald" icon={<UserCheck className="w-2.5 h-2.5" aria-hidden="true" />}>
              Cliente
            </StatusBadge>
          )}
        </div>

        {company.userEmail ? (
          <p className="text-[11px] text-slate-600 flex items-center gap-1 mt-0.5">
            <Mail className="w-3 h-3 text-slate-600 shrink-0" aria-hidden="true" />
            <span className="truncate">{company.userEmail}</span>
            {company.userProvider && (
              <StatusBadge tone="slate" shape="tag" className="uppercase font-mono text-[11px]">
                {company.userProvider}
              </StatusBadge>
            )}
          </p>
        ) : (
          <p
            className="text-[11px] text-amber-700 font-mono mt-0.5"
            title={`Clave usuario: ${company.userId}`}
          >
            Clave usuario: {company.userId?.slice(0, 8)}…
          </p>
        )}
      </div>
    </div>
  );
}
