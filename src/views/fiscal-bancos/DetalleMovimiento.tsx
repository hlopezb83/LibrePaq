import { Checkbox } from '../../components/ui';
import type { usePolizaBancaria } from './BankLinePolizaModal';
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { OriginalBancario } from '../../components/OriginalBancario';
import { linkedPolizaSearch } from '../../lib/linked-poliza';
import type { BankEvidence } from './evidenciaBancaria';

export function DetalleMovimiento({ id, evidence, compact }: { id: string; evidence: BankEvidence; compact?: boolean }) {
  const [showPdf, setShowPdf] = useState(false);
  const page = evidence.pages.get(id);
  const entries = evidence.entries.get(id);
  if (!entries && !page) return null;
  return <div className="mt-1.5 space-y-2 whitespace-normal text-xs leading-5 wrap-anywhere" onClick={e => e.stopPropagation()}>
    {page && evidence.document && evidence.scope && <div>
      <button type="button" className="font-medium text-blue-800 underline underline-offset-2"
        aria-expanded={showPdf} onClick={() => setShowPdf(!showPdf)}>
        {showPdf ? 'Ocultar original' : 'Ver detalle del banco'} · PDF pág. {page}
      </button>
      {showPdf && <OriginalBancario scope={evidence.scope} item={evidence.document} page={page} />}
    </div>}
    {entries && <div className={compact ? 'border-l-2 border-amber-500 pl-2' : 'rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-950'}>
      <strong className="text-amber-900">{entries.length > 1 ? 'Varias pólizas posibles' : 'Posible póliza existente'}</strong>
      {!compact && <p>Coinciden fecha e importe. Verifica el original antes de registrar otra póliza.</p>}
      {entries.map(({ poliza, folio, name, temporary, beneficiary }, i) => <div key={poliza.id + ':' + i} className="not-first-of-type:mt-1">
        <p>{name} · CFDI {folio}</p>
        {beneficiary && beneficiary !== name && <p>Beneficiario en póliza · {beneficiary}</p>}
        {temporary && <p className="text-amber-900">{compact ? 'Sin clasificar · 999-99-999' :
          'Partida en 999-99-999. Solicita a Contabilidad revisar la clasificación.'}</p>}
        <Link to="/polizas" search={linkedPolizaSearch(poliza)}
          className="font-semibold text-blue-800 underline underline-offset-2">Revisar {poliza.tipo}-{poliza.folio}</Link>
      </div>)}
    </div>}
  </div>;
}

export function revisarDuplicado(estado: ReturnType<typeof usePolizaBancaria>) {
  const { line } = estado;
  const { acknowledged, acknowledge } = estado;
  const evidence = estado.evidence;
  const entries = line && evidence?.entries.get(line.id);
  const needsReview = !!(entries?.length || evidence?.failed);
  const reviewKey = JSON.stringify([line?.id, entries?.map(e => [e.poliza.id, e.folio]), evidence?.failed]);
  const blocked = evidence?.checking || (needsReview && acknowledged !== reviewKey);
  const notice = line && needsReview && evidence && <div className="space-y-2">
    <strong>Evita duplicar el asiento</strong>
    {evidence.failed ? <p role="alert">No se pudieron consultar los asientos. Revisa el CFDI en Bóveda y la póliza en Libros.</p>
      : <DetalleMovimiento id={line.id} evidence={evidence} />}
    <Checkbox label="Revisé las pólizas existentes y necesito un asiento distinto"
      checked={acknowledged === reviewKey} onChange={v => acknowledge(v ? reviewKey : '')} />
  </div>;
  return { blocked, notice };
}
