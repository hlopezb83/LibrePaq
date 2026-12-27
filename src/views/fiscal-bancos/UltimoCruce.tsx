import { EnlaceAcuse } from '../../components/EnlaceAcuse';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { usePanelConciliacion } from './ConciliacionBancosTab';

export function UltimoCruce({ props, actions }: Pick<ReturnType<typeof usePanelConciliacion>, 'props' | 'actions'>) {
  const last = actions.lastMatch;
  const scope = props.statementScope;
  if (!last) return null;
  return <div role="status"
        className="sticky bottom-3 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950 shadow-md">
        <strong>Conciliado · {last.book.polizaFolio} · {formatCurrency(last.line.cargoBanco || last.line.abonoBanco)}</strong>
        <span>{formatShortDate(last.line.fecha)}{last.line.referencia?.trim() && ' · Ref. ' + last.line.referencia}</span>
        {scope && props.actor && <EnlaceAcuse scope={scope} actor={props.actor} line={last.line} movement={last.book.movementId} />}
        <button type="button" className="ml-auto underline" onClick={actions.clearLastMatch}>Ocultar aviso</button>
      </div>;
}
