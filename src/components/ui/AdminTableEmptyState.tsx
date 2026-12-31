import { Button } from './Button';
import { Search } from 'lucide-react';
import { EmptyState } from './EmptyState';
import { ClearFiltersButton } from './FormControls';

export interface AdminTableEmptyStateProps {
  colSpan: number;
  message: string;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
}

export function AdminTableEmptyState({
  colSpan,
  message,
  hasActiveFilters = false,
  onResetFilters
}: AdminTableEmptyStateProps) {
  return (
    <tr>
      <td colSpan={colSpan} className="border-b border-slate-200">
        <EmptyState
          tone={hasActiveFilters ? 'slate' : 'blue'}
          icon={<Search className="w-5 h-5" aria-hidden="true" />}
          title={message}
          actions={
            hasActiveFilters && onResetFilters ? (
              <ClearFiltersButton label="Restablecer filtros" onClick={onResetFilters} />
            ) : undefined
          }
        />
      </td>
    </tr>
  );
}

export function AdminMobileEmptyState({
  message, hasActiveFilters, onResetFilters
}: Omit<AdminTableEmptyStateProps, 'colSpan'>) {
  return (
    <EmptyState
      variant="dashed"
      tone="slate"
      title={message}
      actions={hasActiveFilters ? (
        <Button size="sm" variant="secondary" onClick={onResetFilters}>Limpiar filtros</Button>
      ) : undefined}
    />
  );
}
