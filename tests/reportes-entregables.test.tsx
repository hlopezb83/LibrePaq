import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { FlujosCapitalTab } from '../src/views/reportes/FlujosCapitalTab';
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
  selectedSegmentLabel: 'LOG — Logística' };
const panels = {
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
  bancos: ['Conciliación Bancaria Bilateral', 'Diferencia: $0.00'],
  config: ['Configuración del Membrete', 'Ver Vista Previa'],
  flujo: ['Flujos de Efectivo', '$539.14', '$520.04'],
  modal: ['Centro de Entregables', 'Dossier (6/6)', 'Octubre 2026'],
  nif: ['Capital Contable (NIF B-4)', 'CxP Proveedores (0)'],
  pago: ['Cédula Día 17 SAT', 'TOTAL ESTIMADO A PAGAR DÍA 17: $0.00'],
  portada: ['Informe Ejecutivo a Socios', 'Logística'],
  resultados: ['$1,320.19', '$401.05', '$1,721.24'],
};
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
      if (title === 'config') expect(plain.includes('Aplicar a todo el Despacho')).toBe(!locked);
      if (!['config','flujo','modal'].includes(title)) expect(plain).toContain('Auditora Revisó (TEST123)');
    }
  });
}
