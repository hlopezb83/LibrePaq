import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArchiveX } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, InlineConfirm, Input, ModalShell, Select } from '../../components/ui';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import { listCustomInpcEntries } from '../../lib/supabase/supabase-custom-inpc';
import {
  computeFixedAssetDisposalSummary,
  type BajaIvaRatePct,
  type CustomInpcLike
} from '../../shared/engine/fixed-assets.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance, FixedAssetWithCalculation } from '../../shared/types';

interface ActivosFijosBajaModalProps {
  asset: FixedAssetWithCalculation | null;
  defaultDate: string;
  accounts: readonly AccountWithBalance[];
  customInpcEntries?: readonly CustomInpcLike[];
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    assetId: string;
    fechaBaja: string;
    precioVenta: number;
    generatePoliza: boolean;
    cuentaCobroCode: string;
    ivaRatePct: BajaIvaRatePct;
  }) => void;
}

export function ActivosFijosBajaModal({
  asset,
  defaultDate,
  accounts,
  customInpcEntries: customInpcEntriesProp,
  isSubmitting,
  onClose,
  onConfirm
}: ActivosFijosBajaModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submitLock = useSubmitLock();
  const [fechaBaja, setFechaBaja] = useState(defaultDate);
  const [precioVenta, setPrecioVenta] = useState('0');
  const [ivaRatePct, setIvaRatePct] = useState<BajaIvaRatePct>(16);
  const [generatePoliza, setGeneratePoliza] = useState(true);
  const cobroAccounts = accounts.filter((a) => a.isAffectable && (a.code.startsWith('102') || a.code.startsWith('107')));
  const defaultCuentaCobro = cobroAccounts[0]?.code ?? '102-01-001';
  const [cuentaCobroCode, setCuentaCobroCode] = useState(defaultCuentaCobro);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const { data: fetchedCustomInpc = [] } = useQuery({
    queryKey: ['custom-inpc', asset?.companyId],
    queryFn: () => listCustomInpcEntries(asset!.companyId),
    enabled: Boolean(asset?.companyId) && customInpcEntriesProp === undefined
  });
  const effectiveCustomInpc = customInpcEntriesProp ?? fetchedCustomInpc;

  useEffect(() => {
    if (!isSubmitting) submitLock.release();
  }, [isSubmitting, asset?.id, submitLock]);

  useEffect(() => {
    if (!asset) return;
    setFechaBaja(defaultDate);
    setPrecioVenta('0');
    setIvaRatePct(16);
    setGeneratePoliza(true);
    setCuentaCobroCode(defaultCuentaCobro);
    setConfirmDiscard(false);
  }, [asset?.id, defaultDate]);

  if (!asset) return null;
  const isDirty =
    fechaBaja !== defaultDate ||
    precioVenta !== '0' ||
    ivaRatePct !== 16 ||
    generatePoliza !== true ||
    cuentaCobroCode !== defaultCuentaCobro;
  const handleSafeClose = () => {
    if (isSubmitting) return;
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };
  const parsedSale = Math.max(0, parseDecimalDraft(precioVenta));
  const saleCents = toCents(parsedSale);
  const ivaCents = saleCents > 0 && ivaRatePct === 16 ? Math.round(saleCents * 0.16) : 0;
  const ivaAmount = fromCents(ivaCents);
  const totalCobro = fromCents(saleCents + ivaCents);
  const isFechaBajaInvalid = Boolean(fechaBaja && asset.fechaAdquisicion && fechaBaja < asset.fechaAdquisicion);
  const disposal = computeFixedAssetDisposalSummary(asset, fechaBaja, parsedSale, undefined, effectiveCustomInpc);

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(asset)}
      onClose={handleSafeClose}
      deferClose={true}
      busy={isSubmitting}
      title="Baja / Enajenación de Activo Fijo (Art. 31 LISR)"
      subtitle={`${asset.codigo} — ${asset.nombre}`}
      icon={<ArchiveX className="w-4 h-4" aria-hidden="true" />}
      iconTone="amber"
      titleId="fa-baja-modal-title"
      maxWidth="lg"
      footer={
        <>
          <Button variant="secondary" onClick={handleSafeClose} disabled={isSubmitting}>Cancelar</Button>
          <Button
            type="submit"
            form="fa-baja-form"
            variant="danger"
            loading={isSubmitting}
            disabled={isSubmitting || isFechaBajaInvalid}
            leftIcon={<ArchiveX className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {isSubmitting ? 'Procesando Baja...' : 'Confirmar Baja'}
          </Button>
        </>
      }
    >
      <form
        id="fa-baja-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (isSubmitting || isFechaBajaInvalid || !submitLock.tryAcquire()) return;
          onConfirm({ assetId: asset.id, fechaBaja, precioVenta: parsedSale, generatePoliza, cuentaCobroCode, ivaRatePct });
          setTimeout(() => submitLock.release(), 400);
        }}
        className="space-y-4 text-xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FormField
            label="Fecha de Baja / Enajenación"
            htmlFor="baja-fecha"
            required
            error={isFechaBajaInvalid ? `La fecha de baja no puede ser anterior a la adquisición (${asset.fechaAdquisicion}).` : undefined}
          >
            <Input id="baja-fecha" size="sm" type="date" required min={asset.fechaAdquisicion} value={fechaBaja} onChange={(e) => setFechaBaja(e.target.value)} className="font-mono tabular-nums" />
          </FormField>
          <FormField label="Precio de Venta s/IVA ($ MXN)" htmlFor="baja-precio">
            <Input id="baja-precio" size="sm" type="text" inputMode="decimal" value={precioVenta} onChange={(e) => setPrecioVenta(sanitizeDecimalInput(e.target.value))} className="font-mono tabular-nums text-right" />
          </FormField>
          <FormField label="IVA Enajenación" htmlFor="baja-iva-rate">
            <Select
              id="baja-iva-rate"
              size="sm"
              value={String(ivaRatePct)}
              onChange={(e) => {
                const v = e.target.value;
                setIvaRatePct(v === 'EXENTO' ? 'EXENTO' : v === '0' ? 0 : 16);
              }}
            >
              <option value="16">16% (Tasa General)</option>
              <option value="0">0% (Tasa 0%)</option>
              <option value="EXENTO">Exento</option>
            </Select>
          </FormField>
        </div>

        <Checkbox
          id="baja-gen-poliza"
          checked={generatePoliza}
          onChange={setGeneratePoliza}
          label="Generar póliza contable automática de baja/enajenación"
        />

        {generatePoliza && parsedSale > 0 && (
          <div className="space-y-2">
            {cobroAccounts.length === 0 && (
              <AlertBanner tone="warning">
                No hay cuentas afectables de Bancos (102-*) o Deudores (107-*) en el catálogo; se usará la cuenta {cuentaCobroCode} por defecto.
              </AlertBanner>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <FormField label="Cuenta de Cobro (Bancos / Deudores)" htmlFor="baja-cuenta-cobro">
                <Select id="baja-cuenta-cobro" size="sm" value={cuentaCobroCode} onChange={(e) => setCuentaCobroCode(e.target.value)} className="font-mono">
                  {cobroAccounts.length === 0 && (
                    <option value={cuentaCobroCode}>{cuentaCobroCode} — Bancos / Deudores (por defecto)</option>
                  )}
                  {cobroAccounts.map((a) => (
                    <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                  ))}
                </Select>
              </FormField>
              <div className="bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 text-[11px] space-y-0.5">
                <div className="flex justify-between"><span>IVA Trasladado (208-01-001):</span><span className="font-mono tabular-nums font-semibold">{formatCurrency(ivaAmount)}</span></div>
                <div className="flex justify-between font-bold text-blue-950"><span>Total a Cobrar:</span><span className="font-mono tabular-nums">{formatCurrency(totalCobro)}</span></div>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
          <div className="space-y-1">
            <div className="font-bold text-slate-700 uppercase text-[11px]">Resultado Contable (NIF C-6)</div>
            <div className="flex justify-between"><span>MOI:</span><span className="font-mono tabular-nums">{formatCurrency(asset.montoOriginalInversion)}</span></div>
            <div className="flex justify-between"><span>Dep. Acumulada:</span><span className="font-mono tabular-nums">{formatCurrency(disposal.depAcumuladaContable)}</span></div>
            <div className="flex justify-between"><span>Valor Neto Libros:</span><span className="font-mono tabular-nums">{formatCurrency(disposal.valorNetoContable)}</span></div>
            <div className={`flex justify-between font-bold ${disposal.utilidadOPerdidaContable >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
              <span>{disposal.utilidadOPerdidaContable >= 0 ? 'Utilidad Contable:' : 'Pérdida Contable:'}</span>
              <span className="font-mono tabular-nums">{formatCurrency(Math.abs(disposal.utilidadOPerdidaContable))}</span>
            </div>
          </div>
          <div className="space-y-1">
            <div className="font-bold text-slate-700 uppercase text-[11px]">Resultado Fiscal (Art. 31 LISR)</div>
            <div className="flex justify-between"><span>Saldo Pendiente Fiscal:</span><span className="font-mono tabular-nums">{formatCurrency(disposal.saldoPendienteFiscal)}</span></div>
            <div className="flex justify-between"><span>Factor INPC Baja:</span><span className="font-mono tabular-nums">{disposal.factorActualizacionBaja.toFixed(4)}</span></div>
            <div className="flex justify-between"><span>Costo Fiscal Actualizado:</span><span className="font-mono tabular-nums">{formatCurrency(disposal.costoFiscalActualizado)}</span></div>
            <div className={`flex justify-between font-bold ${disposal.gananciaOPerdidaFiscal >= 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
              <span>{disposal.gananciaOPerdidaFiscal >= 0 ? 'Ganancia Acumulable:' : 'Pérdida Deducible:'}</span>
              <span className="font-mono tabular-nums">{formatCurrency(Math.abs(disposal.gananciaOPerdidaFiscal))}</span>
            </div>
          </div>
        </div>
        {confirmDiscard && (
          <InlineConfirm
            tone="warning"
            message="Tienes cambios sin guardar en la baja del activo. ¿Descartarlos y cerrar?"
            cancelLabel="Seguir editando"
            confirmLabel="Descartar y cerrar"
            onCancel={() => setConfirmDiscard(false)}
            onConfirm={() => {
              setConfirmDiscard(false);
              onClose();
            }}
            className="w-full justify-between"
          />
        )}
      </form>
    </ModalShell>
  );
}
