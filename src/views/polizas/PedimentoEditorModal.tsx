import { useEffect, useState } from 'react';
import { Anchor, Calculator, CheckCircle2, DollarSign, FileText } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { AlertBanner, Button, FormField, InlineConfirm, Input, ModalShell, Select, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { Account } from '../../shared/types';
import { sanitizeDecimalInput, usePedimentoForm } from './usePedimentoForm';

export interface PedimentoEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  accounts: Account[];
  onSavePoliza: (poliza: {
    tipo: 'EGRESO' | 'DIARIO';
    fecha: string;
    concepto: string;
    movements: Array<{ accountCode: string; concepto: string; cargo: number; abono: number }>;
  }) => void;
  isSaving: boolean;
}

export function PedimentoEditorModal({
  isOpen,
  onClose,
  currentYear,
  currentPeriod,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  accounts,
  onSavePoliza,
  isSaving
}: PedimentoEditorModalProps) {
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const f = usePedimentoForm({
    isOpen,
    onClose,
    currentYear,
    currentPeriod,
    isPeriodLocked,
    isReadOnlyClient,
    isSaving,
    accounts,
    onSavePoliza
  });

  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (isOpen) setConfirmDiscard(false);
  }, [isOpen]);

  const isDirty = Boolean(
    f.aduana ||
      f.patente ||
      f.consecutivo ||
      f.valorAduanaRaw ||
      f.dtaRaw ||
      f.prvRaw ||
      f.ivaPagadoRaw ||
      f.ano !== String(currentYear).slice(-2)
  );

  const handleSafeClose = () => {
    if (isSaving) return;
    if (confirmDiscard) {
      requestAnimationFrame(() =>
        f.dialogRef.current?.querySelector<HTMLButtonElement>('[role="alertdialog"] button')?.focus()
      );
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const isInvalidTotal = !Number.isFinite(f.totalDesembolso) || f.totalDesembolso <= 0;
  const isSubmitDisabled = isSaving || isWriteBlocked || !f.isPedimentoIdComplete || isInvalidTotal;
  const disabledTitle = isReadOnlyClient
    ? 'Modo solo lectura: no se pueden generar pólizas'
    : isPeriodLocked
    ? 'Periodo fiscal bloqueado ante el SAT'
    : !f.isPedimentoIdComplete
    ? 'Completa los 15 dígitos oficiales del pedimento (2+2+4+7)'
    : isInvalidTotal
    ? 'Captura los importes de DTA, PRV o IVA Aduanal mayores a $0.00'
    : 'Generar póliza contable de pedimento';

  return (
    <ModalShell
      dialogRef={f.dialogRef}
      isOpen={isOpen}
      onClose={handleSafeClose}
      busy={isSaving}
      deferClose={true}
      usePortal={true}
      maxWidth="2xl"
      titleId="pedimento-modal-title"
      title="Registro de Pedimento de Importación Aduanal (Ley Aduanera / DIOT)"
      subtitle="Genera la póliza con acreditamiento de IVA aduanal, DTA y PRV para clientes importadores"
      icon={<Anchor className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      closeLabel="Cerrar registro de pedimento"
      footerJustify="between"
      footer={
        confirmDiscard ? (
          <div className="w-full flex justify-end">
            <InlineConfirm
              tone="danger"
              message="¿Descartar pedimento?"
              confirmLabel="Sí, descartar"
              cancelLabel="Seguir editando"
              ariaLabel="Confirmar descarte de pedimento"
              onCancel={() => setConfirmDiscard(false)}
              onConfirm={() => {
                setConfirmDiscard(false);
                onClose();
              }}
            />
          </div>
        ) : (
          <>
            <Button variant="secondary" size="md" disabled={isSaving} onClick={handleSafeClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              form="pedimento-form"
              variant="primary"
              size="md"
              loading={isSaving}
              disabled={isSubmitDisabled}
              title={disabledTitle}
              leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              className="font-mono tabular-nums"
            >
              {isSaving
                ? 'Guardando...'
                : `Generar Póliza (${formatCurrency(Number.isFinite(f.totalDesembolso) ? f.totalDesembolso : 0)})`}
            </Button>
          </>
        )
      }
    >
      <form
        id="pedimento-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (isSubmitDisabled) return;
          f.handleConfirm();
        }}
        className="space-y-4 text-xs"
      >
        {f.isDateDifferentPeriod && (
          <AlertBanner tone="warning" title="Aviso de Periodo Fiscal:">
            La fecha seleccionada (<strong>{f.fecha}</strong>) difiere del periodo activo (<strong>P{String(currentPeriod).padStart(2, '0')}/{currentYear}</strong>).
          </AlertBanner>
        )}

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-blue-600" aria-hidden="true" />
              <span>1. Identificación y Formato Oficial del Pedimento (15 dígitos: 2+2+4+7)</span>
            </div>
            <StatusBadge tone="blue" shape="tag" className="text-[11px] px-2">
              {(f.ano || '--').padStart(2, '0')} {(f.aduana || '--').padStart(2, '0')}{' '}
              {(f.patente || '----').padStart(4, '0')} {(f.consecutivo || '-------').padStart(7, '0')}
            </StatusBadge>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono">
            <FormField htmlFor="ped-ano" label="Año (2)" required>
              <Input
                id="ped-ano" size="sm" type="text" autoFocus required minLength={2} maxLength={2}
                inputMode="numeric" pattern="[0-9]{2}" value={f.ano}
                onChange={(e) => f.setAno(e.target.value.replace(/\D/g, '').slice(0, 2))}
                placeholder="26" className="tabular-nums"
              />
            </FormField>
            <FormField htmlFor="ped-aduana" label="Aduana (2)" required>
              <Input
                id="ped-aduana" size="sm" type="text" required minLength={2} maxLength={2}
                inputMode="numeric" pattern="[0-9]{2}" value={f.aduana}
                onChange={(e) => f.setAduana(e.target.value.replace(/\D/g, '').slice(0, 2))}
                placeholder="Ej. 24" className="tabular-nums"
              />
            </FormField>
            <FormField htmlFor="ped-patente" label="Patente (4)" required>
              <Input
                id="ped-patente" size="sm" type="text" required minLength={4} maxLength={4}
                inputMode="numeric" pattern="[0-9]{4}" value={f.patente}
                onChange={(e) => f.setPatente(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Ej. 3820" className="tabular-nums"
              />
            </FormField>
            <FormField htmlFor="ped-consecutivo" label="Consecutivo (7)" required className="sm:col-span-2">
              <Input
                id="ped-consecutivo" size="sm" type="text" required minLength={7} maxLength={7}
                inputMode="numeric" pattern="[0-9]{7}" value={f.consecutivo}
                onChange={(e) => f.setConsecutivo(e.target.value.replace(/\D/g, '').slice(0, 7))}
                placeholder="Ej. 4001234" className="tabular-nums"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <FormField htmlFor="ped-clave" label="Clave de Pedimento">
              <Select
                id="ped-clave" size="sm" value={f.clave}
                onChange={(e) => f.setClave(e.target.value as 'A1' | 'IN' | 'AF')}
                className="font-semibold"
              >
                <option value="A1">A1 - Importación Definitiva</option>
                <option value="IN">IN - Temporal para Elaboración / IMMEX</option>
                <option value="AF">AF - Importación Activo Fijo</option>
              </Select>
            </FormField>
            <FormField htmlFor="ped-fecha" label="Fecha de Pago">
              <Input
                id="ped-fecha" size="sm" type="date" value={f.fecha}
                onChange={(e) => f.setFecha(e.target.value)}
                className="font-mono tabular-nums"
              />
            </FormField>
            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1">Tipo Cambio DOF</span>
              <div className="flex items-center gap-1 font-mono tabular-nums text-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-100/60">
                <DollarSign className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                <span>${f.tcSugerido.toFixed(4)} MXN</span>
              </div>
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-slate-800">2. Liquidación al Comercio Exterior</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={f.handleAutoCalcIva}
              leftIcon={<Calculator className="w-3.5 h-3.5" aria-hidden="true" />}
              className="text-blue-700! hover:bg-blue-50!"
            >
              Calcular IVA 16% automáticamente
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
            <FormField htmlFor="ped-valor-aduana" label="Valor Aduana ($)">
              <Input
                id="ped-valor-aduana" size="sm" type="text" inputMode="decimal" placeholder="0.00"
                value={f.valorAduanaRaw}
                onChange={(e) => f.setValorAduanaRaw(sanitizeDecimalInput(e.target.value))}
                className="text-right tabular-nums"
              />
            </FormField>
            <FormField htmlFor="ped-dta" label="DTA ($)">
              <Input
                id="ped-dta" size="sm" type="text" inputMode="decimal" placeholder="0.00"
                value={f.dtaRaw}
                onChange={(e) => f.setDtaRaw(sanitizeDecimalInput(e.target.value))}
                className="text-right tabular-nums"
              />
            </FormField>
            <FormField htmlFor="ped-prv" label="Prevalidación PRV ($)">
              <Input
                id="ped-prv" size="sm" type="text" inputMode="decimal" placeholder="0.00"
                value={f.prvRaw}
                onChange={(e) => f.setPrvRaw(sanitizeDecimalInput(e.target.value))}
                className="text-right tabular-nums"
              />
            </FormField>
            <FormField htmlFor="ped-iva-pagado" label={<span className="text-emerald-800">IVA Aduanal ($)</span>} required>
              <Input
                id="ped-iva-pagado" size="sm" type="text" inputMode="decimal" placeholder="0.00" required
                value={f.ivaPagadoRaw}
                onChange={(e) => f.setIvaPagadoRaw(sanitizeDecimalInput(e.target.value))}
                className="border-emerald-400! bg-emerald-50/50! font-bold text-emerald-950! text-right tabular-nums"
              />
            </FormField>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2.5">
          <span className="font-bold text-blue-900 block">3. Asignación de Cuentas y Póliza Cuadrada</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <FormField htmlFor="ped-cuenta-iva" label="Cuenta IVA Aduanal">
              <AccountPickerCombobox
                id="ped-cuenta-iva"
                accounts={accounts}
                value={f.cuentaIvaId}
                onChange={f.setCuentaIvaId}
                ariaLabel="Cuenta IVA Aduanal"
                placeholder="Buscar 118..."
              />
            </FormField>
            <FormField htmlFor="ped-cuenta-gasto" label="Cuenta DTA y Gastos">
              <AccountPickerCombobox
                id="ped-cuenta-gasto"
                accounts={accounts}
                value={f.cuentaGastoId}
                onChange={f.setCuentaGastoId}
                ariaLabel="Cuenta DTA y Gastos"
                placeholder="Buscar 601..."
              />
            </FormField>
            <FormField htmlFor="ped-cuenta-banco" label="Cuenta Banco / Agente">
              <AccountPickerCombobox
                id="ped-cuenta-banco"
                accounts={accounts}
                value={f.cuentaBancoId}
                onChange={f.setCuentaBancoId}
                ariaLabel="Cuenta Banco o Agente Aduanal"
                placeholder="Buscar 102 / 201..."
              />
            </FormField>
          </div>

          <div className="space-y-1 font-mono tabular-nums text-[11px] pt-1 border-t border-blue-200">
            <div className="flex justify-between py-0.5 border-b border-blue-200/60">
              <span>[Cargo] IVA Acreditable Aduana ({f.cuentaIvaCode})</span>
              <span className="font-bold text-emerald-800">{formatCurrency(f.ivaPagado)}</span>
            </div>
            <div className="flex justify-between py-0.5 border-b border-blue-200/60">
              <span>[Cargo] Gastos Aduanales / DTA y PRV ({f.cuentaGastoCode})</span>
              <span className="font-bold text-slate-800">{formatCurrency(f.dta + f.prv)}</span>
            </div>
            <div className="flex justify-between py-0.5 text-blue-950 font-bold">
              <span>[Abono] Bancos / Agente ({f.cuentaBancoCode})</span>
              <span className="text-red-700">-{formatCurrency(f.totalDesembolso)}</span>
            </div>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}
