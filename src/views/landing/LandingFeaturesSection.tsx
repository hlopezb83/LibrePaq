import {
  Calculator,
  CheckCircle2,
  FileCode2,
  FolderTree,
  Landmark,
  Lock,
  Scale,
  UserCheck
} from 'lucide-react';
import { StatusBadge } from '../../components/ui';

export function LandingFeaturesSection() {
  return (
    <section id="caracteristicas" className="scroll-mt-16 py-14 sm:py-20 lg:py-24 bg-slate-50/70 border-t border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16">
          <StatusBadge tone="blue" className="px-3.5 py-1.5 text-xs font-mono font-bold uppercase tracking-widest">
            Cumplimiento Fiscal 100% SAT
          </StatusBadge>
          <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold text-slate-900 text-balance">
            Todo lo que Necesita un Despacho, Empresa o RESICO en México
          </h2>
          <p className="mt-4 text-base text-slate-600 text-pretty">
            La misma potencia contable y fiscal que exiges para tus cierres mensuales y anuales, ahora rápida y accesible desde cualquier computadora.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {/* Card 1 */}
          <div id="mod-polizas" className="scroll-mt-24 p-7 rounded-2xl bg-white border border-slate-200/90 hover:border-blue-500/50 hover:shadow-lg transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] group shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 mb-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105 transition-transform duration-150 ease-[var(--ease-out)]">
              <Scale className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Pólizas y Balanza Siempre Cuadradas</h3>
            <p className="text-sm text-slate-600 leading-relaxed text-pretty">
              Olvídate de buscar diferencias de centavos antes de enviar la Balanza al SAT.
              El sistema verifica al instante que Cargos = Abonos en cada póliza de Ingresos, Egresos, Diario y Cierre.
            </p>
          </div>

          {/* Card 2 */}
          <div id="mod-boveda" className="scroll-mt-24 p-7 rounded-2xl bg-white border border-slate-200/90 hover:border-emerald-500/50 hover:shadow-lg transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] group shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 mb-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105 transition-transform duration-150 ease-[var(--ease-out)]">
              <FileCode2 className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Bóveda CFDI 4.0 & ADD en la Nube</h3>
            <p className="text-sm text-slate-600 leading-relaxed text-pretty">
              Sube tus facturas XML o paquetes ZIP en segundos sin que el visor se trabe. LibrePaq lee RFCs, IVA y retenciones (RESICO 1.25%, Honorarios 10%, Arrendamiento)
              y arma la póliza cuadrada al instante.
            </p>
          </div>

          {/* Card 3 */}
          <div id="mod-catalogo" className="scroll-mt-24 p-7 rounded-2xl bg-white border border-slate-200/90 hover:border-cyan-500/50 hover:shadow-lg transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] group shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-cyan-50 border border-cyan-200 flex items-center justify-center text-cyan-600 mb-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105 transition-transform duration-150 ease-[var(--ease-out)]">
              <FolderTree className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Catálogo SAT Anexo 24</h3>
            <p className="text-sm text-slate-600 leading-relaxed text-pretty">
              Árbol contable de hasta 5 niveles con códigos agrupadores oficiales del SAT preconfigurados.
              Navegación ultra rápida con teclado (flechas, F2, Insert) y validación de acumulación vs. afectables.
            </p>
          </div>

          {/* Card 4 */}
          <div id="mod-bancos" className="scroll-mt-24 p-7 rounded-2xl bg-white border border-slate-200/90 hover:border-blue-500/50 hover:shadow-lg transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] group shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 mb-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105 transition-transform duration-150 ease-[var(--ease-out)]">
              <Landmark className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Conciliación Bancaria & DIOT</h3>
            <p className="text-sm text-slate-600 leading-relaxed text-pretty">
              Sube el estado de cuenta descargado de tu banco (BBVA, Banorte, Santander, Banamex en PDF o CSV) para conciliar movimientos
              y genera el archivo oficial de la DIOT con IVA efectivamente pagado.
            </p>
          </div>

          {/* Card 5 */}
          <div id="mod-activos" className="scroll-mt-24 p-7 rounded-2xl bg-white border border-slate-200/90 hover:border-amber-500/50 hover:shadow-lg transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] group shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 mb-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105 transition-transform duration-150 ease-[var(--ease-out)]">
              <Calculator className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Activos Fijos e INPC Fiscal</h3>
            <p className="text-sm text-slate-600 leading-relaxed text-pretty">
              Depreciación contable y fiscal automatizada según el Art. 31 de la LISR.
              Aplica los factores de actualización con la tabla oficial de INPC publicada en el DOF.
            </p>
          </div>

          {/* Card 6 */}
          <div id="mod-cierre" className="scroll-mt-24 p-7 rounded-2xl bg-white border border-slate-200/90 hover:border-purple-500/50 hover:shadow-lg transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] group shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600 mb-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105 transition-transform duration-150 ease-[var(--ease-out)]">
              <Lock className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">Candados y Cierre P13 (M13)</h3>
            <p className="text-sm text-slate-600 leading-relaxed text-pretty">
              Cierre de periodos P01 a P12 y Póliza de Ajuste de Cierre P13 (M13).
              Bloqueo estricto contra modificaciones accidentales en meses ya declarados ante el SAT.
            </p>
          </div>
        </div>

        {/* Módulo Extra Incluido: Declaración Anual Personas Físicas Asalariadas (605) */}
        <div
          id="mod-anual-605"
          className="scroll-mt-24 mt-8 p-6 sm:p-7 rounded-2xl bg-white border border-slate-200 shadow-xs"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="max-w-xl">
              <div className="flex flex-wrap items-center gap-2 mb-2.5">
                <span className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
                  <UserCheck className="w-5 h-5" aria-hidden="true" />
                </span>
                <StatusBadge tone="slate" shape="tag" className="px-2.5 py-0.5 text-[11px] font-mono font-bold uppercase tracking-wider">
                  MÓDULO EXTRA INCLUIDO · SUELDOS Y SALARIOS (605)
                </StatusBadge>
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-slate-900 text-balance">
                Declaración Anual para Personas Físicas Asalariadas
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed text-pretty">
                ¿También asesoras a clientes con Sueldos y Salarios o preparas tu propia anual? Al elegir el Régimen 605, LibrePaq oculta pólizas y catálogos para enfocarse en nóminas, deducciones personales y cálculo de ISR anual.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 lg:max-w-xl w-full text-xs text-slate-700">
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Nóminas con e.firma:</strong> gravado, exento e ISR retenido por patrón.</span>
              </div>
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Deducciones D01–D10:</strong> tope Art. 151 LISR e intereses reales (D05).</span>
              </div>
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Tarifa Art. 152 LISR:</strong> Saldo a Favor o a Cargo y alerta 2+ patrones.</span>
              </div>
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Papel de trabajo en Excel:</strong> listo para revisar o presentar ante el SAT.</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
