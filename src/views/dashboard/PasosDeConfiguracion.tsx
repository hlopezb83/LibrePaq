import { Link } from '@tanstack/react-router';
import { ArrowRight, BookOpen, CheckCircle2, CloudDownload, FileSpreadsheet, FileText, Sparkles } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { usePrimerosPasos } from './DashboardOnboardingBanner';

export function PasosDeConfiguracion(estado: NonNullable<ReturnType<typeof usePrimerosPasos>>) {
  const {
    accountsCount, pendingCfdisCount, isWriteSuppressed, step2Done, focusRing
  } = estado;
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Paso 1: Catálogo y Saldos */}
        <Link
          to="/cuentas"
          className={`p-4 rounded-xl bg-emerald-50/40 hover:bg-emerald-50/70 border border-emerald-200 hover:border-emerald-400 transition group text-left block ${focusRing}`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="w-7 h-7 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center justify-center font-bold text-xs">
              1
            </span>
            <StatusBadge
              tone="emerald"
              icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
            >
              Listo
            </StatusBadge>
          </div>
          <div className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-emerald-900 transition flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>Catálogo SAT y Saldos</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
            Catálogo Anexo 24 activado con {accountsCount} cuentas. Puedes importar tu catálogo
            desde Excel o CONTPAQi®.
          </p>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 mt-2.5 group-hover:underline">
            Revisar Catálogo <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </span>
        </Link>

        {/* Paso 2: Bóveda Digital ADD & Descarga SAT */}
        <Link
          to="/add"
          search={isWriteSuppressed ? undefined : { sat: 'open' }}
          className={`p-4 rounded-xl transition group text-left block ${focusRing} ${
            step2Done
              ? 'bg-emerald-50/40 hover:bg-emerald-50/70 border border-emerald-200 hover:border-emerald-400'
              : 'bg-blue-50/50 hover:bg-blue-50/80 border border-blue-300 hover:border-blue-500 shadow-2xs'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span
              className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs ${
                step2Done
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : 'bg-blue-700 text-white shadow-2xs'
              }`}
            >
              2
            </span>
            {step2Done ? (
              <StatusBadge
                tone="emerald"
                icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
              >
                Listo
              </StatusBadge>
            ) : (
              <StatusBadge
                tone="blue"
                icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
              >
                {isWriteSuppressed ? 'Consulta' : 'Recomendado'}
              </StatusBadge>
            )}
          </div>
          <div className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-blue-800 transition flex items-center gap-1.5">
            <CloudDownload className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
            <span>
              {isWriteSuppressed
                ? 'Bóveda Digital ADD (CFDI 4.0)'
                : 'Descargar del SAT con e.firma'}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
            {step2Done
              ? `Tienes ${pendingCfdisCount} comprobante(s) XML listos en Bóveda ADD para contabilizar.`
              : isWriteSuppressed
              ? 'Consulta los comprobantes XML registrados en Bóveda ADD y su validación Art. 69-B.'
              : 'Descarga oficial con tu FIEL o arrastra tus XMLs. Clasificación automática en Bóveda ADD y validación 69-B.'}
          </p>
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-semibold mt-2.5 group-hover:underline ${
              step2Done ? 'text-emerald-800' : 'text-blue-700'
            }`}
          >
            {step2Done || isWriteSuppressed ? 'Revisar Bóveda ADD' : 'Conectar e.firma y Descargar'}{' '}
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </span>
        </Link>

        {/* Paso 3: Pólizas Contables */}
        <Link
          to="/polizas"
          className={`p-4 rounded-xl transition group text-left block ${focusRing} ${
            step2Done
              ? 'bg-blue-50/50 hover:bg-blue-50/80 border border-blue-300 hover:border-blue-500 shadow-2xs'
              : 'bg-slate-50/70 hover:bg-slate-100/80 border border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span
              className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs ${
                step2Done
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'bg-amber-100 text-amber-800 border border-amber-300'
              }`}
            >
              3
            </span>
            {step2Done ? (
              <StatusBadge
                tone="blue"
                icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
              >
                Recomendado
              </StatusBadge>
            ) : (
              <StatusBadge tone="slate">En espera de XMLs</StatusBadge>
            )}
          </div>
          <div className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-blue-800 transition flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
            <span>Pólizas Automáticas</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
            Genera asientos contables con partida doble cuadrada (Cargos = Abonos) asociando el
            UUID de cada factura.
          </p>
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-semibold mt-2.5 group-hover:underline ${
              step2Done ? 'text-blue-700' : 'text-slate-700'
            }`}
          >
            Explorar Pólizas <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </span>
        </Link>

        {/* Paso 4: Balanza y Reportes SAT */}
        <Link
          to="/reportes"
          className={`p-4 rounded-xl bg-slate-50/70 hover:bg-slate-100/80 border border-slate-200 hover:border-slate-300 transition group text-left block ${focusRing}`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="w-7 h-7 rounded-xl bg-purple-50 text-purple-800 border border-purple-200 flex items-center justify-center font-bold text-xs">
              4
            </span>
            <StatusBadge tone="slate">Cierre de Mes</StatusBadge>
          </div>
          <div className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-blue-800 transition flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-purple-700 shrink-0" aria-hidden="true" />
            <span>Balanza XML y Día 17</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
            Descarga tu Balanza Anexo 24 validada para el SAT y calcula tus impuestos
            provisionales de ISR e IVA.
          </p>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 mt-2.5 group-hover:underline">
            Ver Balanza y Reportes <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </span>
        </Link>
      </div>
    </>
  );
}
