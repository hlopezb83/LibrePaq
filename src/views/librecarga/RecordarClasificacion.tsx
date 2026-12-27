import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { classificationLabels, suggestClassification, type ClassificationRule } from '../../lib/librecarga/clasificacion';
import { classificationRules, ruleOrigin, saveRule, type ChangeRule, type RuleOrigin } from '../../lib/librecarga/reclasificacion';
import { input, message } from './comun';

export function RecordarClasificacion({ company, source }: { company: string; source: string }) {
  const [open, setOpen] = useState(false);
  const proof = useQuery({
    queryKey: ['lc', company, 'rule-origin', source],
    queryFn: () => Promise.all([ruleOrigin(company, source), classificationRules(company)]),
    enabled: open, retry: false, staleTime: 0, refetchOnWindowFocus: false,
  });
  return (
    <section className='space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700'>
      <Button size='sm' variant='secondary' aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Ocultar clasificación' : 'Recordar clasificación'}
      </Button>
      {open && (proof.isFetching ? <p role='status'>Verificando el CFDI y la póliza aprobada…</p>
        : proof.isError ? <p role='alert'>{message(proof.error)}</p>
        : proof.data && <FormularioRegla origin={proof.data[0]} rules={proof.data[1]} />)}
    </section>
  );
}

export function FormularioRegla({ origin, rules = [] }: { origin: RuleOrigin; rules?: ClassificationRule[] }) {
  const [category, select] = useState('');
  const [validFrom, start] = useState(origin.date);
  const [validTo, end] = useState('');
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (rule: ChangeRule) => saveRule(origin.companyId, rule),
    retry: false,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lc', origin.companyId, 'reclassification'] });
    },
  });
  const { sourceEvent, companyId, kind, rfc, concept, satCode, segmentId, targetId } = origin;
  const draft: ChangeRule = {
    sourceEvent, companyId, kind, rfc, concept, satCode, segmentId, targetId, category,
    validFrom, validTo: validTo || null, active: true,
  };
  const dates = validFrom >= origin.date && (!validTo || validTo >= validFrom);
  const existing = rules.find(r => r.active && r.companyId === companyId && r.sourceEvent === sourceEvent &&
    (!validTo || validTo >= r.validFrom) && (!r.validTo || r.validTo >= validFrom));
  // Una categoría elegida por el contador tampoco puede eludir los bloqueos de terceros o divisas.
  const check = suggestClassification({ ...origin, date: validFrom }, [{ ...draft, id: 'preview', version: 1 }]);
  const allowed = dates && !existing && !!category && !!check.ruleId;
  if (save.isSuccess) return <p role='status'>Regla guardada. Las próximas compras que coincidan se propondrán
    en {origin.targetCode}. Cada póliza seguirá requiriendo aprobación.</p>;
  return (
    <form className='space-y-2' onSubmit={event => {
      event.preventDefault();
      if (allowed && !save.isPending) save.mutate(draft);
    }}>
      <h4 className='font-semibold'>Reutilizar la cuenta de esta compra aprobada</h4>
      <p>{origin.supplier} · {rfc}</p>
      <p>Concepto exacto · {concept} · Clave SAT {satCode}</p>
      <p>Cuenta aprobada · {origin.targetCode} · {origin.targetName}</p>
      {existing && <p role='status'>Esta compra ya tiene una regla activa para la vigencia seleccionada.
        {' '}{classificationLabels[existing.category]} · Desde {existing.validFrom}
        {existing.validTo && ' hasta ' + existing.validTo}. Puedes desactivarla en Reclasificación.</p>}
      <p>{segmentId ? 'Solo para el mismo segmento.' : 'Para cualquier segmento.'} Solo en esta empresa y en facturas
        de proveedor. Las notas de crédito y las pólizas existentes quedan intactas.</p>
      <fieldset disabled={save.isPending} className='grid gap-2 sm:grid-cols-2'>
        <label className='sm:col-span-2 font-medium text-slate-700'>Clasificar como
          <select className={input + ' erp-select-standalone'} required value={category} onChange={e => select(e.target.value)}>
            <option value=''>Elige una categoría</option>
            {Object.entries(classificationLabels).filter(([k]) => k !== 'gastos_terceros').map(([k, label]) =>
              <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label>Vigencia desde
          <input type='date' className={input} min={origin.date} required value={validFrom} onChange={e => start(e.target.value)} />
        </label>
        <label>Vigencia hasta (opcional)
          <input type='date' className={input} min={validFrom} value={validTo} onChange={e => end(e.target.value)} />
        </label>
      </fieldset>
      {!dates && <p role='alert'>Revisa la vigencia. Debe empezar a partir de la fecha del CFDI.</p>}
      {dates && category && !check.ruleId && <p role='alert'>{check.reason}</p>}
      {save.isError && <p role='alert'>{message(save.error)}</p>}
      <Button type='submit' disabled={!allowed || save.isPending}>
        {save.isPending ? 'Guardando regla…' : 'Guardar regla para próximas compras'}
      </Button>
    </form>
  );
}
