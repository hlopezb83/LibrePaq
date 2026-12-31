import { ShieldCheck, Lock, CheckCircle2 } from 'lucide-react';
import { SectionCard, StatusBadge } from '../components/ui';
import { c28, c55, c56 } from '../components/ui/cls';
import { LegalHeader, LegalPage, LegalSection } from './LegalPage';

export function PrivacyPolicyView() {
  return (
    <LegalPage current="privacy">
      <LegalHeader
        icon={ShieldCheck}
        badge="Aviso de Privacidad Integral"
        title="Política de Privacidad y Protección de Datos"
      >
        Última actualización: 28 de octubre de 2026 • Conforme a la LFPDPPP y Políticas de Google API Services
      </LegalHeader>

      <LegalSection number={1} title="Identidad y Responsable del Tratamiento">
        <p className={c56}>
          <strong>LibrePaq Pro</strong> (accesible a través de <code>https://librepaq.com</code>) es un sistema contable y fiscal en la nube diseñado para personas físicas, morales y despachos contables en México. Nos comprometemos a salvaguardar la privacidad de tus datos personales, fiscales y empresariales mediante los más altos estándares de cifrado y soberanía de la información.
        </p>
      </LegalSection>

      <LegalSection number={2} title="Datos Personales que Recabamos" bodyClassName="space-y-3">
        <p className={c56}>
          Para brindarte acceso al sistema y permitir la contabilidad fiscal automatizada, recabamos exclusivamente:
        </p>
        <ul className="text-sm text-slate-600 space-y-2 list-disc pl-5">
          <li><strong>Datos de Identificación y Contacto:</strong> Nombre completo, dirección de correo electrónico y fotografía de perfil proporcionados voluntariamente mediante el registro directo o a través del inicio de sesión con Google (OAuth 2.0).</li>
          <li><strong>Datos Fiscales y Contables:</strong> RFC (Registro Federal de Contribuyentes), razón social o denominación, catálogo de cuentas SAT, comprobantes fiscales digitales por internet (CFDI 4.0 en formato XML) y pólizas contables registradas por el usuario.</li>
        </ul>
      </LegalSection>

      <SectionCard
        headingLevel="h2"
        iconTone="blue"
        icon={<Lock className="w-4 h-4" aria-hidden="true" />}
        title="Uso de Datos de Servicios de Google"
        badge={<StatusBadge tone="blue" shape="tag">Google API Limited Use</StatusBadge>}
        className="sm:p-6 bg-blue-50/50! border-blue-200!"
        bodyClassName="space-y-3"
      >
        <p className="text-sm text-slate-700 leading-relaxed">
          El uso y la transferencia que LibrePaq Pro hace de la información recibida desde las APIs de Google se apegan estrictamente a la <strong>Política de Datos de Usuario de los Servicios de Google API (Google API Services User Data Policy)</strong>, incluidos los requisitos de Uso Limitado (Limited Use):
        </p>
        <ul className="text-sm text-slate-700 space-y-2 pl-1">
          <li className={c55}>
            <CheckCircle2 className={c28} aria-hidden="true" />
            <span>Solo solicitamos los permisos básicos de autenticación (<code>email</code>, <code>profile</code> y <code>openid</code>) para verificar tu identidad y permitirte el acceso seguro.</span>
          </li>
          <li className={c55}>
            <CheckCircle2 className={c28} aria-hidden="true" />
            <span><strong>No vendemos, rentamos ni transferimos</strong> tus datos personales o fiscales a corredores de datos ni a terceros con fines comerciales o de publicidad.</span>
          </li>
          <li className={c55}>
            <CheckCircle2 className={c28} aria-hidden="true" />
            <span>No utilizamos tus datos personales ni tu información contable para entrenar modelos generalizados de inteligencia artificial sin tu expreso consentimiento.</span>
          </li>
        </ul>
      </SectionCard>

      <LegalSection number={4} title="Finalidades del Tratamiento" bodyClassName="space-y-3">
        <p className={c56}>
          Tus datos son tratados exclusivamente para:
        </p>
        <ol className="text-sm text-slate-600 space-y-1.5 list-decimal pl-5">
          <li>Permitirte iniciar sesión y administrar tu sesión en la nube.</li>
          <li>Generar tus pólizas contables, libros diarios y balanzas de comprobación conforme al Anexo 24 del SAT.</li>
          <li>Almacenar de forma cifrada y respaldar tus CFDI en la bóveda digital (ADD).</li>
          <li>Permitirte descargar respaldos completos de tu contabilidad en tu computadora local.</li>
          <li>Registrar fallos técnicos de interfaz de forma anonimizada para mantener la estabilidad del servicio, excluyendo comprobantes CFDI, RFCs, credenciales FIEL y datos personales o contables.</li>
        </ol>
      </LegalSection>

      <LegalSection
        number={5}
        title="Soberanía de Datos y Derechos ARCO"
        iconTone="emerald"
        badge="ARCO"
        bodyClassName="space-y-3"
      >
        <p className={c56}>
          En LibrePaq Pro tu contabilidad nunca está secuestrada. Tienes pleno derecho de <strong>Acceso, Rectificación, Cancelación y Oposición (ARCO)</strong> sobre tus datos personales y contables. En cualquier momento puedes:
        </p>
        <ul className="text-sm text-slate-600 space-y-1.5 list-disc pl-5">
          <li>Descargar en 1 clic un respaldo completo de todas tus empresas (paquete de respaldo, hojas de cálculo Excel y archivos XML oficiales del SAT) en tu equipo local.</li>
          <li>Solicitar la eliminación definitiva de tu cuenta y de tus registros contables de nuestros servidores en la nube.</li>
        </ul>
        <p className="text-sm text-slate-600">
          Para ejercer tus derechos ARCO o plantear cualquier consulta sobre privacidad, contacta a nuestro oficial de privacidad al correo: <a href="mailto:privacidad@librepaq.com" className="text-blue-700 font-semibold underline">privacidad@librepaq.com</a>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
