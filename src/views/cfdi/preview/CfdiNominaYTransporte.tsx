import { Truck, Users } from 'lucide-react';
import { StatusBadge } from '../../../components/ui';
import { formatCurrency } from '../../../lib/formatters';
import type { CfdiPreviewNomina } from '../../../shared/cfdi-preview-parser';
import type { CfdiCartaPorte } from '../../../shared/types';
import { c163, c174, c178, c203, c29, c9 } from '../../../components/ui/cls';

export function CfdiComplementoNominaPanel({ nomina }: { nomina: CfdiPreviewNomina }) {
  return (
    <section
      aria-label="Complemento de Nómina Digital 1.2"
      className="border border-indigo-200 rounded-xl bg-indigo-50/40 p-4 space-y-3 text-xs avoid-page-break"
    >
      <div className={c9}>
        <div className="flex items-center gap-2 font-bold text-indigo-950">
          <Users className="w-4 h-4 text-indigo-700 shrink-0" aria-hidden="true" />
          <span>Complemento de Nómina Digital {nomina.version}</span>
        </div>
        <StatusBadge tone="purple" className="font-mono">
          {nomina.tipoNomina === 'E' ? 'Nómina Extraordinaria (E)' : 'Nómina Ordinaria (O)'}
        </StatusBadge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-white p-3 rounded-xl border border-indigo-200 font-mono text-[11px]">
        <div>
          <span className={c178}>Periodo de Pago</span>
          <strong className="text-slate-900">{nomina.fechaInicialPago || 'N/D'} al {nomina.fechaFinalPago || 'N/D'}</strong>
        </div>
        <div>
          <span className={c178}>Fecha Pago / Días</span>
          <strong className={c163}>{nomina.fechaPago || 'N/D'} ({nomina.numDiasPagados} d)</strong>
        </div>
        <div>
          <span className={c178}>Empleado / CURP</span>
          <strong className="text-slate-900 break-all">{nomina.numEmpleado || 'S/N'} • {nomina.curp || 'N/D'}</strong>
        </div>
        <div>
          <span className={c178}>NSS / SDI</span>
          <strong className={c163}>{nomina.numSeguridadSocial || 'N/D'} • {formatCurrency(nomina.salarioDiarioIntegrado)}</strong>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-xs">
        <div className={c174}>
          <span className={c29}>Total Percepciones:</span>
          <strong className="text-emerald-800 tabular-nums">{formatCurrency(nomina.totalPercepciones)}</strong>
        </div>
        <div className={c174}>
          <span className={c29}>Total Deducciones:</span>
          <strong className="text-red-700 tabular-nums">-{formatCurrency(nomina.totalDeducciones)}</strong>
        </div>
        <div className={c174}>
          <span className={c29}>Otros Pagos:</span>
          <strong className={c163}>{formatCurrency(nomina.totalOtrosPagos)}</strong>
        </div>
      </div>

      {(nomina.subsidioEfectivo > 0 || nomina.subsidioCausado > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono text-xs">
          <div className="p-2.5 rounded-lg bg-white border border-indigo-200 flex justify-between">
            <span className={c29}>Subsidio Efectivo (002):</span>
            <strong className="text-blue-700 tabular-nums">{formatCurrency(nomina.subsidioEfectivo)}</strong>
          </div>
          <div className="p-2.5 rounded-lg bg-white border border-indigo-200 flex justify-between">
            <span className={c29}>Subsidio Causado (Nómina 1.2):</span>
            <strong className="text-indigo-800 tabular-nums">{formatCurrency(nomina.subsidioCausado)}</strong>
          </div>
        </div>
      )}

      {(nomina.percepciones?.length || nomina.deducciones?.length || nomina.otrosPagos?.length) ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
          {nomina.percepciones && nomina.percepciones.length > 0 && (
            <div className={c203}>
              <strong className="text-indigo-950 block uppercase">Percepciones</strong>
              {nomina.percepciones.map((p, i) => (
                <div key={i} className="flex justify-between gap-2 font-mono">
                  <span className="font-sans text-slate-700 truncate" title={p.concepto}>{p.tipoPercepcion} · {p.concepto}</span>
                  <span className="text-emerald-800 tabular-nums shrink-0">{formatCurrency(p.importeGravado + p.importeExento)}</span>
                </div>
              ))}
            </div>
          )}
          {nomina.deducciones && nomina.deducciones.length > 0 && (
            <div className={c203}>
              <strong className="text-indigo-950 block uppercase">Deducciones</strong>
              {nomina.deducciones.map((d, i) => (
                <div key={i} className="flex justify-between gap-2 font-mono">
                  <span className="font-sans text-slate-700 truncate" title={d.concepto}>{d.tipoDeduccion} · {d.concepto}</span>
                  <span className="text-red-700 tabular-nums shrink-0">-{formatCurrency(d.importe)}</span>
                </div>
              ))}
            </div>
          )}
          {nomina.otrosPagos && nomina.otrosPagos.length > 0 && (
            <div className={c203}>
              <strong className="text-indigo-950 block uppercase">Otros Pagos</strong>
              {nomina.otrosPagos.map((o, i) => (
                <div key={i} className="flex justify-between gap-2 font-mono">
                  <span className="font-sans text-slate-700 truncate" title={o.concepto}>{o.tipoOtroPago} · {o.concepto}</span>
                  <span className="text-slate-900 tabular-nums shrink-0">{formatCurrency(o.importe)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

export function CfdiComplementoCartaPortePanel({ cartaPorte }: { cartaPorte: CfdiCartaPorte }) {
  return (
    <section
      aria-label="Complemento Carta Porte"
      className="border border-amber-200 rounded-xl bg-amber-50/40 p-4 space-y-2.5 text-xs avoid-page-break"
    >
      <div className={c9}>
        <div className="flex items-center gap-2 font-bold text-amber-950">
          <Truck className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
          <span>Complemento Carta Porte {cartaPorte.version}</span>
        </div>
        <StatusBadge tone={cartaPorte.idCcpValid ? 'emerald' : 'amber'} className="font-mono">
          {cartaPorte.idCcpValid ? 'IdCCP Válido (CCC)' : 'IdCCP sin prefijo CCC'}
        </StatusBadge>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white p-3 rounded-xl border border-amber-200 font-mono text-[11px]">
        <div className="sm:col-span-2">
          <span className={c178}>IdCCP</span>
          <strong className="text-slate-900 break-all">{cartaPorte.idCcp || 'N/D'}</strong>
        </div>
        <div>
          <span className={c178}>Transp. Internac. / Dist. Rec.</span>
          <strong className={c163}>
            {cartaPorte.transpInternac}
            {cartaPorte.totalDistRec !== undefined ? ` • ${cartaPorte.totalDistRec} km` : ''}
          </strong>
        </div>
      </div>
    </section>
  );
}
