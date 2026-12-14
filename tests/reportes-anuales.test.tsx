import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { Anexo24Tab } from '../src/views/reportes/Anexo24Tab';
import { AuxiliaresDiarioTab } from '../src/views/reportes/AuxiliaresDiarioTab';
import { BalanceGeneralTab } from '../src/views/reportes/BalanceGeneralTab';
import { BalanzaTab } from '../src/views/reportes/BalanzaTab';
import { DeclaracionAnualTab } from '../src/views/reportes/DeclaracionAnualTab';
import { EstadoResultadosTab } from '../src/views/reportes/EstadoResultadosTab';
import { EstadoResultados12ColView } from '../src/views/reportes/EstadoResultados12ColView';
import { FlujosCapitalTab } from '../src/views/reportes/FlujosCapitalTab';

const noop = () => {};
const data = reportData();
const { common, current, prev } = data;
const options = { companyId: common.company.id, companyRfc: common.company.rfc,
  ejercicio: 2026, periodo: 10, setSatXmlType: noop, setAnexo24Options: noop,
  onDownloadXml: noop, onRetryXml: noop, isLoadingXml: false,
  anexo24Options: { tipoEnvio: 'C' as const, fechaModBal: '', tipoSolicitud: 'AF' as const, numOrden: '', numTramite: '' },
  satXmlData: { xml: '<Balanza/>', type: 'balanza', filename: 'balanza.xml', warnings: ['Aviso sintético'] },
};
const views = {
  balanzaXml: <Anexo24Tab {...options} satXmlType="balanza"/>,
  polizasXml: <Anexo24Tab {...options} satXmlType="polizas"/>,
  auxiliarXml: <Anexo24Tab {...options} satXmlType="auxiliar_cuentas"
    anexo24Options={{ ...options.anexo24Options, tipoSolicitud: 'DE' }}/>,
  catalogoXml: <Anexo24Tab {...options} satXmlType="catalogo" satXmlData={undefined} isErrorXml xmlError={Error('Sin datos')}/>,
  diario: <AuxiliaresDiarioTab {...common} trialBalance={current.trialBalance}/>,
  balance: <BalanceGeneralTab {...common} balanceSheet={current.balanceSheet}/>,
  balanza: <BalanzaTab {...common} trialBalance={current.trialBalance}/>,
  anual: <DeclaracionAnualTab companyId={common.company.id} ejercicio={2026}/>,
  mensual: <EstadoResultadosTab {...common} incomeStatement={current.incomeStatement}/>,
  doce: <EstadoResultados12ColView {...common}/>,
  flujo: <FlujosCapitalTab {...common} trialBalance={current.trialBalance} previousTrialBalance={prev.trialBalance}/>,
};

const labels: Record<string, string[]> = {
  balanzaXml: ['Fecha de Modificación de Balanza', 'Aviso sintético'],
  polizasXml: ['Número de Orden SAT', 'Tipo de Solicitud SAT'],
  auxiliarXml: ['Número de Trámite', 'Tipo de Solicitud SAT'],
  catalogoXml: ['No se pudo generar el XML', 'Reintentar XML'],
  diario: ['Servicio de transporte', 'Sumas Iguales (2 pólizas)', '$2,360.27'],
  balance: ['Estado de Situación Financiera', 'Representante Legal'],
  balanza: ['Sumas Iguales Verificadas', '$2,360.27', '$2,260.38'],
  anual: ['Declaración Anual LISR', 'Persona Moral', 'Guardar y Recalcular'],
  mensual: ['Estado de Resultados Integral', '$1,721.24', '$1,320.19'],
  doce: ['excluye pólizas de cierre anual', '$2,260.38', '$1,721.24'],
  flujo: ['Flujos de Efectivo', '$539.14', '$19.10', '$520.04'],
};

for (const locked of [true, false]) {
  test('Reportes de octubre y declaración anual en solo lectura ' + locked, () => {
    for (const [title, view] of Object.entries(views)) {
      const html = render(view, locked, data.client());
      const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      for (const label of labels[title]!) expect(plain).toContain(label);
    }
  });
}
