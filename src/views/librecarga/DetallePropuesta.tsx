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
        <select className={input + ' erp-select-standalone'} value={supplier?.id ?? ''} disabled={loading || !suppliers.length}
          onChange={e => { setDraft(e.target.value); select(''); }}>
          <option value=''>{loading ? 'Consultando proveedores…' : 'Seleccionar tercero'}</option>
          {suppliers.map(t => (
            <option key={t.id} value={t.id}>
              {t.nombre} · {t.pais} · {t.idFiscal} · {t.cuentaContrapartidaCode}
            </option>
          ))}
        </select>
      </label>
      {error ? <p role='alert' className='text-xs text-red-800'>{message(error)}</p>
        : !loading && !suppliers.length
        ? <p role='status' className='text-xs text-slate-600'>Completa el país, la identificación fiscal y el auxiliar de pasivo del proveedor en Terceros.</p>
        : <p className='text-xs text-slate-600'>Coteja proveedor, folio, fecha, moneda e importe con el PDF original antes de aprobar.</p>}
      {supplier && !loading && !error && (
        <div className='space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700'>
          <p>{supplier.nombre} · {supplier.pais} · ID fiscal <span className='font-mono'>{supplier.idFiscal}</span></p>
          <p>Si algún dato difiere, corrige el catálogo o solicita la corrección en LibreCarga antes de continuar.</p>
          <label className='flex items-start gap-2'>
            <input type='checkbox' checked={value === supplier.id} className='mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700'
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
  const hasTech = !!(data.uuid || data.relatedUuid || data.support || data.bankId || p.poliza_id || p.previous_poliza_id);
  return (
    <div className='space-y-3 text-xs'>
      <dl className='grid gap-x-6 gap-y-2 sm:grid-cols-2'>
        <div><dt className='font-medium text-slate-500'>Estado</dt><dd className='text-slate-900'>{statuses[p.status]} · versión {p.version}</dd></div>
        <div><dt className='font-medium text-slate-500'>Importe de origen</dt><dd className='font-mono tabular-nums text-slate-900'>{money(data.amount, data.currency)} · TC {data.rate ?? 'sin informar'}</dd></div>
        <div><dt className='font-medium text-slate-500'>Referencia de LibreCarga</dt><dd className='break-all font-mono text-slate-700'>{p.source}</dd></div>
        <div><dt className='font-medium text-slate-500'>Fecha de origen</dt><dd className='font-mono tabular-nums text-slate-900'>{data.date}</dd></div>
        {data.reclassifiedOn && <div><dt className='font-medium text-slate-500'>Fecha de desvinculación</dt><dd className='font-mono tabular-nums'>{data.reclassifiedOn}</dd></div>}
        {data.state === 'cancelled' && <div><dt className='font-medium text-slate-500'>Baja</dt><dd className='font-mono tabular-nums'>{data.cancelledOn || 'Fecha por confirmar'}</dd></div>}
        {data.paymentOn && <div><dt className='font-medium text-slate-500'>Fecha del pago</dt><dd className='font-mono tabular-nums'>{data.paymentOn}</dd></div>}
        {data.rfc && <div><dt className='font-medium text-slate-500'>RFC de la contraparte</dt><dd className='font-mono text-slate-900'>{data.rfc}</dd></div>}
        {!!data.costCoverage?.length && <CoberturaPrevia company={company.id} event={p.id} coverage={data.costCoverage} />}
        {data.invoiceReview && <div><dt className='font-medium text-slate-500'>Fin del servicio y captura</dt><dd className='font-mono tabular-nums'>{data.invoiceReview.serviceEnd} · {data.invoiceReview.capturedOn}</dd><dd className='text-slate-600'>{data.invoiceReview.documentState==='supported'?'PDF registrado en origen':'Falta PDF en origen'} · revisión {data.invoiceReview.version}</dd></div>}
        {data.bankEvidence?.map(x=><div key={x.allocation}><dt className='font-medium text-slate-500'>Aplicación bancaria · {x.date}</dt><dd className='break-all font-mono tabular-nums'>{x.amount.toFixed(2)} {x.currency} · {x.line}</dd></div>)}
        {data.foreign && (p.kind === 'purchase' || p.kind === 'purchase_credit') && <div>
          <dt className='font-medium text-slate-500'>Folio del proveedor</dt><dd className='break-all font-mono'>{data.reference?.trim() && data.reference.trim().toUpperCase() !== p.source.toUpperCase() ? data.reference : 'Sin folio identificado. Revísalo en LibreCarga.'}</dd>
          <dt className='mt-1 font-medium text-slate-500'>PDF de origen</dt><dd>{sourceDigest(data.support) ? <LibreCargaPdfButton company={company.id} source={{ event: p.id, support: data.support! }} reference={data.reference} /> : 'Pendiente de respaldo PDF verificado en LibreCarga.'}</dd>
        </div>}
      </dl>
      {hasTech && <details open className='rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs'>
        <summary className='cursor-pointer font-semibold text-slate-700'>Detalles técnicos de conexión</summary>
        <dl className='mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2'>
          {data.uuid && <div><dt className='font-medium text-slate-500'>UUID fiscal</dt><dd className='break-all font-mono text-[11px] text-slate-700'>{data.uuid}</dd></div>}
          {data.relatedUuid && <div><dt className='font-medium text-slate-500'>Factura relacionada</dt><dd className='break-all font-mono text-[11px] text-slate-700'>{data.relatedUuid}</dd></div>}
          {data.bankId && <div><dt className='font-medium text-slate-500'>Cuenta de origen</dt><dd className='font-mono text-[11px] text-slate-700'>{data.bankId}</dd></div>}
          {data.support && !data.foreign && <div><dt className='font-medium text-slate-500'>Soporte de origen</dt><dd className='break-all font-mono text-[11px] text-slate-700'>{data.support}</dd></div>}
          {p.poliza_id && <div><dt className='font-medium text-slate-500'>{data.state === 'cancelled' && p.status === 'approved' ? 'Reversión registrada' : 'Póliza registrada'}</dt><dd className='font-mono text-[11px] text-slate-700'>{p.poliza_id}</dd></div>}
          {p.previous_poliza_id && <div><dt className='font-medium text-slate-500'>{p.status === 'approved' ? 'Póliza revertida' : 'Póliza por revertir'}</dt><dd className='font-mono text-[11px] text-slate-700'>{p.previous_poliza_id}</dd></div>}
        </dl>
      </details>}
    </div>
  );
}

export function Relaciones({ p, reasonId, blockHint }: { p: Proposal; reasonId?: string; blockHint?: string }) {
  const data = p.data;
  const reason = p.reason || data.issue;
  return (
    <>
      {p.status === 'blocked' ? (
        <div id={reasonId} role='status' className='space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950'>
          <p className='font-semibold'>{reason || 'Propuesta bloqueada en el origen.'}</p>
          {blockHint && <p>{blockHint}</p>}
        </div>
      ) : reason && <p role='status' className='text-xs text-slate-600'>{reason}</p>}
      {data.category === 'banco_sin_aplicacion' && (
        <p className='text-xs text-slate-600'>
          Cartola por identificar. El movimiento se registra en bancos y en la cuenta de{' '}
          {p.kind === 'receipt' ? 'cobros' : 'pagos'}{' '}
          sin aplicación. La cartera y el IVA se revisan cuando se identifique la operación. Para una
          reclasificación, elige la fecha en que se desvinculó la aplicación.
        </p>
      )}
      {p.kind === 'commission_payment' && data.support?.startsWith('bank:') && data.state === 'active' && (
        <p className='text-xs text-slate-600'>Aprueba primero el cargo bancario {data.reference}. Esta póliza aplica el pago a la comisión sin volver a descontarlo del banco.</p>
      )}
      {!!data.allocations?.length && (
        <details className='rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs'>
          <summary className='cursor-pointer font-semibold text-slate-700'>Distribución por embarque ({data.allocations.length})</summary>
          <ul className='mt-1.5 space-y-1 text-slate-700'>
            {data.allocations.map((a, i) => (
              <li key={i} className='font-mono tabular-nums'>
                {a.reference} · {a.mode} · {money(a.amount, data.currency)}
                {a.thirdParty ? ' · por cuenta de terceros' : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!data.applications?.length && (
        <details className='rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs'>
          <summary className='cursor-pointer font-semibold text-slate-700'>Aplicaciones ({data.applications.length})</summary>
          <ul className='mt-1.5 space-y-1 text-slate-700'>
            {data.applications.map((a, i) => (
              <li key={i} className='break-all font-mono tabular-nums'>
                {a.uuid || a.id} · {money(a.applied, a.currency)} · TC {a.rate ?? 'pendiente'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
