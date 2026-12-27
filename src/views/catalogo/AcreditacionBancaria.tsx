import { useEffect, useRef, useState } from 'react';
import { AlertBanner, Button, Input, Select } from '../../components/ui';
import type { BankChange, Registry, RegistryAccount } from '../../lib/bank-registry';

type Props = {
  action: BankChange['action']; account?: RegistryAccount; data: Registry;
  pending: boolean; onClose: () => void; onSave: (change: BankChange) => void;
};

export function AcreditacionBancaria({ action, account: a, data, pending, onClose, onSave }: Props) {
  const [sourceId, setSourceId] = useState(a?.bankId ?? '');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const [start, setStart] = useState(a?.validFrom ?? '');
  const [end, setEnd] = useState(a?.validTo ?? '');
  const invalidDate = !!end && end < start;
  const heading = useRef<HTMLLegendElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const candidates = data.sources.filter(b => b.currency === a?.currency && /^102[.-]/.test(a.code) &&
    (!a.bank || (a.bank === b.bank && a.last4 === b.last4)) &&
    !data.accounts.some(other => other.accountId !== a.accountId && other.bankId === b.bankId));
  const sources = candidates.filter(b => !data.sources.some(other => b.bankId !== other.bankId &&
    b.currency === other.currency && b.bank === other.bank && b.last4 === other.last4));
  const source = sources.find(x => x.bankId === sourceId);
  const missing = action === 'accredit' && !!sourceId && !source;
  const allowed = !pending && !missing && !invalidDate && checked && reason.trim().length >= 8 && reason.replace(/\D/g, '').length < 10;
  return <form className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700" onChange={() => setChecked(false)}
    onSubmit={event => {
      event.preventDefault();
      if (!allowed) return;
      const fields = new FormData(event.currentTarget);
      const common = { reason: reason.trim(), version: data.version };
      if (action === 'activate') onSave({ ...common, action });
      if (action === 'suspend' && a) onSave({ ...common, action, accountId: a.accountId });
      if (action === 'accredit' && a) onSave({ ...common, action, accountId: a.accountId,
        bankId: sourceId || null, bank: String(fields.get('bank')).trim(), last4: String(fields.get('last4')),
        validFrom: String(fields.get('validFrom')), validTo: String(fields.get('validTo') || '') || null });
      setChecked(false);
    }}>
    <fieldset disabled={pending} className="space-y-3">
      <legend ref={heading} tabIndex={-1} className="font-semibold">{a ? a.code + ' · ' + a.name + ' · ' + a.currency : 'Activar para esta empresa'}</legend>
      {action === 'activate' && <p>Se bloquearán los movimientos nuevos en cuentas sin acreditar, incluso si aún no acreditaste ninguna. La activación no se puede deshacer desde esta pantalla.</p>}
      {action === 'suspend' && <p>Se bloquearán nuevas operaciones en este banco mientras esté suspendido y el control esté activo.</p>}
      {action === 'accredit' && <>
        <p>Comprueba titular, banco, moneda y cuenta completa en el original. Registra solo los cuatro últimos dígitos. Para asociar LibreCarga valida también el origen y después revisa Equivalencias.</p>
        <label>Origen de LibreCarga
          <Select value={sourceId} disabled={!!a?.bankId} onChange={e => setSourceId(e.target.value)}>
            <option value="">Sin vincular a LibreCarga</option>
            {sources.map(b => <option key={b.bankId} value={b.bankId}>{b.bank} •{b.last4} · {b.currency}</option>)}
          </Select>
        </label>
        {sources.length < candidates.length && (
          <AlertBanner tone="warning" liveMode="alert">
            Hay orígenes con el mismo banco, terminación y moneda. Se ocultaron hasta que Tesorería aclare la identidad en LibreCarga.
          </AlertBanner>
        )}
        {missing && (
          <AlertBanner tone="danger" liveMode="alert">
            Origen no disponible. Revisa el vínculo y actualiza el catálogo.
          </AlertBanner>
        )}
        <div className="grid sm:grid-cols-2 gap-3" key={sourceId}>
          <label className="block space-y-1 font-semibold text-slate-700">Banco<Input required name="bank" minLength={2} maxLength={60} readOnly={!!source || !!a?.bank}
            defaultValue={source?.bank ?? a?.bank ?? ''} /></label>
          <label className="block space-y-1 font-semibold text-slate-700">Terminación<Input required name="last4" inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
            readOnly={!!source || !!a?.last4} defaultValue={source?.last4 ?? a?.last4 ?? ''} /></label>
          <label className="block space-y-1 font-semibold text-slate-700">Vigente desde<Input required type="date" name="validFrom" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label className="block space-y-1 font-semibold text-slate-700">Hasta inclusive (opcional)<Input type="date" name="validTo" min={start} value={end} onChange={e => setEnd(e.target.value)} aria-invalid={invalidDate} /></label>
        </div>
        {invalidDate && (
          <AlertBanner tone="danger" liveMode="alert">
            La vigencia final debe ser igual o posterior al inicio.
          </AlertBanner>
        )}
      </>}
      <label className="block space-y-1 font-semibold text-slate-700">Motivo (8 a 300 caracteres, sin números de cuenta)
        <Input required value={reason} onChange={e => setReason(e.target.value)} minLength={8} maxLength={300} />
      </label>
      {reason.replace(/\D/g, '').length >= 10 && (
        <AlertBanner tone="danger" liveMode="alert">
          Omite números largos por privacidad.
        </AlertBanner>
      )}
      <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700">
        <input
          type="checkbox"
          checked={checked}
          onChange={e => { e.stopPropagation(); setChecked(e.target.checked); }}
          className="w-4 h-4 rounded border-slate-300 accent-blue-700 shrink-0 cursor-pointer"
        />
        Revisé la evidencia y confirmo esta acción para la empresa seleccionada.
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!allowed}>{pending ? 'Guardando…' : 'Confirmar cambio'}</Button>
        <Button type="button" onClick={onClose}>Cancelar</Button>
      </div>
    </fieldset>
  </form>;
}
