import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { apiClient, invalidateAccountingQueries, type AccountingQueryScope } from '../../lib/api-client';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { InpcContenido } from './InpcContenido';

/** Cachés que dependen del INPC manual (depreciación fiscal, papel de trabajo y declaración anual). */
export const INPC_DEPENDENT_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'custom-inpc',
  'fixed-assets',
  'fiscal-workpaper',
  'annual-tax'
];

export interface InpcCatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeYear?: number;
  companyId?: string;
  isReadOnly?: boolean;
  canManageFiscalConfig?: boolean;
}

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export function useCatalogoInpc({
  isOpen,
  onClose,
  activeYear = 2026,
  companyId: companyIdProp,
  isReadOnly = false,
  canManageFiscalConfig: canManageFiscalConfigProp
}: InpcCatalogModalProps) {
  const companyCtx = useOptionalCompany();
  const activeCompanyId = companyCtx?.activeCompanyId ?? '';
  const companyId = companyIdProp || activeCompanyId;
  const canManageInpc =
    (canManageFiscalConfigProp ?? (companyCtx ? companyCtx.canManageFiscalConfig : !isReadOnly)) &&
    !isReadOnly &&
    !companyCtx?.isReadOnlyClient &&
    !companyCtx?.isReadOnlySupportMode;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'INPC' | 'DOF'>('INPC');
  const [editYear, setEditYear] = useState(activeYear);
  const [editYearDraft, setEditYearDraft] = useState(String(activeYear));
  const [editMonth, setEditMonth] = useState(11);
  const [editValue, setEditValue] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDeleteInpc, setConfirmDeleteInpc] = useState<{ year: number; month: number } | null>(null);
  const { copiedKey: copiedCell, copy: copyValue } = useCopyToClipboard<string>(1500);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const { data: customEntries = [] } = useQuery({
    queryKey: ['custom-inpc', companyId],
    queryFn: () => apiClient.listCustomInpcEntries(companyId),
    enabled: Boolean(isOpen && companyId)
  });

  const customMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of customEntries) m.set(`${e.year}-${e.month}`, e.inpcValue);
    return m;
  }, [customEntries]);

  const invalidateInpcDependents = () =>
    invalidateAccountingQueries(queryClient, INPC_DEPENDENT_SCOPES, companyId);

  const saveInpcMut = useMutation({
    mutationFn: () => apiClient.upsertCustomInpcEntry({
      companyId,
      year: editYear,
      month: editMonth,
      inpcValue: parseDecimalDraft(editValue, 4)
    }),
    onSuccess: (saved) => {
      invalidateInpcDependents();
      setEditValue('');
      setConfirmDiscard(false);
      toast.success(`INPC ${MONTHS[saved.month - 1]} ${saved.year} guardado (${saved.inpcValue.toFixed(3)}).`);
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo guardar el INPC manual.'))
  });

  const deleteInpcMut = useMutation({
    mutationFn: ({ year, month }: { year: number; month: number }) => apiClient.deleteCustomInpcEntry(companyId, year, month),
    onSuccess: () => {
      setConfirmDeleteInpc(null);
      invalidateInpcDependents();
      toast.info('INPC manual eliminado; se restaura valor oficial.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar el INPC manual.'))
  });

  const handleCopyValue = (raw: string) => {
    void copyValue(raw, raw);
  };

  return {
    isOpen, onClose, activeYear, companyId, canManageInpc, tab, setTab, setEditYear,
    editYearDraft, setEditYearDraft, editMonth, setEditMonth, editValue, setEditValue,
    confirmDiscard, setConfirmDiscard, confirmDeleteInpc, setConfirmDeleteInpc, copiedCell,
    dialogRef, customEntries, customMap, saveInpcMut, deleteInpcMut, handleCopyValue, MONTHS
  };
}

export function InpcCatalogModal(props: InpcCatalogModalProps) {
  const estado = useCatalogoInpc(props);
  return <InpcContenido {...estado} />;
}
