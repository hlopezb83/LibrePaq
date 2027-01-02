import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard, getButtonClasses } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { checkReviewMode, reviewAccess } from '../../lib/bank-review';
import { mcpDetail, type McpStatus } from '../../lib/librecarga/mcp';
import {
  approveIncorporations, incorporationKey, incorporationPeriods, matchesOriginal, readyToIncorporate,
  type IncorporationResult,
} from '../../lib/librecarga/mcp-incorporaciones';
import { receivedStatements, type BankDocument, type InboxScope } from '../../lib/librecarga/recepcion-bancaria';
import { type McpContext } from './McpConnections';
import { McpIncorporationRow } from './McpIncorporationRow';

const fieldClass = 'rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900';
const queryOptions = { retry: false, refetchOnWindowFocus: false, gcTime: 0 };
type Source = { document: BankDocument; scope: InboxScope };

type InboxProps = { context: McpContext; requests: McpStatus['requests']; unavailable: boolean };

export function McpIncorporacionLote({ context, requests, unavailable }: InboxProps) {
  const [open, setOpen] = useState(false);
  const company = useOptionalCompany()?.activeCompany;
  if (!company || !checkReviewMode()) return null;
  const initial = company.currentYear + '-' + String(Math.min(company.currentPeriod, 12)).padStart(2, '0');
  return <SectionCard title="Extractos verificados por incorporar" bodyClassName="space-y-3" actions={
    <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Ocultar extractos' : 'Revisar en lote'}
    </Button>
  }>
    {open && <Extractos context={context} requests={requests} unavailable={unavailable} initial={initial} />}
  </SectionCard>;
}

function Extractos({ context, requests, unavailable, initial }: InboxProps & { initial: string }) {
  const client = useQueryClient();
  const active = useRef<AbortController | null>(null);
  const [from, setFrom] = useState(initial);
  const [until, setUntil] = useState(initial);
  const [bank, setBank] = useState('');
  const [checks, setChecks] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<IncorporationResult[]>([]);
  useEffect(() => () => active.current?.abort(), []);

  const periods = incorporationPeriods(context.company, from, until);
  const query = useQuery({
    ...queryOptions, enabled: periods.length > 0,
    queryKey: ['erp27-inbox', context, 'incorporaciones', from, until],
    queryFn: async ({ signal }) => {
      if (!(await reviewAccess(context.company)).bank) throw Error('Sin autorización bancaria.');
      signal.throwIfAborted();
      const sources = await Promise.all(periods.map(async period => {
        const scope = { ...period, actor: context.actor };
        const groups = await receivedStatements(scope, signal);
        return groups.flatMap(([document]) => document ? [{ document, scope }] : []);
      }));
      const latest = new Map<string, Source>();
      for (const source of sources.flat()) {
        const previous = latest.get(source.document.id);
        if (!previous || previous.document.version < source.document.version)
          latest.set(source.document.id, source);
      }
      return [...latest.values()].filter(({ document }) => document.status === 'verified' && !document.integrated)
        .sort((a, b) => a.document.from.localeCompare(b.document.from) || a.document.id.localeCompare(b.document.id));
    },
  });
  const sources = query.data ?? [];
  const banks = new Map(sources.map(({ document }) => [
    document.bankId,
    String(document.bank ?? 'Banco') + ' · ' + (document.last4 ?? 'sin terminación') + ' · ' + document.currency +
      (document.accountCode ? ' · ' + document.accountCode : ''),
  ]));
  const displayed = sources.filter(({ document }) => !bank || bank === document.bankId);
  const possibleRequests = requests.filter(request => request.intent === 'incorporate' && request.decision === null &&
    displayed.some(({ document }) => document.from === request.date && document.accountCode === request.bankCode));
  const details = useQueries({
    queries: possibleRequests.map(request => ({
      ...queryOptions, queryKey: ['lp-mcp', context, request.id],
      queryFn: () => mcpDetail(context.company, request.id),
    })),
  });
  const rows = displayed.map(source => {
    const candidates = details.filter((_, i) => possibleRequests[i]?.date === source.document.from &&
      possibleRequests[i]?.bankCode === source.document.accountCode);
    const matching = candidates.flatMap(({ data }) =>
      data && matchesOriginal(data, source.document) ? [data] : []);
    const request = matching[0];
    const loading = candidates.some(r => r.isFetching || r.isPending);
    const failed = matching.length > 1 || candidates.some(r => r.isError);
    const choice = request && { document: source.document, request };
    return { ...source, request, loading, failed, choice: choice && !loading && !failed && readyToIncorporate(choice) ? choice : undefined };
  });
  const selected = rows.flatMap(({ choice }) => choice && checks.has(incorporationKey(choice)) ? [choice] : []);

  function changeFilter(set: (value: string) => void, value: string) {
    set(value);
    setChecks(new Set());
  }

  async function confirm() {
    if (active.current || unavailable || query.isFetching || query.isError || !selected.length) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setChecks(new Set());
    try {
      await approveIncorporations(context.company, selected, controller.signal, result => {
        if (!controller.signal.aborted) setResults(current => [...current.filter(r => r.id !== result.id), result]);
      });
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
      invalidateAccountingQueries(client, context.company);
      for (const area of ['erp27-inbox', 'erp27-statements', 'erp27-bank']) {
        void client.invalidateQueries({ queryKey: [area, { company: context.company }] });
      }
      void client.invalidateQueries({ queryKey: ['lp-mcp', context] });
    }
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm">Desde
        <input type="month" className={fieldClass} value={from} min="1900-01" max="9998-12" disabled={busy}
          onChange={e => changeFilter(setFrom, e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm">Hasta
        <input type="month" className={fieldClass} value={until} min="1900-01" max="9998-12" disabled={busy}
          onChange={e => changeFilter(setUntil, e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm">Cuenta de origen
        <select className={fieldClass} value={bank} disabled={busy} onChange={e => changeFilter(setBank, e.target.value)}>
          <option value="">Todas las cuentas</option>
          {bank && !banks.has(bank) && <option value={bank}>Sin extractos de esta cuenta en el periodo</option>}
          {[...banks].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <Button variant="secondary" size="sm" disabled={busy || query.isFetching || !periods.length} onClick={() => {
        setChecks(new Set());
        void client.invalidateQueries({ queryKey: ['lp-mcp', context] });
        void query.refetch();
      }}>Actualizar extractos</Button>
    </div>
    {!periods.length ? <p role="alert">Elige un intervalo válido de hasta 12 meses.</p>
      : query.isError ? <p role="alert">No se pudieron consultar los extractos. Revisa el permiso bancario y actualiza.</p>
        : query.isFetching ? <p role="status">Consultando los extractos verificados…</p>
          : displayed.length === 0 ? <p role="status">Sin extractos por incorporar en esta selección.</p> : null}
    <div aria-busy={busy || query.isFetching}>
      {rows.map(({ document, scope, choice, request, loading, failed }) => <McpIncorporationRow
        key={document.id + ':' + document.version + ':' + document.support}
        document={document} scope={scope} requestId={request?.id} ready={!!choice}
        checked={!!choice && checks.has(incorporationKey(choice))} disabled={busy || unavailable || query.isFetching || query.isError}
        loading={loading} lookupFailed={failed} onCheck={checked => {
          if (!choice) return;
          const key = incorporationKey(choice);
          setChecks(previous => {
            const next = new Set(previous);
            if (checked) next.add(key);
            else next.delete(key);
            return next;
          });
        }} />)}
    </div>
    {!!selected.length && <p className="text-sm">
      Se incorporará cada estado completo en el auxiliar tradicional. Cada estado tendrá su propio acuse.
    </p>}
    <Button size="sm" loading={busy} disabled={!selected.length || busy || unavailable || query.isFetching || query.isError}
      onClick={() => void confirm()}>
      {selected.length ? 'Confirmar incorporación · ' + selected.length : 'Selecciona extractos revisados'}
    </Button>
    {!!results.length && <ul className="space-y-2 text-sm" aria-live="polite">
      {results.map(result => <li key={result.id}>
        {'receipt' in result ? 'Incorporado · ' + result.receipt.count + ' movimientos · Auxiliar ' + result.receipt.accountCode
          : result.error}{' '}
        <Link to="/propuestas-mcp" search={{ mcp: result.id }} className={getButtonClasses('secondary', 'sm')}>
          {'receipt' in result ? 'Ver acuse' : 'Consultar solicitud'}
        </Link>
      </li>)}
    </ul>}
  </div>;
}
