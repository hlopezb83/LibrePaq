import { Checkbox } from '../../components/ui';
import type { usePolizaBancaria } from './BankLinePolizaModal';
import { lazy, Suspense, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { OriginalBancario } from '../../components/OriginalBancario';
import { linkedPolizaSearch } from '../../lib/linked-poliza';
import type { BankEvidence } from './evidenciaBancaria';

const Visor = lazy(async () => ({
  default: (await import('../cfdi/preview/CfdiInvoicePreviewModal')).CfdiInvoicePreviewModal,
}));

export function DetalleMovimiento({ id, evidence, compact }: { id: string; evidence: BankEvidence; compact?: boolean }) {
  const [showPdf, setShowPdf] = useState(false);
  const [selected, select] = useState<{ id: string; tab: 'FACTURA' | 'POLIZA' }>();
  const page = evidence.pages.get(id);
  const entries = evidence.entries.get(id);
  const preview = selected && entries?.find(e => e.cfdi.id === selected.id)?.cfdi;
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
      {entries.map(({ poliza, cfdi, folio, name, temporary, beneficiary }) => <div key={poliza.id + ':' + cfdi.id} className="not-first-of-type:mt-1">
        <p>{name} · {compact ? <button type="button" aria-haspopup="dialog" aria-label={'Ver CFDI ' + folio}
          className="font-medium text-blue-800 underline underline-offset-2" onClick={() => select({ id: cfdi.id, tab: 'FACTURA' })}>
          CFDI {folio}</button> : 'CFDI ' + folio}</p>
        {beneficiary && beneficiary !== name && <p>Beneficiario en póliza · {beneficiary}</p>}
        {temporary && <p className="text-amber-900">{compact ? 'Sin clasificar · 999-99-999' :
          'Partida en 999-99-999. Solicita a Contabilidad revisar la clasificación.'}</p>}
        {compact ? <button type="button" aria-haspopup="dialog"
          onClick={() => select({ id: cfdi.id, tab: 'POLIZA' })}
          className="min-h-8 font-semibold text-blue-800 underline underline-offset-2">Revisar {poliza.tipo}-{poliza.folio}</button>
          : <Link to="/polizas" search={linkedPolizaSearch(poliza)}
          className="font-semibold text-blue-800 underline underline-offset-2">Revisar {poliza.tipo}-{poliza.folio}</Link>}
      </div>)}
    </div>}
    {preview && <Suspense fallback={<p role="status">Abriendo comprobante…</p>}>
      <Visor cfdi={preview} bankTab={selected?.tab} isReadOnlyClient onClose={() => select(undefined)} />
    </Suspense>}
  </div>;
}

export function revisarDuplicado(estado: ReturnType<typeof usePolizaBancaria>) {
  const { line } = estado;
  const { acknowledged, acknowledge } = estado;
  const evidence = estado.evidence;
  const entries = line && evidence?.entries.get(line.id);
  const needsReview = !!(entries?.length || evidence?.failed);
  const reviewKey = JSON.stringify([line?.id, entries?.map(e => [e.poliza.id, e.cfdi.uuid, e.folio, e.temporary]), evidence?.failed]);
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
