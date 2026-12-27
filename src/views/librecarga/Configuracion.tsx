import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { roleKeys } from '../../lib/librecarga/cuentas';
import { clearingConflict, incompatibleClearing, treasuryConflict } from '../../lib/librecarga/enlace';
import { catalog, issueCode, mappingOptions, revoke, saveMapping } from '../../lib/librecarga/servicio';
import type { Link } from '../../lib/librecarga/types';
import { input, message } from './comun';
import { useBankSettings } from './BancosOrigen';

const commonKeys = [
  'clearing:payment', 'clearing:receipt', 'cash:MXN', 'cash:USD', 'cash:EUR',
  ...roleKeys.map((k) => 'role:' + k),
];

export function Conexion({ company, link }: { company: string; link: Link | null }) {
  const [code, setCode] = useState(''), [confirm, setConfirm] = useState(false);
  const qc = useQueryClient();
  const issue = useMutation({ mutationFn: () => issueCode(company), onSuccess: setCode });
  const stop = useMutation({
    mutationFn: () => revoke(company),
    onSuccess: () => {
      setConfirm(false);
      setCode('');
      void qc.invalidateQueries({ queryKey: ['lc', company] });
    },
  });
  useEffect(() => {
    if (!code) return;
    if (link?.active) {
      setCode('');
      return;
    }
    // El administrador consume el código desde otra aplicación. Sólo consultar
    // el vínculo mientras se espera la confirmación en esta pantalla.
    const check = setInterval(() => {
      void qc.invalidateQueries({ queryKey: ['lc', company, 'link'], exact: true }, { cancelRefetch: false });
    }, 5000);
    const timeout = setTimeout(() => setCode(''), 600_000);
    return () => {
      clearInterval(check);
      clearTimeout(timeout);
    };
  }, [code, company, link?.active, qc]);
  return (
    <SectionCard title='Conexión'>
      <div className='space-y-3 text-xs text-slate-700'>
        {link
          ? <p>{link.active ? 'Conectada' : 'Revocada'} · RFC <span className='font-mono'>{link.rfc}</span> · Inicio de la integración {link.cutoff} (inclusive)</p>
          : <p className='text-slate-600'>La empresa aún no tiene conexión.</p>}
        <p className='text-xs text-slate-600'>
          En LibreCarga eliges desde qué día incluir movimientos. Los saldos anteriores pendientes se revisan
          como saldos iniciales. La conexión inicia en pausa y los envíos se activan en LibreCarga.
        </p>
        {!link?.active && (
          <Button variant='secondary' disabled={issue.isPending} onClick={() => issue.mutate()}>
            Generar código de vinculación
          </Button>
        )}
        {code && !link?.active && (
          <div aria-live='polite' className='space-y-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-950'>
            <p>Introduce en LibreCarga este código durante los próximos 10 minutos.</p>
            <code className='select-all break-all font-mono font-semibold'>{code}</code>{' '}
            <Button
              size='sm'
              variant='ghost'
              onClick={() => setCode('')}
            >
              Ocultar
            </Button>
          </div>
        )}
        {link?.active && (confirm
          ? (
            <div>
              <p>Revocar detiene los nuevos envíos de esta organización.</p>
              <Button variant='danger' disabled={stop.isPending} onClick={() => stop.mutate()}>
                Confirmar revocación
              </Button>{' '}
              <Button variant='secondary' onClick={() => setConfirm(false)}>Volver</Button>
            </div>
          )
          : <Button variant='danger-outline' onClick={() => setConfirm(true)}>Revocar conexión</Button>)}
        {(issue.error || stop.error) && <p role='alert'>{message(issue.error || stop.error)}</p>}
      </div>
    </SectionCard>
  );
}
export function Equivalencias({ company, initialKey = '', onSaved }: {
  company: string; initialKey?: string; onSaved?: (key: string) => void;
}) {
  const [key, setKey] = useState(initialKey),
    [value, setValue] = useState(''),
    [feedback, setFeedback] = useState('');
  const q = useQuery({ queryKey: ['lc', company, 'catalog'], queryFn: () => catalog(company) }),
    qc = useQueryClient();
  const options = useQuery({ queryKey: ['lc', company, 'mapping-options'], queryFn: () => mappingOptions(company) });
  const { banking, showKey, bankOnly, panel } = useBankSettings(company, initialKey, q, onSaved);
  const loadingKeys = options.isPending || q.isPending;
  const segment = /^(segment|mode):/.test(key),
    ids = q.data,
    current = ids?.mappings.find((m) => m.key === key.trim()),
    selected = ids?.accounts.find((a) => a.id === value),
    treasuryIssue = ids && selected && treasuryConflict(company, key.trim(), selected, ids.mappings),
    conflict = !segment && ids && selected && clearingConflict(company, key.trim(), selected, ids.mappings);
  const choose = (inputKey: string) => {
    const k = inputKey.trimStart();
    setKey(k);
    const m = ids?.mappings.find((v) => v.key === k.trim());
    setValue(m?.segment_id || m?.account_id || '');
    setFeedback('');
  };
  const save = useMutation({
    mutationFn: (del: boolean) =>
      saveMapping({
        company_id: company,
        key: key.trim(),
        account_id: del || segment ? null : value,
        segment_id: !del && segment ? value : null,
      }),
    onSuccess: () => {
      if (onSaved) onSaved(key.trim());
      else setFeedback('Equivalencia actualizada.');
      void qc.invalidateQueries({ queryKey: ['lc', company] });
    },
    onError: (e) => setFeedback(message(e)),
  });
  const mappings = ids?.mappings.filter(m => showKey(m.key));
  const keys = [...new Set([...commonKeys, ...(options.data ?? []), ...(mappings?.map((m) => m.key) || [])])].filter(showKey).sort();
  if (bankOnly) return panel;
  return (<>
    {panel}
    <SectionCard title='Equivalencias contables'>
      <div className='space-y-3 text-xs text-slate-700'>
        <label className='block font-medium text-slate-700'>
          Clave de LibreCarga<input
            list='lc-claves'
            disabled={loadingKeys || save.isPending}
            placeholder={banking ? 'party:, category:, segment: o mode:' : 'bank:, party:, category:, segment: o mode:'}
            className={input}
            value={key}
            maxLength={240}
            onChange={(e) => choose(e.target.value)}
            onBlur={() => setKey(key.trim())}
          />
          {loadingKeys
            ? <span role='status' className='mt-1 block text-xs font-normal text-slate-600'>Cargando claves de la empresa…</span>
            : <datalist id='lc-claves'>{keys.map((k) => <option key={k} value={k} />)}</datalist>}
        </label>
        <label className='block font-medium text-slate-700'>
          {segment ? 'Segmento de negocio' : 'Cuenta afectable de LibrePaq'}
          <select className={input + ' erp-select-standalone'} value={value} disabled={save.isPending} onChange={(e) => setValue(e.target.value)}>
            <option value=''>Seleccionar</option>
            {(segment ? ids?.segments.filter((a) => a.isActive) : ids?.accounts.filter((a) => a.isAffectable))
              ?.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        {(treasuryIssue || conflict) && <p role='alert' className='break-words rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950'>{treasuryIssue || incompatibleClearing}</p>}
        <Button
          disabled={!value || !showKey(key.trim()) || !!treasuryIssue || !!conflict || !/^(bank|cash|clearing|party|category|segment|mode|role):.+/.test(key.trim()) ||
            save.isPending}
          onClick={() => save.mutate(false)}
        >
          Guardar equivalencia
        </Button>{' '}
        {current && showKey(current.key) && (
          <Button
            variant='danger-outline'
            disabled={save.isPending}
            onClick={() => save.mutate(true)}
          >
            Quitar equivalencia
          </Button>
        )}
        {options.isError && <p role='alert'>No se pudieron consultar las claves de esta empresa. <button type='button' className='underline' onClick={() => void options.refetch()}>Reintentar</button></p>}
        {q.error && <p role='alert'>{message(q.error)}</p>}
        {feedback && <p role='status'>{feedback}</p>}
        {!!mappings?.length && ids && (
          <details className='rounded-xl border border-slate-200 bg-slate-50 p-3'>
            <summary className='cursor-pointer font-semibold text-slate-700'>Equivalencias configuradas ({mappings.length})</summary>
            <ul className='mt-2 space-y-1'>
              {mappings.map((m) => (
                <li key={m.key} className='font-mono'>
                  <button type='button' className='text-blue-700 underline' disabled={save.isPending} onClick={() => choose(m.key)}>
                    {m.key}
                  </button>{' '}
                  · {ids.accounts.find((a) => a.id === m.account_id)?.code ||
                    ids.segments.find((s) => s.id === m.segment_id)?.code}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </SectionCard>
  </>);
}
