import { expect, test } from 'bun:test';
import { render, screenState } from './fiscal-bancos-render';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import { noop } from './cfdi-escenarios';
import { invoice, receipts } from './cfdi-consulta-datos';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { reconcileSatMetadataWithVault } from '../src/shared/sat-metadata-parser';
import { useConciliarMetadatos } from '../src/views/cfdi/SatMetadataReconcileModal';
import { ConciliarMetadatosContenido } from '../src/views/cfdi/ConciliarMetadatosContenido';
import { useDatosComprobante } from '../src/views/cfdi/preview/CfdiFacturaTab';
import { DatosComprobanteContenido } from '../src/views/cfdi/preview/DatosComprobanteContenido';
import { useInspectorCfdi } from '../src/views/cfdi/preview/CfdiInvoicePreviewModal';
import { InspectorCfdiContenido } from '../src/views/cfdi/preview/InspectorCfdiContenido';
import { CfdiPolizaTab } from '../src/views/cfdi/preview/CfdiPolizaTab';

test('Conciliación distingue baja, faltante y monto distinto sin alterar la bóveda', () => {
  const mismatch = { ...invoice, uuid: invoice.uuid.replace('11', '22') };
  const cfdis = [invoice, mismatch];
  const props = screenState(() => useConciliarMetadatos({ isOpen: true, onClose: noop, company, cfdis }));
  const row = {
    uuid: invoice.uuid, rfcEmisor: invoice.emisorRfc, nombreEmisor: invoice.emisorNombre,
    rfcReceptor: invoice.receptorRfc, nombreReceptor: invoice.receptorNombre, rfcPac: '',
    fechaEmision: invoice.fecha, fechaCertificacionSat: invoice.fecha, monto: 1160, efectoComprobante: 'I',
    estatusSat: 'VIGENTE' as const, fechaCancelacion: null, lineNumber: 2,
  };
  const result = reconcileSatMetadataWithVault([
    { ...row, estatusSat: 'CANCELADO' }, { ...row, uuid: mismatch.uuid, monto: 1159.95, lineNumber: 3 },
    { ...row, uuid: invoice.uuid.replace('11','33'), lineNumber: 4 },
  ], cfdis, invoice.receptorRfc);
  expect(result.summary).toMatchObject({ cancelledInSatLiveInVault: 1, missingInVault: 1, amountMismatch: 1 });
  const html = render(<ConciliarMetadatosContenido {...props} result={result} summary={result.summary}
    visibleFindings={result.findings}/>);
  expect(html).toContain('Cancelados en SAT con Vigencia Local');
  for (const finding of result.findings) expect(html).toContain(finding.uuid);
  expect(invoice.statusSat).toBe('VIGENTE');
});

const nomina = {
  version: '1.2', tipoNomina: 'O', fechaPago: '2025-10-15', fechaInicialPago: '2025-10-01',
  fechaFinalPago: '2025-10-15', numDiasPagados: 15, totalPercepciones: 8000, totalDeducciones: 750,
  totalOtrosPagos: 25, subsidioEfectivo: 25, subsidioCausado: 25, numEmpleado: 'EMP-2', curp: '',
  numSeguridadSocial: '', puesto: 'Analista', departamento: 'Logística', salarioDiarioIntegrado: 540,
  percepciones: [{ tipoPercepcion: '001', clave: 'P1', concepto: 'Sueldo quincenal', importeGravado: 8000, importeExento: 0 }],
  deducciones: [{ tipoDeduccion: '002', clave: 'D1', concepto: 'ISR retenido', importe: 750 }],
  otrosPagos: [{ tipoOtroPago: '002', clave: 'O1', concepto: 'Subsidio aplicado', importe: 25, subsidioCausado: 25 }],
};

test('Inspector desglosa nómina, complementos y advertencias de cancelación', () => {
  const state = screenState(() => useDatosComprobante({
    cfdi: { ...invoice, statusSat: 'CANCELADO' }, tipoLabel: 'Nómina', emisorRfcCheck: null, receptorRfcCheck: null,
  }));
  const preview = { ...state.preview, nomina };
  const payroll = render(<DatosComprobanteContenido {...state} preview={preview}/>);
  for (const phrase of ['Sueldo quincenal', 'ISR retenido', 'Subsidio aplicado']) expect(payroll).toContain(phrase);
  const elemento = { ...state.preview, pagos: receipts,
    informacionGlobal: { periodicidad: '04', meses: '10', anio: '2025' },
    cartaPorte: { version: '3.1', idCcp: 'CCP-SIMULADO', idCcpValid: false, transpInternac: 'No', totalDistRec: 40 },
    conceptos: state.preview.conceptos.map(c => ({ ...c, descuento: 25, noIdentificacion: 'FLETE-1' })),
    impuestos: { ...state.preview.impuestos, totalImpuestosTrasladados: 160,
      traslados: [{ base: 1000, impuesto: '002', tipoFactor: 'Tasa', tasaOCuota: '0.160000', importe: 160 }],
      locales: [{ tipo: 'Retencion' as const, impuesto: 'Local', tasa: '1', importe: 10 }] },
  };
  const html = render(<DatosComprobanteContenido {...state} preview={elemento}/>);
  for (const phrase of ['FLETE-1', 'CCP-SIMULADO', 'Recepción de Pagos 2.0']) expect(html).toContain(phrase);
});

test('Pestañas del inspector separan la proyección del asiento registrado y el documento XML', () => {
  const accounts = BASE_COMPANY_ACCOUNTS.map(a => ({
    ...a, id: 'id-' + a.code, companyId: invoice.companyId, initialBalance: 0, initialBalanceComputed: 0,
    periodCharges: 0, periodCredits: 0, finalBalance: 0,
  }));
  const ambiguous = screenState(() => useInspectorCfdi({
    cfdi: invoice, accounts, onClose: noop, onContabilizar: noop, onDownloadXml: noop,
  }));
  expect(ambiguous.autoPlan).toBeNull();
  const blocked = render(<InspectorCfdiContenido {...ambiguous} activeTab="POLIZA"/>);
  expect(blocked).toContain('selecciona el banco');
  expect(blocked).not.toContain('Aplicar en Libros');
  const props = screenState(() => useInspectorCfdi({
    cfdi: invoice, accounts: accounts.filter(a => a.code !== '102-01-002'),
    onClose: noop, onContabilizar: noop, onDownloadXml: noop,
  }));
  const plan = props.autoPlan;
  if (!plan) throw Error('Falta propuesta de póliza');
  const projection = render(<InspectorCfdiContenido {...props} activeTab="POLIZA"/>);
  expect(projection).toContain('Aplicar en Libros');
  expect(projection).toContain('diferencia $0.00');
  expect(render(<InspectorCfdiContenido {...props} activeTab="XML"/>)).toContain('Estructura Jerárquica');
  const client = fiscalClient();
  const cfdi = { ...invoice, polizaId: 'pol-3' };
  client.setQueryData(['poliza-preview', cfdi.companyId, cfdi.polizaId],
    { id: cfdi.polizaId, tipo: 'Diario', concepto: 'Registro revisado', movements: plan.movements });
  const saved = render(<CfdiPolizaTab cfdi={cfdi} autoPlan={plan} onClose={noop} onContabilizar={noop}/>, false, client);
  expect(saved).toContain('Registro revisado');
  expect(saved).not.toContain('Aplicar en Libros');
});
test('La cancelación en proceso y la advertencia del proveedor permanecen visibles junto a los conceptos', () => {
  const state = screenState(() => useDatosComprobante({
    cfdi: { ...invoice, esCancelable: 'No cancelable', estatusCancelacion: 'En proceso' },
    tipoLabel: 'Ingreso', emisorRfcCheck: null, receptorRfcCheck: null,
  }));
  const preview = { ...state.preview, conceptos: ['01','03','04'].map((objetoImp, index) => ({
    ...state.preview.conceptos[0]!, cantidad: 0.5, objetoImp, noIdentificacion: 'PARTIDA-' + index,
  })) };
  const html = render(<DatosComprobanteContenido {...state} preview={preview}
    efosCheck={{ isEfos: true, status: 'PRESUNTO_EFOS' }}/>);
  for (const label of ['No cancelable','Cancelación en proceso','Alerta Art. 69-B', 'PARTIDA-2', 'Sí objeto y no causa'])
    expect(html).toContain(label);
});
