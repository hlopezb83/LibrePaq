import { KeyRound } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { AdminCompanySummary } from '../../shared/admin-types';
import { companyFielStatus } from './adminCompaniesHelpers';

export function CompanyFielBadge({ company }: { company: AdminCompanySummary }) {
  const { tone, label } = companyFielStatus(company);
  return (
    <StatusBadge tone={tone} icon={<KeyRound className="size-2.5" aria-hidden="true" />}>
      e.firma {label.toLowerCase()}
    </StatusBadge>
  );
}
