import { useState } from 'react';
import { Button } from '../../components/ui';
import { classificationLabels, type ClassificationRule } from '../../lib/librecarga/clasificacion';
import type { ChangeRule } from '../../lib/librecarga/reclasificacion';
import type { Account, BusinessSegment } from '../../shared/types';
import { input } from './comun';

type Props = {
  company: string;
  year: number;
  rules: ClassificationRule[];
  targets: Account[];
  segments: BusinessSegment[];
  save: (rule: ChangeRule) => void;
};
const categories = Object.entries(classificationLabels).filter(([key]) => key !== 'gastos_terceros');

export function ReglasClasificacion({ company, year, rules, targets, segments, save }: Props) {
  const blank: ChangeRule = {
    companyId: company, kind: 'purchase', category: '', concept: null, rfc: null, segmentId: null,
    targetId: '', validFrom: year + '-01-01', validTo: null, active: true,
  };
  const [draft, setDraft] = useState<ChangeRule>(blank);
  const update = (fields: Partial<ChangeRule>) => setDraft({ ...draft, ...fields });
  const concept = draft.concept?.trim() || null;
  const rfc = draft.rfc?.trim().toUpperCase() || null;
  const missing = !concept && !rfc && !draft.segmentId;
  const dates = !draft.validFrom || (draft.validTo && draft.validFrom > draft.validTo);
  const badRfc = !!rfc && !/^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/.test(rfc);
  const targetAvailable = targets.some(a => a.id === draft.targetId);
  const segmentAvailable = !draft.segmentId || segments.some(s => s.id === draft.segmentId && s.isActive);
  const invalid = missing || !!dates || (!!concept && concept.length < 3) || badRfc
    || !categories.some(([key]) => key === draft.category) || !targetAvailable || !segmentAvailable;
  return (
    <details className='rounded-lg border border-slate-200 p-3'>
      <summary className='cursor-pointer font-semibold'>Reglas de clasificación ({rules.length})</summary>
      <p className='my-2 text-sm'>
        Cada versión orienta las sugerencias de esta empresa. Guardarla deja las pólizas intactas.
        Si coinciden reglas incompatibles, revisa los criterios antes de ajustar.
      </p>
      <form className='grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3' onSubmit={e => {
        e.preventDefault();
        if (!invalid && !draft.sourceEvent) save({ ...draft, concept, rfc });
      }}>
        <label className='sm:col-span-2 lg:col-span-3'>Regla
          <select className={input} value={draft.id ?? ''} onChange={e =>
            setDraft(rules.find(r => r.id === e.target.value) ?? blank)}>
            <option value=''>Nueva regla</option>
            {rules.map(r => (
              <option key={r.id} value={r.id}>
                {classificationLabels[r.category]} · {r.rfc || r.concept || r.segmentId} {r.sourceEvent && '· ' + r.concept + ' · SAT ' + r.satCode} · v{r.version} · {r.active ? 'Activa' : 'Inactiva'}
              </option>
            ))}
          </select>
        </label>
        {draft.sourceEvent && <p className='sm:col-span-2 lg:col-span-3'>Regla de compra aprobada.
          Coincidencia exacta con clave SAT {draft.satCode}. Para cambiarla, desactívala y crea otra regla.</p>}
        <fieldset className='contents' disabled={!!draft.sourceEvent}>
        <label>Documento
          <select className={input} value={draft.kind}
            onChange={e => update({ kind: e.target.value === 'purchase' ? 'purchase' : 'purchase_credit' })}>
            <option value='purchase'>Factura de proveedor</option>
            <option value='purchase_credit'>Nota de crédito de proveedor</option>
          </select>
        </label>
        <label>Vigencia desde
          <input type='date' className={input} value={draft.validFrom} required onChange={e => update({ validFrom: e.target.value })} />
        </label>
        <label>Vigencia hasta
          <input type='date' className={input} min={draft.validFrom} value={draft.validTo ?? ''}
            onChange={e => update({ validTo: e.target.value || null })} />
        </label>
        <label>{draft.sourceEvent ? 'Concepto exacto' : 'Concepto contiene'}
          <input className={input} minLength={3} maxLength={200} value={draft.concept ?? ''}
            onChange={e => update({ concept: e.target.value })} />
        </label>
        <label>RFC del proveedor
          <input className={input} maxLength={13} value={draft.rfc ?? ''} onChange={e => update({ rfc: e.target.value })} />
        </label>
        <label>Segmento
          <select className={input} value={draft.segmentId ?? ''} onChange={e => update({ segmentId: e.target.value || null })}>
            <option value=''>Cualquier segmento</option>
            {segments.filter(s => s.isActive || s.id === draft.segmentId).map(s =>
              <option key={s.id} value={s.id}>{s.code} · {s.name}{!s.isActive && ' (inactivo)'}</option>)}
          </select>
        </label>
        <label>Clasificar como
          <select className={input} value={draft.category} required onChange={e => update({ category: e.target.value })}>
            <option value=''>Elige una categoría</option>
            {categories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>Cuenta sugerida
          <select className={input} value={draft.targetId} required onChange={e => update({ targetId: e.target.value })}>
            <option value=''>Elige una cuenta</option>
            {targets.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        </fieldset>
        {!draft.sourceEvent && <label className='flex items-center gap-2'>
          <input type='checkbox' checked={draft.active} onChange={e => update({ active: e.target.checked })} />
          Regla activa
        </label>}
        <div className='sm:col-span-2 lg:col-span-3 space-y-2'>
          {missing && <p>Agrega al menos un concepto, RFC o segmento.</p>}
          {dates && <p role='alert'>Verifica la vigencia de la regla.</p>}
          {badRfc && <p role='alert'>Verifica el RFC del proveedor.</p>}
          {!segmentAvailable &&
            <p role='alert'>Elige un segmento activo para la regla.</p>}
          {draft.targetId && !targetAvailable &&
            <p role='alert'>La cuenta de la regla ya no está disponible. Elige una cuenta vigente.</p>}
          {draft.sourceEvent
            ? <Button type='button' disabled={!draft.active} onClick={() => save({ ...draft, active: false })}>
              {draft.active ? 'Desactivar regla de compra' : 'Regla desactivada'}
            </Button>
            : <Button type='submit' disabled={invalid}>{draft.id ? 'Guardar nueva versión' : 'Crear regla'}</Button>}
        </div>
      </form>
    </details>
  );
}
