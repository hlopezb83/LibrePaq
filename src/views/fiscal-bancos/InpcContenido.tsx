import { BookOpen, Calendar, DollarSign, Plus, Trash2 } from 'lucide-react';
import { Button, FormField, IconButton, InlineConfirm, Input, ModalShell, Select, StatusBadge, TabBar, type TabBarItem } from '../../components/ui';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { OFFICIAL_DOF_EXCHANGE_RATES, OFFICIAL_INPC_TABLE } from '../../shared/sat-inpc-catalog';
import type { useCatalogoInpc } from './InpcCatalogModal';
import { InpcHistorico } from './InpcHistorico';

const INPC_TABS: ReadonlyArray<TabBarItem<'INPC' | 'DOF'>> = [
  { id: 'INPC', label: 'INPC Oficial INEGI (2015 - 2026+)', icon: <Calendar className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'DOF', label: 'Tipo de Cambio USD Cierre DOF Banxico', icon: <DollarSign className="w-3.5 h-3.5" aria-hidden="true" /> }
];

export function InpcContenido(estado: ReturnType<typeof useCatalogoInpc>) {
  const {
    isOpen, onClose, activeYear, companyId, canManageInpc, tab, setTab, setEditYear,
    editYearDraft, setEditYearDraft, editMonth, setEditMonth, editValue, setEditValue,
    confirmDiscard, setConfirmDiscard, confirmDeleteInpc, setConfirmDeleteInpc, copiedCell,
    dialogRef, customEntries, saveInpcMut, deleteInpcMut, MONTHS
  } = estado;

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

        <InpcHistorico estado={estado} inpcYears={inpcYears} dofYears={dofYears} />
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
