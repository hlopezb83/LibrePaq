import { Link } from '@tanstack/react-router';
import { ArrowLeft, ShieldCheck, Lock, CheckCircle2 } from 'lucide-react';
import { LibrePaqLogo } from '../components/LibrePaqLogo';
import { SectionCard, StatusBadge } from '../components/ui';

export function PrivacyPolicyView() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      <a
        href="#main-content"
        className="visually-hidden focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-blue-700 focus:text-white focus:text-xs focus:font-bold focus:shadow-lg"
      >
        Saltar al contenido principal
      </a>
      {/* Barra Superior */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2">
          <Link to="/" aria-label="Ir al inicio de LibrePaq Pro" className="flex items-center gap-2 shrink-0">
            <span className="sm:hidden">
              <LibrePaqLogo variant="horizontal" size="xs" theme="light" showSubtitle={false} />
            </span>
            <span className="hidden sm:inline-flex">
              <LibrePaqLogo variant="horizontal" size="sm" theme="light" badge="PRO" />
            </span>
          </Link>
          <nav aria-label="Navegación legal" className="flex items-center gap-2.5 sm:gap-4">
            <Link
              to="/terms"
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 transition whitespace-nowrap"
            >
              Términos
            </Link>
            <Link
              to="/"
              className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:text-blue-900 transition whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Inicio</span>
            </Link>
          </nav>
        </div>
      </header>

      {/* Contenido Principal del Aviso de Privacidad */}
      <main id="main-content" tabIndex={-1} className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12 outline-none space-y-5">
        {/* Encabezado */}
        <SectionCard as="div" className="p-6 sm:p-8">
          <StatusBadge
            tone="blue"
            icon={<ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}
            className="mb-3"
          >
            Aviso de Privacidad Integral
          </StatusBadge>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Política de Privacidad y Protección de Datos
          </h1>
          <p className="mt-2 text-xs text-slate-600">
            Última actualización: 28 de octubre de 2026 • Conforme a la LFPDPPP y Políticas de Google API Services
          </p>
        </SectionCard>

        {/* Sección 1 */}
        <SectionCard
          headingLevel="h2"
          iconTone="blue"
          icon={<span className="text-xs font-black">1</span>}
          title="Identidad y Responsable del Tratamiento"
          className="sm:p-6"
        >
          <p className="text-sm text-slate-600 leading-relaxed">
            <strong>LibrePaq Pro</strong> (accesible a través de <code>https://librepaq.com</code>) es un sistema contable y fiscal en la nube diseñado para personas físicas, morales y despachos contables en México. Nos comprometemos a salvaguardar la privacidad de tus datos personales, fiscales y empresariales mediante los más altos estándares de cifrado y soberanía de la información.
          </p>
        </SectionCard>

        {/* Sección 2 */}
        <SectionCard
          headingLevel="h2"
          iconTone="blue"
          icon={<span className="text-xs font-black">2</span>}
          title="Datos Personales que Recabamos"
          className="sm:p-6"
          bodyClassName="space-y-3"
        >
          <p className="text-sm text-slate-600 leading-relaxed">
            Para brindarte acceso al sistema y permitir la contabilidad fiscal automatizada, recabamos exclusivamente:
          </p>
          <ul className="text-sm text-slate-600 space-y-2 list-disc pl-5">
            <li><strong>Datos de Identificación y Contacto:</strong> Nombre completo, dirección de correo electrónico y fotografía de perfil proporcionados voluntariamente mediante el registro directo o a través del inicio de sesión con Google (OAuth 2.0).</li>
            <li><strong>Datos Fiscales y Contables:</strong> RFC (Registro Federal de Contribuyentes), razón social o denominación, catálogo de cuentas SAT, comprobantes fiscales digitales por internet (CFDI 4.0 en formato XML) y pólizas contables registradas por el usuario.</li>
          </ul>
        </SectionCard>

        {/* Sección 3 - Cumplimiento específico Google API */}
        <SectionCard
          headingLevel="h2"
          iconTone="blue"
          icon={<Lock className="w-4 h-4" aria-hidden="true" />}
          title="3. Uso de Datos de Servicios de Google"
          badge={<StatusBadge tone="blue" shape="tag">Google API Limited Use</StatusBadge>}
          className="sm:p-6 bg-blue-50/50! border-blue-200!"
          bodyClassName="space-y-3"
        >
          <p className="text-sm text-slate-700 leading-relaxed">
            El uso y la transferencia que LibrePaq Pro hace de la información recibida desde las APIs de Google se apegan estrictamente a la <strong>Política de Datos de Usuario de los Servicios de Google API (Google API Services User Data Policy)</strong>, incluidos los requisitos de Uso Limitado (Limited Use):
          </p>
          <ul className="text-sm text-slate-700 space-y-2 pl-1">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Solo solicitamos los permisos básicos de autenticación (<code>email</code>, <code>profile</code> y <code>openid</code>) para verificar tu identidad y permitirte el acceso seguro.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span><strong>No vendemos, rentamos ni transferimos</strong> tus datos personales o fiscales a corredores de datos ni a terceros con fines comerciales o de publicidad.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>No utilizamos tus datos personales ni tu información contable para entrenar modelos generalizados de inteligencia artificial sin tu expreso consentimiento.</span>
            </li>
          </ul>
        </SectionCard>

        {/* Sección 4 */}
        <SectionCard
          headingLevel="h2"
          iconTone="blue"
          icon={<span className="text-xs font-black">4</span>}
          title="Finalidades del Tratamiento"
          className="sm:p-6"
          bodyClassName="space-y-3"
        >
          <p className="text-sm text-slate-600 leading-relaxed">
            Tus datos son tratados exclusivamente para:
          </p>
          <ol className="text-sm text-slate-600 space-y-1.5 list-decimal pl-5">
            <li>Permitirte iniciar sesión y administrar tu sesión en la nube.</li>
            <li>Generar tus pólizas contables, libros diarios y balanzas de comprobación conforme al Anexo 24 del SAT.</li>
            <li>Almacenar de forma cifrada y respaldar tus CFDI en la bóveda digital (ADD).</li>
            <li>Permitirte descargar respaldos completos de tu contabilidad en tu computadora local.</li>
            <li>Registrar fallos técnicos de interfaz de forma anonimizada para mantener la estabilidad del servicio, excluyendo comprobantes CFDI, RFCs, credenciales FIEL y datos personales o contables.</li>
          </ol>
        </SectionCard>

        {/* Sección 5 */}
        <SectionCard
          headingLevel="h2"
          iconTone="emerald"
          icon={<span className="text-xs font-black">5</span>}
          title="Soberanía de Datos y Derechos ARCO"
          badge={<StatusBadge tone="emerald" shape="tag">ARCO</StatusBadge>}
          className="sm:p-6"
          bodyClassName="space-y-3"
        >
          <p className="text-sm text-slate-600 leading-relaxed">
            En LibrePaq Pro tu contabilidad nunca está secuestrada. Tienes pleno derecho de <strong>Acceso, Rectificación, Cancelación y Oposición (ARCO)</strong> sobre tus datos personales y contables. En cualquier momento puedes:
          </p>
          <ul className="text-sm text-slate-600 space-y-1.5 list-disc pl-5">
            <li>Descargar en 1 clic un respaldo completo de todas tus empresas (paquete de respaldo, hojas de cálculo Excel y archivos XML oficiales del SAT) en tu equipo local.</li>
            <li>Solicitar la eliminación definitiva de tu cuenta y de tus registros contables de nuestros servidores en la nube.</li>
          </ul>
          <p className="text-sm text-slate-600">
            Para ejercer tus derechos ARCO o plantear cualquier consulta sobre privacidad, contacta a nuestro oficial de privacidad al correo: <a href="mailto:privacidad@librepaq.com" className="text-blue-700 font-semibold underline">privacidad@librepaq.com</a>.
          </p>
        </SectionCard>
      </main>

      {/* Footer de la política */}
      <footer className="max-w-4xl mx-auto px-4 sm:px-6 pt-2 pb-24 sm:pb-20 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-600">
        <p>© {new Date().getFullYear()} LibrePaq Pro • librepaq.com</p>
        <div className="flex items-center gap-4">
          <Link to="/terms" className="hover:text-blue-700 transition font-medium">Términos y Condiciones</Link>
          <Link to="/" className="hover:text-blue-700 transition">Volver al Inicio</Link>
        </div>
      </footer>
    </div>
  );
}

export default PrivacyPolicyView;
