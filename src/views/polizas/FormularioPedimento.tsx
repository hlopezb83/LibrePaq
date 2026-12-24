import { Anchor, Calculator, CheckCircle2 } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { AlertBanner, Button, FormField, InlineConfirm, Input, ModalShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { sanitizeDecimalInput } from './usePedimentoForm';
import type { useEditorPedimento } from './PedimentoEditorModal';
import { DatosPedimento } from './DatosPedimento';

export function FormularioPedimento(estado: ReturnType<typeof useEditorPedimento>) {
  const {
    isOpen, onClose, currentYear, currentPeriod, isSaving, f, confirmDiscard,
    setConfirmDiscard, handleSafeClose, isSubmitDisabled, disabledTitle
  } = estado;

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

        <DatosPedimento estado={estado} />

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
                accounts={f.taxAccounts}
                value={f.cuentaIvaId}
                onChange={f.setCuentaIvaId}
                ariaLabel="Cuenta IVA Aduanal"
                placeholder="Buscar 118..."
              />
            </FormField>
            <FormField htmlFor="ped-cuenta-gasto" label="Cuenta DTA y Gastos">
              <AccountPickerCombobox
                id="ped-cuenta-gasto"
                accounts={f.taxAccounts}
                value={f.cuentaGastoId}
                onChange={f.setCuentaGastoId}
                ariaLabel="Cuenta DTA y Gastos"
                placeholder="Buscar 601..."
              />
            </FormField>
            <FormField htmlFor="ped-cuenta-banco" label="Cuenta Banco / Agente">
              <AccountPickerCombobox
                id="ped-cuenta-banco"
                accounts={f.bankAccounts}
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
              <span>[Abono] Bancos / Agente ({f.cuentaBancoCode || 'selecciona la cuenta'})</span>
              <span className="text-red-700">-{formatCurrency(f.totalDesembolso)}</span>
            </div>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}
