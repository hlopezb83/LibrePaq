import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { FlujosCapitalTab } from '../src/views/reportes/FlujosCapitalTab';
import { DeliverableBalanceDoc } from '../src/views/reportes/deliverables/DeliverableBalanceDoc';
import { DeliverableBalanzaDoc } from '../src/views/reportes/deliverables/DeliverableBalanzaDoc';
import { DeliverableBancosCxcDoc } from '../src/views/reportes/deliverables/DeliverableBancosCxcDoc';
import { DeliverableConfigTab } from '../src/views/reportes/deliverables/DeliverableConfigTab';
import { DeliverableCoverAndRatiosDoc } from '../src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc';
import { DeliverableDia17Doc } from '../src/views/reportes/deliverables/DeliverableDia17Doc';
import { DeliverableNifSummaryDoc } from '../src/views/reportes/deliverables/DeliverableNifSummaryDoc';
import { DeliverableResultadosDoc } from '../src/views/reportes/deliverables/DeliverableResultadosDoc';
import { ExecutiveDeliverablePackageModal } from '../src/views/reportes/deliverables/ExecutiveDeliverablePackageModal';

const noop = () => {};
const { client, common, current, prev, agingData, reconciliation, fiscalData } = reportData();
const { company } = common;
const extendedStatements = computeExtendedFinancialStatements({
  ...common, currentTrialBalance: current.trialBalance, previousTrialBalance: prev.trialBalance,
});
const info = { company, year: 2026, period: 10, mesNombre: 'Octubre', issuanceCity: 'Toluca',
  issuanceDate: '2026-11-05', firmName: 'Firma del Bajío', preparerName: 'Ana',
  auditorName: 'Auditora', auditorCedula: 'TEST123', legalRepName: 'Legal', legalRepTitle: 'Representante',
  logoDataUrl: 'data:image/png;base64,YWJj', selectedSegmentLabel: 'LOG — Logística' };
const panels = {
  balance: <DeliverableBalanceDoc {...info} balanceSheet={current.balanceSheet}/>,
  balanza: <DeliverableBalanzaDoc {...info} trialBalance={current.trialBalance} totals={current.totals}/>,
  flujo: <FlujosCapitalTab {...common} trialBalance={current.trialBalance} previousTrialBalance={prev.trialBalance}/>,
  bancos: <DeliverableBancosCxcDoc {...info} trialBalance={current.trialBalance}
    bankReconciliations={reconciliation ? [reconciliation] : []} agingData={agingData}/>,
  portada: <DeliverableCoverAndRatiosDoc {...info} reportsData={current} fiscalData={fiscalData}/>,
  pago: <DeliverableDia17Doc {...info} fiscalData={fiscalData} fechaVencimientoDia17="2026-11-17" isrSaldoNoAplicado={12}/>,
  nif: <DeliverableNifSummaryDoc {...info} extendedStatements={extendedStatements} agingData={agingData}/>,
  resultados: <DeliverableResultadosDoc {...info} incomeStatement={current.incomeStatement}
    prevMonthIncomeStatement={prev.incomeStatement}/>,
};
const labels: Record<string, string[]> = {
  balance: ['Ecuación A = P + C Verificada', 'Estado de Situación Financiera'],
  balanza: ['Balanza de Comprobación', 'Sumas Iguales (3/3)'],
  bancos: ['Conciliación Bancaria Bilateral', 'Diferencia: $0.00'],
  config: ['Configuración del Membrete', 'Ver Vista Previa'],
  flujo: ['Flujos de Efectivo', '$539.14', '$520.04'],
  modal: ['Centro de Entregables', 'Dossier (6/6)', 'Octubre 2026'],
  nif: ['Capital Contable (NIF B-4)', 'CxP Proveedores (0)'],
  pago: ['Cédula Día 17 SAT', 'TOTAL ESTIMADO A PAGAR DÍA 17: $0.00'],
  portada: ['Informe Ejecutivo a Socios', 'Logística'],
  resultados: ['$1,320.19', '$401.05', '$1,721.24'],
};
const folios = new Map(Object.entries({
  balance: 'SIT', balanza: 'BAL', bancos: 'BCX', pago: 'FIS', resultados: 'RES', nif: 'NIF'
}));
for (const locked of [true, false]) {
  test('Entregables de octubre y configuración en solo lectura ' + locked, () => {
    const config = <DeliverableConfigTab {...info} setFirmName={noop} setPreparerName={noop}
      setIssuanceCity={noop} setIssuanceDate={noop} setAuditorName={noop} setAuditorCedula={noop}
      setLegalRepName={noop} setLegalRepTitle={noop} logoDataUrl="" setLogoDataUrl={noop}
      accountantNotes="Notas del despacho" setAccountantNotes={noop} includeCoverRatios setIncludeCoverRatios={noop}
      includeBalanza setIncludeBalanza={noop} includeResultados setIncludeResultados={noop} includeBalance
      setIncludeBalance={noop} includeNifAging setIncludeNifAging={noop} includeDia17 setIncludeDia17={noop}
      isReadOnly={locked} canSaveAtOrgLevel onSaveOrgBranding={noop} onPreviewDossier={noop}/>;
    const modal = <ExecutiveDeliverablePackageModal {...info} isOpen onClose={noop}/>;
    for (const [title, view] of Object.entries({ ...panels, config, modal })) {
      const html = render(view, locked, client());
      const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      for (const label of labels[title]!) expect(plain).toContain(label);
      if (folios.has(title)) {
        expect(plain).toContain('Folio: DOC-' + folios.get(title) + '-2026-10');
        expect(plain).toContain('Toluca, 2026-11-05');
        expect(plain).toContain('Segmento: LOG — Logística');
        expect(plain).toContain('RFC: ' + company.rfc);
        expect(plain).toContain('Ana Elaboró');
        expect(plain).toContain('Legal Autorizó (Representante)');
        expect(html).toContain('alt="Logo Firma del Bajío"');
      }
      if (title === 'config') expect(plain.includes('Aplicar a todo el Despacho')).toBe(!locked);
      if (!['config','flujo','modal'].includes(title)) expect(plain).toContain('Auditora Revisó (TEST123)');
    }
  });
}

test('El informe NIF distingue la provisión, referencias del SAT, importes negativos y actividades vacías', () => {
  const cashFlow = {
    ...extendedStatements.cashFlow, utilidadNeta: 300,
    actividadesOperacion: [{code: 'UAI', label: 'Antes de ISR', amount: 355.51}],
    actividadesInversion: [{code: 'equipo', satReference: '151', label: 'Maquinaria', amount: -43.65}],
    actividadesFinanciamiento: [{code: '301', label: 'Capital nuevo', amount: 250}]
  };
  const view = () => render(<DeliverableNifSummaryDoc {...info} extendedStatements={{...extendedStatements, cashFlow}}/>);
  const html = view();
  expect(html).toContain('+$55.51');
  expect(html).toContain('>151</span>Maquinaria');
  expect(html).toContain('class="text-red-700">-$43.65');
  expect(html).toContain('>301</span>Capital nuevo');
  cashFlow.actividadesOperacion = [];
  cashFlow.actividadesInversion = [];
  cashFlow.actividadesFinanciamiento = [];
  const empty = view();
  expect(empty).not.toContain('Provisión ISR del Periodo');
  expect(empty).toContain('Sin movimientos de inversión en el periodo.');
  expect(empty).toContain('Sin movimientos de financiamiento en el periodo.');
});

test('La balanza impresa señala la mayor diferencia entre saldos iniciales, movimientos y saldos finales', () => {
  const totals = { initialDeudor: 15, initialAcreedor: 15.01, totalCargos: 12, totalAbonos: 10,
    finalDeudor: 77.24, finalAcreedor: 80.39 };
  const html = render(<DeliverableBalanzaDoc {...info} period={13} trialBalance={current.trialBalance} totals={totals}/>);
  expect(html).toContain('DOC-BAL-2026-13');
  expect(html).toContain('Diferencia: $3.15');
  expect(html).not.toContain('Sumas Iguales (3/3)');
  expect(html).toContain('Sumas Iguales (Afectables):');
});
