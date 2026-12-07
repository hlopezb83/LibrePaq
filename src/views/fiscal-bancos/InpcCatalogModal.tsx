import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Calendar, DollarSign, Plus, Trash2 } from 'lucide-react';
import { Button, FormField, IconButton, InlineConfirm, Input, ModalShell, Select, StatusBadge, TabBar, TableShell, type TabBarItem } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { apiClient, invalidateAccountingQueries, type AccountingQueryScope } from '../../lib/api-client';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import {
  OFFICIAL_DOF_EXCHANGE_RATES,
  OFFICIAL_INPC_TABLE
} from '../../shared/sat-inpc-catalog';

/** Cachés que dependen del INPC manual (depreciación fiscal, papel de trabajo y declaración anual). */
export const INPC_DEPENDENT_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'custom-inpc',
  'fixed-assets',
  'fiscal-workpaper',
  'annual-tax'
];

const INPC_TABS: ReadonlyArray<TabBarItem<'INPC' | 'DOF'>> = [
  { id: 'INPC', label: 'INPC Oficial INEGI (2015 - 2026+)', icon: <Calendar className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'DOF', label: 'Tipo de Cambio USD Cierre DOF Banxico', icon: <DollarSign className="w-3.5 h-3.5" aria-hidden="true" /> }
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

export function InpcCatalogModal({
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

  if (!isOpen) return null;

  const parsedInpcValue = parseDecimalDraft(editValue, 4);
  const isInpcValueInvalid = editValue.trim() !== '' && parsedInpcValue <= 0;
  const isDirty = editValue.trim() !== '';
  const handleSafeClose = () => {
    if (saveInpcMut.isPending || deleteInpcMut.isPending) return;
    if (isDirty && !confirmDiscard) { setConfirmDiscard(true); return; }
    setConfirmDiscard(false);
    setEditValue('');
    onClose();
  };
  const inpcYears = Array.from(new Set([...Object.keys(OFFICIAL_INPC_TABLE).map(Number), ...customEntries.map((c) => c.year)])).sort((a, b) => b - a);
  const dofYears = Object.keys(OFFICIAL_DOF_EXCHANGE_RATES).map(Number).sort((a, b) => b - a);

  return (
    <ModalShell
      dialogRef={dialogRef} isOpen={isOpen} onClose={handleSafeClose} deferClose={true}
      busy={saveInpcMut.isPending || deleteInpcMut.isPending}
      title="Catálogo Oficial INEGI / DOF (Art. 20 y 31 LISR)"
      subtitle="Índice Nacional de Precios al Consumidor y Tipos de Cambio DOF Banxico"
      icon={<BookOpen className="w-5 h-5" aria-hidden="true" />} iconTone="blue" titleId="modal-inpc-title" maxWidth="4xl"
      closeLabel="Cerrar catálogo INPC y DOF" bodyClassName="text-xs"
      headerTabs={<TabBar tabs={INPC_TABS} activeId={tab} onSelect={setTab} idPrefix="inpc-tab-" ariaLabel="Selector de catálogo fiscal" panelId={`inpc-panel-${tab}`} />}
      footer={<Button variant="primary" onClick={handleSafeClose}>Cerrar</Button>}
    >
      <div
        role="tabpanel"
        id={`inpc-panel-${tab}`}
        aria-labelledby={`inpc-tab-${tab}`}
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-slate-600 text-[11px]">
            {tab === 'INPC'
              ? canManageInpc
                ? 'Base: 2a quincena jul 2018 = 100. Haz clic para copiar o captura manualmente meses recientes/futuros abajo.'
                : 'Base: 2a quincena jul 2018 = 100. Haz clic para copiar. (Edición restringida a Contador, Socio o Titular).'
              : 'Solo cifras publicadas Banxico DOF (2023–Ene 2025, sin tasas sintéticas). Haz clic para copiar.'}
          </p>
          {copiedCell && (
            <span role="status">
              <StatusBadge tone="emerald" className="font-mono">
                Copiado: {copiedCell}
              </StatusBadge>
            </span>
          )}
        </div>

        {tab === 'INPC' && canManageInpc && companyId && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canManageInpc && parsedInpcValue > 0 && !saveInpcMut.isPending) saveInpcMut.mutate();
            }}
            className="flex flex-wrap items-end gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200"
          >
            <FormField label="Año" htmlFor="inpc-edit-year">
              <Input
                id="inpc-edit-year"
                size="sm"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={editYearDraft}
                onChange={(e) => {
                  const cleaned = sanitizeDecimalInput(e.target.value, 0);
                  setEditYearDraft(cleaned);
                  const parsed = Math.floor(parseDecimalDraft(cleaned, 0));
                  if (parsed >= 2015 && parsed <= 2035) setEditYear(parsed);
                }}
                onBlur={() => {
                  const parsed = Math.floor(parseDecimalDraft(editYearDraft, 0));
                  const clamped = parsed >= 2015 && parsed <= 2035 ? parsed : activeYear;
                  setEditYear(clamped);
                  setEditYearDraft(String(clamped));
                }}
                className="w-20 font-mono tabular-nums text-right"
              />
            </FormField>
            <FormField label="Mes" htmlFor="inpc-edit-month">
              <Select id="inpc-edit-month" size="sm" value={editMonth} onChange={(e) => setEditMonth(Number(e.target.value))}>
                {MONTHS.map((m, idx) => <option key={m} value={idx + 1}>{m}</option>)}
              </Select>
            </FormField>
            <FormField label="INPC Manual" htmlFor="inpc-edit-value" error={isInpcValueInvalid ? 'El INPC debe ser mayor a 0.' : undefined}>
              <Input
                id="inpc-edit-value"
                size="sm"
                type="text"
                inputMode="decimal"
                required
                placeholder="147.850"
                value={editValue}
                onChange={(e) => setEditValue(sanitizeDecimalInput(e.target.value, 4))}
                className="w-28 font-mono tabular-nums text-right"
              />
            </FormField>
            <Button type="submit" size="sm" variant="primary" loading={saveInpcMut.isPending} disabled={parsedInpcValue <= 0} leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}>
              Guardar INPC
            </Button>
            {customEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 ml-auto max-h-24 overflow-y-auto">
                {customEntries.map((ce) => (
                  confirmDeleteInpc?.year === ce.year && confirmDeleteInpc?.month === ce.month ? (
                    <InlineConfirm
                      key={`${ce.year}-${ce.month}`}
                      tone="danger"
                      message={`¿Eliminar ${MONTHS[ce.month - 1]} ${ce.year}?`}
                      cancelLabel="Cancelar"
                      confirmLabel="Eliminar"
                      busy={deleteInpcMut.isPending}
                      onCancel={() => setConfirmDeleteInpc(null)}
                      onConfirm={() => deleteInpcMut.mutate({ year: ce.year, month: ce.month })}
                    />
                  ) : (
                    <span key={`${ce.year}-${ce.month}`} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-mono tabular-nums text-[11px]">
                      {MONTHS[ce.month - 1]} {ce.year}: {ce.inpcValue.toFixed(3)}
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDeleteInpc({ year: ce.year, month: ce.month })}
                        ariaLabel={`Eliminar INPC manual ${MONTHS[ce.month - 1]} ${ce.year}`}
                        icon={<Trash2 className="w-3 h-3" aria-hidden="true" />}
                        className="text-red-700 hover:text-red-900 hover:bg-red-100"
                      />
                    </span>
                  )
                ))}
              </div>
            )}
          </form>
        )}

        <TableShell
          caption={tab === 'INPC' ? 'Tabla histórica mensual de INPC INEGI' : 'Tabla histórica de Tipo de Cambio DOF Banxico'}
          stickyHeader
          maxHeightClassName="max-h-[45vh]"
          className="border border-slate-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          tableClassName="text-center"
        >
          <thead>
            <tr className="bg-slate-50 text-[11px] font-bold text-slate-700 border-b border-slate-200">
              <th scope="col" className="sticky left-0 z-20 bg-slate-50 py-2 px-2.5 text-left">Año</th>
              {MONTHS.map((m) => (
                <th scope="col" key={m} className="py-2 px-1 font-semibold">{m}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-[11px]">
            {(tab === 'INPC' ? inpcYears : dofYears).map((yr) => (
              <tr
                key={yr}
                aria-label={`${tab === 'INPC' ? 'INPC' : 'Tipo de Cambio DOF'} del año ${yr}`}
                className={yr === activeYear ? 'bg-blue-50/70 font-bold' : 'hover:bg-slate-50'}
              >
                <th
                  scope="row"
                  className={`sticky left-0 z-10 py-2 px-2.5 text-left font-bold text-slate-900 border-r border-slate-200 ${
                    yr === activeYear ? 'bg-blue-50' : 'bg-white'
                  }`}
                >
                  {yr}
                </th>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                  const customVal = tab === 'INPC' ? customMap.get(`${yr}-${m}`) : undefined;
                  const val = tab === 'INPC'
                    ? (customVal ?? OFFICIAL_INPC_TABLE[yr]?.[m])
                    : OFFICIAL_DOF_EXCHANGE_RATES[yr]?.[m];
                  const formatted = val
                    ? (tab === 'INPC' ? val.toFixed(3) : val.toFixed(4))
                    : null;
                  return (
                    <td key={m} className="py-1.5 px-1 text-slate-700">
                      {formatted ? (
                        <button
                          type="button"
                          onClick={() => {
                            handleCopyValue(formatted);
                            if (tab === 'INPC' && canManageInpc) {
                              setEditYear(yr);
                              setEditYearDraft(String(yr));
                              setEditMonth(m);
                              setEditValue(formatted);
                            }
                          }}
                          title={
                            tab === 'INPC'
                              ? canManageInpc
                                ? `Copiar/editar INPC ${MONTHS[m - 1]} ${yr}: ${formatted}`
                                : `Copiar INPC ${MONTHS[m - 1]} ${yr}: ${formatted}`
                              : `Copiar TC DOF ${MONTHS[m - 1]} ${yr}: ${formatted}`
                          }
                          aria-label={
                            tab === 'INPC'
                              ? `Copiar INPC ${MONTHS[m - 1]} ${yr}: ${formatted}`
                              : `Copiar Tipo de Cambio ${MONTHS[m - 1]} ${yr}: ${formatted}`
                          }
                          className={`erp-touch-target touch-manipulation px-1 py-0.5 rounded hover:bg-blue-100 hover:text-blue-900 cursor-pointer transition-colors duration-150 ${customVal !== undefined ? 'bg-amber-100 text-amber-950 font-bold' : ''}`}
                        >
                          {tab === 'DOF' ? `$${formatted}` : formatted}
                        </button>
                      ) : (
                        tab === 'INPC' && canManageInpc ? (
                          <IconButton
                            size="sm"
                            variant="ghost"
                            onClick={() => { setEditYear(yr); setEditYearDraft(String(yr)); setEditMonth(m); setEditValue(''); }}
                            ariaLabel={`Capturar INPC ${MONTHS[m - 1]} ${yr}`}
                            title={`Capturar INPC ${MONTHS[m - 1]} ${yr}`}
                            icon={<Plus className="w-3 h-3" aria-hidden="true" />}
                            className="text-slate-600 hover:text-blue-700 hover:bg-blue-50"
                          />
                        ) : '-'
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </TableShell>
        {confirmDiscard && (
          <InlineConfirm
            tone="warning"
            message="Tienes un valor de INPC sin guardar. ¿Descartarlo y cerrar?"
            cancelLabel="Seguir editando"
            confirmLabel="Descartar y cerrar"
            onCancel={() => setConfirmDiscard(false)}
            onConfirm={() => { setConfirmDiscard(false); setEditValue(''); onClose(); }}
            className="w-full justify-between"
          />
        )}
      </div>
    </ModalShell>
  );
}
