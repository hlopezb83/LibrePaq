import { Link } from '@tanstack/react-router';
import { ArrowRight, CheckCircle2, Scale } from 'lucide-react';
import { AlertBanner, getButtonClasses } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { ThreeWayTieoutResult } from '../../shared/engine/three-way-tieout.engine';
import type { Company } from '../../shared/types';
import { c17, c179, c211, c60, c90 } from '../../components/ui/cls';

interface DashboardTieoutDetailProps {
  tieout: ThreeWayTieoutResult;
  hasTieoutActivity: boolean;
  company?: Pick<Company, 'regimenFiscal' | 'rfc'>;
}

export function DashboardTieoutDetail({ tieout, hasTieoutActivity, company }: DashboardTieoutDetailProps) {
  const isPmAccrual = company
    ? (company.regimenFiscal || '601').slice(0, 3) !== '626' && (company.rfc || '').trim().length !== 13
    : false;
  return (
    <div id="dashboard-tieout-detail" className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className={c179}>
          <div className={c211}>
            {isPmAccrual ? '1. SAT ADD (Devengado I/E · Flujo IVA)' : '1. SAT ADD (Flujo PUE + REP)'}
          </div>
          <div className={c60}>
            <span className={c90}>
              {isPmAccrual ? 'Ingresos devengados netos:' : 'Ingresos cobrados netos:'}
            </span>
            <span className={c17}>{formatCurrency(tieout.satAdd.ingresosNetos)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>
              {isPmAccrual ? 'Gastos devengados netos:' : 'Gastos pagados netos:'}
            </span>
            <span className={c17}>{formatCurrency(tieout.satAdd.gastosNetos)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>IVA Trasladado ADD:</span>
            <span className={c17}>{formatCurrency(tieout.satAdd.ivaTrasladado)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>IVA Acreditable ADD:</span>
            <span className={c17}>{formatCurrency(tieout.satAdd.ivaAcreditable)}</span>
          </div>
        </div>

        <div className={c179}>
          <div className={c211}>
            2. Contabilidad (Libros)
          </div>
          <div className={c60}>
            <span className={c90}>Ingresos (401/402):</span>
            <span className={c17}>{formatCurrency(tieout.contabilidad.ingresos401_402)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>Costos y Gastos (501/601):</span>
            <span className={c17}>{formatCurrency(tieout.contabilidad.gastos501_601)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>IVA Cobrado (208):</span>
            <span className={c17}>{formatCurrency(tieout.contabilidad.ivaCobrado208)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>IVA Pagado (118):</span>
            <span className={c17}>{formatCurrency(tieout.contabilidad.ivaPagado118)}</span>
          </div>
          <div className="flex justify-between gap-2 min-w-0 pt-1 border-t border-slate-100">
            <span className={c90}>Flujo Bancos (102 Neto):</span>
            <span className="font-mono font-bold tabular-nums text-blue-900 shrink-0">{formatCurrency(tieout.contabilidad.bancos102Neto)}</span>
          </div>
        </div>

        <div className={c179}>
          <div className={c211}>
            3. DIOT ({tieout.diot.suppliersCount} proveedores)
          </div>
          <div className={c60}>
            <span className={c90}>Actos pagados totales:</span>
            <span className={c17}>{formatCurrency(tieout.diot.actosPagadosTotal)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>Actos gravados 16%/8%:</span>
            <span className={c17}>{formatCurrency(tieout.diot.actosGravados16y8)}</span>
          </div>
          <div className={c60}>
            <span className={c90}>IVA Acreditable DIOT:</span>
            <span className={c17}>{formatCurrency(tieout.diot.ivaAcreditablePagado)}</span>
          </div>
          <div className="flex justify-between gap-2 min-w-0 pt-1 border-t border-slate-100">
            <span className={c90}>Dif. IVA Libros vs DIOT:</span>
            <span className={c17}>{formatCurrency(tieout.deltas.deltaIvaAcreditableDiot)}</span>
          </div>
        </div>
      </div>

      {tieout.causes.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-bold text-slate-800">Causas por revisar detectadas:</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {tieout.causes.map((cause) => (
              <AlertBanner
                key={cause.code}
                tone={cause.severity === 'HIGH' ? 'danger' : 'warning'}
                liveMode="none"
                title={cause.title}
                action={
                  <Link
                    to={cause.targetRoute}
                    search={
                      cause.targetRoute === '/fiscal-bancos'
                        ? { tab: 'DIOT' }
                        : undefined
                    }
                    className={getButtonClasses('secondary', 'sm')}
                  >
                    <span>Revisar</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </Link>
                }
              >
                <span className="block text-[11px] opacity-90">{cause.detail}</span>
              </AlertBanner>
            ))}
          </div>
        </div>
      ) : !hasTieoutActivity ? (
        <AlertBanner tone="info" icon={<Scale className="w-4 h-4" aria-hidden="true" />}>
          Sin movimientos fiscales ni contables registrados en este periodo.
        </AlertBanner>
      ) : (
        <AlertBanner tone="success" icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}>
          Sin discrepancias entre SAT ADD, Contabilidad y DIOT para el periodo activo.
        </AlertBanner>
      )}
    </div>
  );
}
