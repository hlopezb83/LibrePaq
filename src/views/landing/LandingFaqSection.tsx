import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { StatusBadge } from '../../components/ui';

const FAQ_ITEMS = [
  {
    q: '¿Por qué todos los planes son gratis por tiempo limitado?',
    a: 'Queremos que todos los contadores, despachos, empresas y contribuyentes RESICO de México comprueben de primera mano una alternativa ágil y confiable a CONTPAQi® sin gastar más de $20,000 MXN en licencias ni soporte técnico. Durante este periodo especial de lanzamiento, el acceso a todos los planes (incluyendo Pro y Corporativo) es 100% gratuito.'
  },
  {
    q: '¿Necesito instalar algún programa en mi computadora o pagarle a un técnico?',
    a: 'No, en lo absoluto. No instalas nada ni dependes de una computadora principal prendida en la oficina. Solo entras desde tu navegador web (en tu oficina, tu casa o cualquier laptop) y comienzas a llevar tus empresas de inmediato.'
  },
  {
    q: '¿Puedo descargar y guardar mis respaldos en mi propia computadora?',
    a: 'Sí, tu información siempre es tuya. En cualquier momento y con un solo clic puedes descargar un respaldo completo de tus empresas, pólizas, balanzas, catálogos y archivos XML directamente a tu computadora (en Excel, archivos XML oficiales y archivo de restauración). Tu contabilidad nunca queda atrapada.'
  },
  {
    q: '¿LibrePaq Pro genera el archivo XML oficial para enviar la Balanza al SAT?',
    a: 'Sí, totalmente. LibrePaq Pro genera la Balanza de Comprobación (mensual y cierre anual mes 13), el Catálogo de Cuentas y Pólizas en el formato XML oficial del Anexo 24 vigente, listo para subirse al Buzón Tributario del SAT.'
  },
  {
    q: '¿Puedo migrar mi catálogo de cuentas y saldos desde CONTPAQi® o Anexo 24?',
    a: 'Por supuesto. Puedes importar tu catálogo agrupador y saldos iniciales en menos de 1 minuto desde CSV, Excel, CT.xml / BN.xml Anexo 24 y catálogo TXT CONTPAQi®, o dar de alta tu empresa en segundos cargando tus XML CFDI 4.0.'
  },
  {
    q: '¿Funciona en cualquier computadora Windows, Mac o tablet?',
    a: 'Sí. Funciona al instante en Google Chrome, Microsoft Edge o Safari desde cualquier PC con Windows, Mac o iPad, sin pagar licencias adicionales por cada computadora donde entres.'
  },
  {
    q: '¿Cómo garantizan que mis pólizas y mi Balanza nunca tengan diferencias de centavos?',
    a: 'El sistema revisa cada cargo y cada abono exactamente al centavo en tiempo real y no permite guardar una póliza descuadrada. Así tus auxiliares, Estados Financieros y Balanza de Comprobación del SAT cuadran siempre al 100%.'
  },
  {
    q: '¿Es seguro usar mi e.firma (.cer y .key) para descargas ante el SAT?',
    a: 'Sí. Tus archivos de e.firma (.cer y .key) se procesan mediante canales cifrados exclusivamente para consultar y descargar tus CFDI oficiales ante el SAT. LibrePaq Pro nunca almacena contraseñas de clave privada en texto plano ni comparte tus certificados.'
  },
  {
    q: '¿Sirve también como extra para Personas Físicas con Sueldos y Salarios (Régimen 605)?',
    a: 'Sí. Aunque LibrePaq Pro está diseñado para empresas, despachos y RESICO, incluye un modo simplificado automático para Personas Físicas (605): descarga nóminas y deducciones D01–D10 con e.firma, calcula tu ISR anual (Art. 151 y 152 LISR) y exporta tu papel de trabajo en Excel.'
  },
  {
    q: '¿Qué pasará con mis datos y tarifas al terminar la promoción de lanzamiento?',
    a: 'Tu contabilidad siempre seguirá siendo tuya. Notificaremos con al menos 30 días de aviso previo antes de cualquier ajuste de tarifas, mantendremos la opción inicial gratuita para despachos pequeños y siempre tendrás exportación completa en 1 clic a Excel y archivos XML.'
  }
];

export function LandingFaqSection() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const panelRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const cleanups: Array<() => void> = [];
    panelRefs.current.forEach((el, idx) => {
      if (!el) return;
      const onBeforeMatch = () => setOpenFaq(idx);
      el.addEventListener('beforematch', onBeforeMatch);
      cleanups.push(() => el.removeEventListener('beforematch', onBeforeMatch));
    });
    return () => cleanups.forEach((fn) => fn());
  }, []);

  const toggleFaq = (index: number) => {
    setOpenFaq(openFaq === index ? null : index);
  };

  return (
    <section id="faq" className="scroll-mt-16 py-14 sm:py-20 lg:py-24 bg-slate-50/70 border-t border-slate-200">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-10 sm:mb-14">
          <StatusBadge tone="blue" className="px-3.5 py-1.5 text-xs font-mono font-bold uppercase tracking-wider">
            RESOLVEMOS TUS DUDAS
          </StatusBadge>
          <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold text-slate-900 text-balance">
            Preguntas Frecuentes de Contadores, Empresas y RESICO
          </h2>
        </div>

        <div className="space-y-4">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-white overflow-x-clip transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] shadow-xs"
              >
                <h3>
                  <button
                    id={`faq-btn-${idx}`}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${idx}`}
                    onClick={() => toggleFaq(idx)}
                    className="w-full py-4 px-6 text-left flex items-center justify-between gap-4 font-semibold text-slate-900 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:-outline-offset-2 transition-colors duration-150 touch-manipulation cursor-pointer"
                  >
                    <span className="text-base text-balance">{item.q}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className={`w-5 h-5 text-slate-600 shrink-0 transition-transform duration-150 ease-[var(--ease-out)] ${
                        isOpen ? 'rotate-180 text-blue-700' : ''
                      }`}
                    />
                  </button>
                </h3>
                <div
                  ref={(el) => {
                    panelRefs.current[idx] = el;
                    if (el && !isOpen) el.setAttribute('hidden', 'until-found');
                  }}
                  id={`faq-panel-${idx}`}
                  role="region"
                  aria-labelledby={`faq-btn-${idx}`}
                  hidden={!isOpen}
                  className="px-6 pb-5 pt-2 text-sm text-slate-700 leading-relaxed border-t border-slate-100 text-pretty"
                >
                  {item.a}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
