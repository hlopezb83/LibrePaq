import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { bank, roleKeys } from '../../lib/librecarga/cuentas';
import { clearingConflict, incompatibleClearing } from '../../lib/librecarga/enlace';
import { catalog, issueCode, revoke, saveMapping } from '../../lib/librecarga/servicio';
import type { Link, Proposal } from '../../lib/librecarga/types';
import { input, message } from './comun';

function suggested(rows: Proposal[]) {
  const keys = new Set([
    'clearing:payment',
    'clearing:receipt',
    'cash:MXN',
    'cash:USD',
    'cash:EUR',
    ...roleKeys.map((k) => 'role:' + k),
  ]);
  for (const p of rows) {
    const d = p.data;
    if (d.bankId) keys.add(bank(p));
    if (d.targetBankId) keys.add('bank:' + d.targetBankId);
    if (d.category) keys.add('category:' + p.kind + ':' + d.category);
    if (d.thirdParty) {
      keys.add(
        'party:' +
          (['sale', 'sale_credit', 'receipt', 'accrual_income'].includes(p.kind) ? 'customer' : 'supplier') +
          ':' + d.thirdParty,
      );
    }
    for (const a of d.allocations || []) {
      keys.add('segment:' + a.shipmentId);
      keys.add('mode:' + a.mode);
      if (a.category) keys.add('category:' + p.kind + ':' + a.category);
    }
  }
  return [...keys].sort();
}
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
      <div className='space-y-3'>
        {link
          ? <p>{link.active ? 'Conectada' : 'Revocada'} · RFC {link.rfc} · corte {link.cutoff}</p>
          : <p>La empresa aún no tiene conexión.</p>}
        {!link?.active && (
          <Button
            variant='secondary'
            disabled={issue.isPending}
            onClick={() => issue.mutate()}
          >
            Generar código de vinculación
          </Button>
        )}
        {code && !link?.active && (
          <div aria-live='polite'>
            <p>Introduce en LibreCarga este código durante los próximos 10 minutos.</p>
            <code className='select-all break-all'>{code}</code>{' '}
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
export function Equivalencias({ company, rows }: { company: string; rows: Proposal[] }) {
  const [key, setKey] = useState(''),
    [value, setValue] = useState(''),
    [feedback, setFeedback] = useState('');
  const q = useQuery({ queryKey: ['lc', company, 'catalog'], queryFn: () => catalog(company) }),
    qc = useQueryClient();
  const segment = /^(segment|mode):/.test(key),
    ids = q.data,
    current = ids?.mappings.find((m) => m.key === key),
    selected = ids?.accounts.find((a) => a.id === value),
    duplicateBank = key.trim().startsWith('bank:') && !!value && ids?.mappings.find(m =>
      m.key.startsWith('bank:') && m.key !== key.trim() && m.account_id === value),
    conflict = !segment && ids && selected && clearingConflict(company, key.trim(), selected, ids.mappings);
  const choose = (k: string) => {
    setKey(k);
    const m = ids?.mappings.find((v) => v.key === k);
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
      setFeedback('Equivalencia actualizada.');
      void qc.invalidateQueries({ queryKey: ['lc', company] });
    },
    onError: (e) => setFeedback(message(e)),
  });
  const keys = [...new Set([...suggested(rows), ...(ids?.mappings.map((m) => m.key) || [])])].sort();
  return (
    <SectionCard title='Equivalencias contables'>
      <div className='space-y-3'>
        <label className='block'>
          Clave de LibreCarga<input
            list='lc-claves'
            placeholder='bank:, party:, category:, segment: o mode:'
            className={input}
            value={key}
            maxLength={240}
            onChange={(e) => choose(e.target.value)}
          />
          <datalist id='lc-claves'>{keys.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <label className='block'>
          {segment ? 'Segmento de negocio' : 'Cuenta afectable de LibrePaq'}
          <select className={input} value={value} onChange={(e) => setValue(e.target.value)}>
            <option value=''>Seleccionar</option>
            {(segment ? ids?.segments.filter((a) => a.isActive) : ids?.accounts.filter((a) => a.isAffectable))
              ?.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        {duplicateBank && (
          <p role='alert' className='break-words'>
            El auxiliar {selected?.code} ya está asignado a {duplicateBank.key}. Elige otro auxiliar para {key.trim()}.
          </p>
        )}
        {conflict && <p role='alert'>{incompatibleClearing}</p>}
        <Button
          disabled={!value || !!duplicateBank || !!conflict || !/^(bank|cash|clearing|party|category|segment|mode|role):.+/.test(key.trim()) ||
            save.isPending}
          onClick={() => save.mutate(false)}
        >
          Guardar equivalencia
        </Button>{' '}
        {current && (
          <Button
            variant='danger-outline'
            disabled={save.isPending}
            onClick={() => save.mutate(true)}
          >
            Quitar equivalencia
          </Button>
        )}
        {q.error && <p role='alert'>{message(q.error)}</p>}
        {feedback && <p role='status'>{feedback}</p>}
        {!!ids?.mappings.length && (
          <details>
            <summary>Equivalencias configuradas ({ids.mappings.length})</summary>
            <ul>
              {ids.mappings.map((m) => (
                <li key={m.key}>
                  <button type='button' className='text-blue-700 underline' onClick={() => choose(m.key)}>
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
  );
}
