import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Button, getButtonClasses } from '../../components/ui';
import { OriginalBancario } from '../../components/OriginalBancario';
import { canIncorporate, type BankDocument, type InboxScope } from '../../lib/librecarga/recepcion-bancaria';
import { money } from './comun';

type Props = {
  document: BankDocument;
  scope: InboxScope;
  requestId?: string;
  ready: boolean;
  checked: boolean;
  disabled: boolean;
  loading: boolean;
  lookupFailed: boolean;
  onCheck: (checked: boolean) => void;
};

export function McpIncorporationRow({ document, scope, requestId, ready, checked, disabled, loading, lookupFailed, onCheck }: Props) {
  const [showPdf, setShowPdf] = useState(false);
  const month = scope.year + '-' + String(scope.month).padStart(2, '0');
  return <article className="min-w-0 space-y-2 border-t border-slate-200 py-3 text-sm">
    <h3 className="font-semibold">{document.bank} {document.last4} · {document.currency} · {document.from} al {document.to}</h3>
    <p>Auxiliar {document.accountCode ?? 'sin equivalencia'} · Versión {document.version} · {document.count} movimientos</p>
    {document.opening !== null && document.closing !== null && <p>
      Saldo inicial {money(document.opening, document.currency)} · Saldo final {money(document.closing, document.currency)}
    </p>}
    <p className="break-all font-mono text-xs">Huella del PDF {document.support}</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="sm" aria-expanded={showPdf} onClick={() => setShowPdf(!showPdf)}>
        {showPdf ? 'Ocultar soporte' : 'Ver soporte bancario'}
      </Button>
      {requestId ? <Link to="/propuestas-mcp" search={{ mcp: requestId }} className={getButtonClasses('secondary', 'sm')}>
        Abrir solicitud
      </Link> : <Link to="/integraciones/librecarga"
        search={{ empresaBanco: scope.company, mesBanco: month, acuse: document.id, versionAcuse: document.version }}
        className={getButtonClasses('secondary', 'sm')}>
        Revisar en Estados bancarios
      </Link>}
    </div>
    {showPdf && <OriginalBancario scope={scope} item={document} />}
    {ready && <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1 accent-blue-700" checked={checked} disabled={disabled}
        onChange={e => onCheck(e.target.checked)} />
      Revisé el PDF, el auxiliar y la versión de este estado.
    </label>}
    {loading && <p role="status">Consultando la solicitud vigente…</p>}
    {lookupFailed && <p role="alert">No se pudo comprobar la solicitud. Actualiza antes de continuar.</p>}
    {requestId && !ready && <p>Revisa la vigencia de la solicitud individual antes de incorporarla.</p>}
    {!requestId && !loading && !lookupFailed && canIncorporate(document) && <p>
      Para incluirlo en un lote, prepara la solicitud con tu asistente MCP. Usa el estado {document.id},
      {' '}versión {document.version} y auxiliar {document.accountCode}.
    </p>}
  </article>;
}
