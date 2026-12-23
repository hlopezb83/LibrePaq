import { useState } from 'react';
import { CoberturaPrevia } from './CoberturaPrevia';
import { LibreCargaPdfButton } from '../../components/LibreCargaPdfButton';
import { sourceDigest } from '../../lib/librecarga/huellaPdf';
import type { Company, ThirdPartyRecord } from '../../shared/types';
import type { Proposal } from '../../lib/librecarga/types';
import { input, message, money, statuses } from './comun';

export function ProveedorExtranjero({ suppliers, loading, error, value, select }: {
  suppliers: ThirdPartyRecord[]; loading: boolean; error: unknown; value?: string; select: (id: string) => void;
}) {
  // La revisión sólo recibe un tercero después del cotejo. Cambiarlo invalida el cálculo anterior.
  const [draft, setDraft] = useState<string>();
  const chosen = draft ?? value ?? '';
  const supplier = suppliers.find(t => t.id === chosen);
  return (
    <div className='space-y-1'>
      <label className='block'>
        Proveedor extranjero del catálogo
        <select className={input} value={supplier?.id ?? ''} disabled={loading || !suppliers.length}
          onChange={e => { setDraft(e.target.value); select(''); }}>
          <option value=''>{loading ? 'Consultando proveedores…' : 'Seleccionar tercero'}</option>
          {suppliers.map(t => (
            <option key={t.id} value={t.id}>
              {t.nombre} · {t.pais} · {t.idFiscal} · {t.cuentaContrapartidaCode}
            </option>
          ))}
        </select>
      </label>
      {error ? <p role='alert'>{message(error)}</p>
        : !loading && !suppliers.length
        ? <p role='status'>Completa el país, la identificación fiscal y el auxiliar de pasivo del proveedor en Terceros.</p>
        : <p className='text-sm'>Coteja proveedor, folio, fecha, moneda e importe con el PDF original antes de aprobar.</p>}
      {supplier && !loading && !error && (
        <div className='space-y-2 rounded-lg border p-3 text-sm'>
          <p>{supplier.nombre} · {supplier.pais} · ID fiscal {supplier.idFiscal}</p>
          <p>Si algún dato difiere, corrige el catálogo o solicita la corrección en LibreCarga antes de continuar.</p>
          <label className='flex items-start gap-2'>
            <input type='checkbox' checked={value === supplier.id} className='mt-1'
              onChange={e => select(e.target.checked ? supplier.id : '')} />
            Cotejé el proveedor, folio, fecha, moneda e importe con el PDF original
          </label>
        </div>
      )}
    </div>
  );
}

export function DetallePropuesta({ p, company }: { p: Proposal; company: Company }) {
  const data = p.data;
  return (
    <>
      <dl className='grid gap-x-6 gap-y-2 sm:grid-cols-2'>
        <div>
          <dt>Estado</dt>
          <dd>{statuses[p.status]} · versión {p.version}</dd>
        </div>
        <div>
          <dt>Importe de origen</dt>
          <dd>{money(data.amount, data.currency)} · TC {data.rate ?? 'sin informar'}</dd>
        </div>
        <div>
          <dt>Referencia de LibreCarga</dt>
          <dd className='break-all'>{p.source}</dd>
        </div>
        <div>
          <dt>Fecha de origen</dt>
          <dd>{data.date}</dd>
        </div>
        {data.reclassifiedOn && <div><dt>Fecha de desvinculación</dt><dd>{data.reclassifiedOn}</dd></div>}
        {data.state === 'cancelled' && <div><dt>Baja</dt><dd>{data.cancelledOn || 'Fecha por confirmar'}</dd></div>}
        {data.paymentOn && <div><dt>Fecha del pago</dt><dd>{data.paymentOn}</dd></div>}
        {data.uuid && (
          <div>
            <dt>UUID fiscal</dt>
            <dd className='break-all'>{data.uuid}</dd>
          </div>
        )}
        {data.relatedUuid && (
          <div>
            <dt>Factura relacionada</dt>
            <dd className='break-all'>{data.relatedUuid}</dd>
          </div>
        )}
        {data.rfc && (
          <div>
            <dt>RFC de la contraparte</dt>
            <dd>{data.rfc}</dd>
          </div>
        )}
        {!!data.costCoverage?.length && <CoberturaPrevia company={company.id} event={p.id} coverage={data.costCoverage} />}
        {data.invoiceReview && <div>
          <dt>Fin del servicio y captura</dt>
          <dd>{data.invoiceReview.serviceEnd} · {data.invoiceReview.capturedOn}</dd>
          <dd>{data.invoiceReview.documentState==='supported'?'PDF registrado en origen':'Falta PDF en origen'} · revisión {data.invoiceReview.version}</dd>
        </div>}
        {data.bankEvidence?.map(x=><div key={x.allocation}>
          <dt>Aplicación bancaria · {x.date}</dt>
          <dd className='break-all'>{x.amount.toFixed(2)} {x.currency} · {x.line}</dd>
        </div>)}
        {data.bankId && (
          <div>
            <dt>Cuenta de origen</dt>
            <dd>{data.bankId}</dd>
          </div>
        )}
        {data.foreign && (p.kind === 'purchase' || p.kind === 'purchase_credit') && (
          <div>
            <dt>Folio del proveedor</dt>
            <dd className='break-all'>
              {data.reference?.trim() && data.reference.trim().toUpperCase() !== p.source.toUpperCase()
                ? data.reference : 'Sin folio identificado. Revísalo en LibreCarga.'}
            </dd>
            <dt>PDF de origen</dt>
            <dd>
              {sourceDigest(data.support)
                ? (
                  <LibreCargaPdfButton
                    company={company.id}
                    source={{ event: p.id, support: data.support! }}
                    reference={data.reference}
                  />
                )
                : 'Pendiente de respaldo PDF verificado en LibreCarga.'}
            </dd>
          </div>
        )}
        {data.support && !data.foreign && (
          <div>
            <dt>Soporte de origen</dt>
            <dd className='break-all'>{data.support}</dd>
          </div>
        )}
        {p.poliza_id && (
          <div>
            <dt>{data.state === 'cancelled' && p.status === 'approved' ? 'Reversión registrada' : 'Póliza registrada'}</dt>
            <dd>{p.poliza_id}</dd>
          </div>
        )}
        {p.previous_poliza_id && (
          <div>
            <dt>{p.status === 'approved' ? 'Póliza revertida' : 'Póliza por revertir'}</dt>
            <dd>{p.previous_poliza_id}</dd>
          </div>
        )}
      </dl>
    </>
  );
}

export function Relaciones({ p, reasonId, blockHint }: { p: Proposal; reasonId?: string; blockHint?: string }) {
  const data = p.data;
  const reason = p.reason || data.issue;
  return (
    <>
      {p.status === 'blocked' ? (
        <div id={reasonId} role='status' className='space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950'>
          <p className='font-semibold'>{reason || 'Propuesta bloqueada en el origen.'}</p>
          {blockHint && <p>{blockHint}</p>}
        </div>
      ) : reason && <p role='status'>{reason}</p>}
      {data.category === 'banco_sin_aplicacion' && (
        <p>
          Cartola por identificar. El movimiento se registra en bancos y en la cuenta de{' '}
          {p.kind === 'receipt' ? 'cobros' : 'pagos'}{' '}
          sin aplicación. La cartera y el IVA se revisan cuando se identifique la operación. Para una
          reclasificación, elige la fecha en que se desvinculó la aplicación.
        </p>
      )}
      {p.kind === 'commission_payment' && data.support?.startsWith('bank:') && data.state === 'active' && (
        <p>Aprueba primero el cargo bancario {data.reference}. Esta póliza aplica el pago a la comisión sin volver a descontarlo del banco.</p>
      )}
      {!!data.allocations?.length && (
        <details>
          <summary>Distribución por embarque ({data.allocations.length})</summary>
          <ul>
            {data.allocations.map((a, i) => (
              <li key={i}>
                {a.reference} · {a.mode} · {money(a.amount, data.currency)}
                {a.thirdParty ? ' · por cuenta de terceros' : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!data.applications?.length && (
        <details>
          <summary>Aplicaciones ({data.applications.length})</summary>
          <ul>
            {data.applications.map((a, i) => (
              <li key={i} className='break-all'>
                {a.uuid || a.id} · {money(a.applied, a.currency)} · TC {a.rate ?? 'pendiente'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
