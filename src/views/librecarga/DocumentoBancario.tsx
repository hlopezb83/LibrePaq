import { ConstanciasBancarias } from './ConstanciasBancarias';
import { useEffect, useRef, useState } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { bankTargetSearch } from '../../lib/consulta-bancaria';
import { OriginalBancario } from '../../components/OriginalBancario';
import { Button, getButtonClasses } from '../../components/ui';
import { downloadBlobFile } from '../../lib/formatters';
import { sourceName } from '../../lib/librecarga/bancos';
import { canIncorporate, type BankDocument, type InboxScope } from '../../lib/librecarga/recepcion-bancaria';
import { LineasRecibidas } from '../../components/LineasRecibidas';

const labels = {
  received: 'PDF recibido', review: 'Revisar en LibreCarga', verified: 'Lectura verificada', withdrawn: 'Retirado en LibreCarga',
};
function titleBank({ bank, last4, currency, bankId }: BankDocument) {
  return bank && last4 ? sourceName({ bank, last4, currency, bankId }) : 'Banco o terminación sin verificar · ' + currency;
}
export function totalMovimientos(count: number) {
  return count === 1 ? '1 movimiento' : count + ' movimientos';
}
function status(item: BankDocument) {
  if (item.status === 'withdrawn') return 'Retirado';
  if (!item.integrated) return item.status === 'verified' ? 'Verificado' : 'Recibido';
  if (item.count === 0) return 'Sin movimientos';
  return item.posted === item.count ? 'Vínculos completos' : 'Por conciliar';
}
function guidance(item: BankDocument) {
  if (item.status === 'withdrawn') return 'Conserva el acuse y solicita a Tesorería el estado correcto.';
  if (item.integrated) return item.count ?
    item.posted + ' de ' + totalMovimientos(item.count) + ' con póliza vinculada en Bancos.' :
    'El estado no contiene movimientos para conciliar.';
  if (item.status === 'received') return 'Lectura pendiente en LibreCarga. Ya puedes consultar el PDF.';
  if (item.status === 'review') return 'Pide a Tesorería revisar la lectura en LibreCarga.';
  if (!item.bank || !item.last4) return 'Consulta el original y pide a Tesorería revisar el catálogo de LibreCarga.';
  if (!item.hasMapping) return 'Sin equivalencia bancaria. En LibrePaq, abre Integraciones → LibreCarga → Configuración y elige el auxiliar por banco, terminación y moneda.';
  if (!item.accountId || !item.accountCode) return 'Revisa la moneda y la vigencia de la equivalencia bancaria con el despacho.';
  return canIncorporate(item) ? totalMovimientos(item.count) + ' por incorporar. Compara los importes y saldos con el original.' :
    'Solo consulta. Pide al contador acreditado revisar el auxiliar y la versión vigente.';
}
function balance(value: number | null, currency: string) {
  return value === null ? 'Pendiente' : value.toLocaleString('es-MX', { style: 'currency', currency, currencyDisplay: 'code' });
}

function Acuse({ item }: { item: BankDocument }) {
  const { id, version, support, receivedAt, status, bank, last4, currency, from, to, count, opening, closing } = item;
  return <Button variant="secondary" size="sm" title="Respaldo técnico (.json)" onClick={() => downloadBlobFile(
    'Acuse-' + (bank ?? 'Banco') + '-' + (last4 ?? 'sin-terminacion') + '-' + from + '-v' + version + '.json',
    JSON.stringify({ id, version, status, support, receivedAt, bank, last4, currency, from, to, count, opening, closing }),
    'application/json')}>Descargar acuse</Button>;
}

type Props = {
  scope: InboxScope;
  versions: BankDocument[];
  originBank?: string;
  focusReceipt?: string;
  remember?: (id: string) => void;
  submit?: (item: BankDocument) => void;
  disabled: boolean;
  configure?: () => void;
};

function Confirmar({ item, submit, disabled }: Pick<Props, 'submit' | 'disabled'> & { item: BankDocument }) {
  const [review, setReview] = useState(false);
  const [checked, check] = useState(false);
  const sent = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (review) checkbox.current?.focus();
    else if (returning.current) {
      returning.current = false;
      trigger.current?.focus();
    }
  }, [review]);
  if (!submit || !canIncorporate(item)) return null;
  if (!review) return <Button ref={trigger} disabled={disabled} size="sm" onClick={() => setReview(true)}>Revisar incorporación · {totalMovimientos(item.count)}</Button>;
  return <fieldset className="min-w-0 space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3" disabled={disabled}>
    <legend className="font-semibold">Confirma la incorporación del estado completo</legend>
    <p>{titleBank(item)} · {item.from} al {item.to} · Versión {item.version} · Auxiliar {item.accountCode}</p>
    <p>{item.count === 1 ? 'Se enviará' : 'Se enviarán'} {totalMovimientos(item.count)} a conciliación sin generar pólizas ni confirmar cruces. Se conservan los registros actuales. LibrePaq comprobará
      de nuevo el permiso, la versión, el auxiliar, los periodos abiertos y posibles duplicados.</p>
    <label className="flex items-center gap-2 text-xs text-slate-700">
      <input ref={checkbox} type="checkbox" className="h-4 w-4 shrink-0 rounded border-slate-300 text-blue-700 accent-blue-700" checked={checked} onChange={e => check(e.target.checked)} />
      Confirmo el auxiliar y la versión
    </label>
    <div className="flex flex-wrap gap-2">
      <Button disabled={!checked || disabled} size="sm" onClick={() => {
        if (!checked || disabled || sent.current) return;
        sent.current = true;
        submit(item);
      }}>Confirmar incorporación</Button>
      <Button variant="secondary" size="sm" onClick={() => { returning.current = true; check(false); setReview(false); }}>Cancelar</Button>
    </div>
  </fieldset>;
}

export function DocumentoBancario({ scope, versions, submit, disabled, configure, focusReceipt, remember, originBank }: Props) {
  const router = useRouter({ warn: false });
  const [version, select] = useState<number>();
  const [pdf, show] = useState(false);
  const [expanded, expand] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const item = versions[0];
  useEffect(() => {
    if (focusReceipt && item?.id === focusReceipt) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView?.({ block: 'center' });
    }
  }, [focusReceipt, item?.id]);
  if (!item) return null;
  const selected = versions.find(v => v.version === version) ?? item;
  const current = selected.version === item.version;
  const title = titleBank(item) + ' · ' + item.from + ' al ' + item.to;
  return <article aria-label={'Estado de cuenta ' + title} className="min-w-0 space-y-3 border-t border-slate-200 py-4 text-sm">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 aria-describedby={item.integrated ? 'estado-' + item.id : undefined} tabIndex={-1} ref={heading} className="font-semibold">{title}</h3>
      <strong className="rounded-lg bg-slate-100 px-3 py-1">{status(item)}</strong>
    </header>
    <p id={'estado-' + item.id}>{item.integrated && item.count > 0 && <strong>
      {totalMovimientos(item.count)} {item.count === 1 ? 'incorporado' : 'incorporados'} · </strong>}{guidance(item)}</p>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
      {item.accountCode && <span>Auxiliar {item.accountCode}</span>}
      {item.integrated && item.status === 'verified' && <span>Saldo final {balance(item.closing, item.currency)}</span>}
    </div>
    {current && router && !disabled && item.integrated && item.status === 'verified' && item.accountId && item.accountCode &&
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/fiscal-bancos" search={bankTargetSearch(scope, item, originBank)} onFocus={() => remember?.(item.id)}
          className={getButtonClasses('primary', 'sm')}>
          Revisar en Bancos<span className="sr-only"> · {titleBank(item)} · {scope.year}-{String(scope.month).padStart(2, '0')}</span>
        </Link>
        <ConstanciasBancarias item={item} scope={scope} />
      </div>}
    {!item.integrated && !item.hasMapping && configure && item.status !== 'withdrawn' &&
      <Button variant="secondary" size="sm" disabled={disabled} onClick={configure}>Revisar equivalencias</Button>}
    {!current && <p role="status">Versión anterior · Solo consulta. Vuelve a la versión vigente para continuar.</p>}
    <details className="space-y-2" open={!item.integrated || undefined}>
      <summary className="cursor-pointer py-1 font-medium text-blue-800">Original, movimientos y acuse</summary>
      {item.integrated && item.count > 0 && item.status === 'verified' && <p>Si hubo traslado, consulta también el diario de apertura.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="secondary" size="sm" aria-expanded={pdf} onClick={() => show(!pdf)}>
        {pdf ? 'Ocultar original' : 'Opciones del PDF original'}
      </Button>
      {versions.length > 1 && <label className="text-xs font-medium text-slate-700">Consultar versión{' '}
        <select className="erp-select-standalone max-w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900" value={selected.version}
          disabled={disabled} onChange={e => { select(Number(e.target.value)); expand(false); }}>
          {versions.map(v => <option key={v.version} value={v.version}>{v.version} · {labels[v.status]}</option>)}
        </select>
      </label>}
      <Acuse item={selected} />
    </div>
    {pdf && <OriginalBancario scope={scope} item={item} />}
    <p><strong>{current ? 'Versión vigente' : 'Versión anterior, solo consulta'} {selected.version}</strong>
      {' · '}{labels[selected.status]} · Recibido el <time dateTime={selected.receivedAt}>
        {new Date(selected.receivedAt).toLocaleString('es-MX')}</time></p>
    {(selected.status === 'review' || selected.status === 'verified') && <div className="flex flex-wrap items-center gap-3">
      <span>Saldo inicial {balance(selected.opening, selected.currency)}</span>
      <span>Saldo final {balance(selected.closing, selected.currency)}</span>
      <span>{totalMovimientos(selected.count)}</span>
      {selected.count > 0 && <Button variant="secondary" size="sm" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {expanded ? 'Ocultar movimientos' : 'Ver movimientos'}
      </Button>}
    </div>}
    {expanded && <LineasRecibidas key={selected.version} inbox scope={scope} item={selected} />}
    </details>
    {current && <Confirmar key={item.id + ':' + item.version} item={item} submit={submit} disabled={disabled} />}
  </article>;
}
