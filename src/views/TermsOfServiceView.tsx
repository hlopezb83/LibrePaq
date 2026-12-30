import { FileCheck } from 'lucide-react';
import { c56 } from '../components/ui/cls';
import { LegalHeader, LegalPage, LegalSection } from './LegalPage';

export function TermsOfServiceView() {
  return (
    <LegalPage current="terms">
      <LegalHeader
        icon={FileCheck}
        badge="Contrato de Licencia y Términos de Uso"
        title="Términos y Condiciones de Servicio"
      >
        Última actualización: 4 de noviembre de 2026 • Conforme al Código de Comercio y legislación mercantil de México
      </LegalHeader>

      <LegalSection number={1} title="Aceptación de los Términos">
        <p className={c56}>
          Al registrarte, acceder o utilizar la plataforma <strong>LibrePaq Pro ERP</strong> (en adelante, el &quot;Servicio&quot;), aceptas sujetarte legalmente a los presentes Términos y Condiciones. Si utilizas el Servicio en representación de una persona moral o despacho contable, declaras contar con las facultades legales necesarias para obligar a dicha entidad.
        </p>
      </LegalSection>

      <LegalSection number={2} title="Uso del Software y Soberanía de Datos">
        <p className={c56}>
          LibrePaq Pro otorga al usuario una licencia no exclusiva, revocable e intransferible para el uso de su software contable en la nube. Toda la información financiera, pólizas contables, archivos CFDI 4.0 y catálogos de cuentas ingresados por el usuario son propiedad exclusiva del usuario. LibrePaq Pro no comercializa, transfiere ni utiliza tu información contable para fines ajenos a la prestación del servicio.
        </p>
      </LegalSection>

      <LegalSection
        number={3}
        title="Seguridad de la Firma Electrónica Avanzada (e.firma)"
        iconTone="amber"
        badge="Cifrado e.firma"
      >
        <p className={c56}>
          El procesamiento de archivos de Firma Electrónica Avanzada (<code className="font-mono text-blue-700">.cer</code> y <code className="font-mono text-blue-700">.key</code>) se realiza mediante cifrado seguro local en el navegador o funciones protegidas de descarga masiva oficial ante el SAT. Eres el único custodio de tu contraseña de clave privada. LibrePaq Pro nunca almacena contraseñas de e.firma en texto plano.
        </p>
      </LegalSection>

      <LegalSection
        number={4}
        title="Cumplimiento Fiscal y Normativa SAT"
        badge="Anexo 24 y 20"
      >
        <p className={c56}>
          LibrePaq Pro genera reportes, balanzas de comprobación y catálogos bajo las especificaciones técnicas del Anexo 24 y Anexo 20 de la Resolución Miscelánea Fiscal vigente. No obstante, la presentación formal de declaraciones, la exactitud de los datos capturados y el pago de tributos ante el SAT son responsabilidad exclusiva del contribuyente y su contador.
        </p>
      </LegalSection>

      <LegalSection number={5} title="Disponibilidad, Respaldos y Terminación" iconTone="emerald">
        <p className={c56}>
          LibrePaq Pro ofrece mecanismos continuos para la exportación de respaldos completos de tu contabilidad y hojas de cálculo Excel. Puedes cancelar tu cuenta o descargar tu información contable íntegra en cualquier momento desde el módulo de Ajustes sin costo adicional.
        </p>
      </LegalSection>

      <LegalSection number={6} title="Legislación Aplicable y Jurisdicción" iconTone="slate">
        <p className={c56}>
          Estos términos se rigen por las leyes federales de los Estados Unidos Mexicanos y el Código de Comercio. Para la resolución de cualquier controversia, las partes se someten expresamente a la jurisdicción de los tribunales competentes en México, renunciando a cualquier otro fuero que pudiera corresponderles por razón de sus domicilios presentes o futuros.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
