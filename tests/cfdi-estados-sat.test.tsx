import * as React from 'react';
import { expect, spyOn, test } from 'bun:test';
import { render, screenState } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { fiscalClient } from './fiscal-bancos-escenarios';
import { noop } from './cfdi-escenarios';
import { files, requestParams, requests } from './cfdi-consulta-datos';
import { AjustesSoapHistoryCard } from '../src/views/ajustes/AjustesSoapHistoryCard';
import { useHistorialSat } from '../src/views/cfdi/sat-soap/SatRequestsHistoryCard';
import { HistorialSatContenido } from '../src/views/cfdi/sat-soap/HistorialSatContenido';
import { useFormularioCertificado } from '../src/views/cfdi/sat-soap/SatFielCredentialsCard';
import { FormularioCertificadoContenido } from '../src/views/cfdi/sat-soap/FormularioCertificadoContenido';
import { usePanelDescargaSat } from '../src/views/cfdi/sat-soap/SatSoapFielPanel';
import { PanelDescargaSatContenido } from '../src/views/cfdi/sat-soap/PanelDescargaSatContenido';
import { useEstadoDescargaSat } from '../src/views/cfdi/sat-soap/useEstadoDescargaSat';
import type { SatDownloadRequestRecord } from '../src/shared/types';

const info = {
  numeroSerie: '123', rfcTitular: requestParams.companyRfc, nombreTitular: 'Empresa de prueba',
  validFrom: '2024-02-01', validTo: '2025-02-01', isExpired: true, sha1Fingerprint: '',
};
const status = {
  ...info, companyId: requestParams.companyId, hasCredentials: true, isExpired: false,
  validTo: '2035-02-01', numeroSerieCertificado: info.numeroSerie, certificateBase64: null, updatedAt: null,
};
const states = ['ACEPTADA', 'EN_PROCESO', 'TERMINADA', 'TERMINADA', 'PARCIAL', 'ERROR_LIMITE', 'ERROR'] as const;
const satRequests: SatDownloadRequestRecord[] = states.map((estadoSolicitud, i) => ({
  ...requests[0]!, id: 'sol-' + i, idSolicitudSat: 'FOLIO-' + i, estadoSolicitud, cfdisDescargados: i === 3 ? 0 : i,
  tipoSolicitud: i % 2 === 0 ? 'RECIBIDOS' : 'EMITIDOS',
  codigoEstadoSat: estadoSolicitud === 'ERROR' ? '5001' : '5000',
}));

test('Una solicitud sin folio oficial no permite copiar el identificador local', () => {
  const row = { ...satRequests[3]!, codigoEstadoSat: '5004', idSolicitudSat: '' };
  const state = screenState(() => useHistorialSat({ satRequests: [row] }));
  if (!state) throw Error('Solicitudes no disponibles');
  const html = render(<HistorialSatContenido {...state} isOpen/>);
  expect(html).toContain('Sin folio SAT');
  expect(html).not.toContain('Copiar folio SAT');
});

test('Ajustes ofrece copiar únicamente el folio oficial en un historial con y sin folio', () => {
  const folio = 'SAT-12345678901234567890';
  const rows = [
    { ...satRequests[2]!, id: 'registro-interno-1', idSolicitudSat: folio },
    { ...satRequests[3]!, id: 'registro-interno-2', idSolicitudSat: '', codigoEstadoSat: '5004' },
    { ...satRequests[3]!, id: 'registro-interno-3', idSolicitudSat: undefined }
  ];
  const html = render(<AjustesSoapHistoryCard companyRfc={requestParams.companyRfc} soapRequests={rows} />);
  expect(html.match(/Sin folio SAT/g)).toHaveLength(2);
  expect(html).not.toContain('registro-interno');
  expect(html).toContain(`${folio.slice(0, 16)}…`);
  expect(html.match(/aria-label="Copiar folio SAT [^"]*"/g)).toEqual([`aria-label="Copiar folio SAT ${folio}"`]);
});

test('Al expandir la bitácora se distinguen descargas parciales, integradas y pendientes', () => {
  const state = screenState(() => useHistorialSat({ satRequests }));
  if (!state) throw Error('Solicitudes no disponibles');
  const html = render(<HistorialSatContenido {...state} isOpen/>);
  for (const r of satRequests) expect(html).toContain(r.idSolicitudSat);
  expect(html).toContain('2 XMLs integrados');
  expect(html).toContain('4 XMLs (Parcial');
});

test('Avisos de RFC y vigencia al reemplazar un certificado de prueba', () => {
  const mutation = { isPending: false, mutate: noop };
  const state = screenState(() => useFormularioCertificado({
    ...files, fielStatus: status, passphrase: '', setPassphrase: noop, keyBase64: '', cerBase64: '',
    handleCerSelect: noop, handleKeySelect: noop, generateTestFielMutation: mutation, saveFielMutation: mutation,
    generatedTestFiles: { cerBase64: '', keyBase64: '', passphrase: '' }, isDemoCompany: true,
    onCancelChangeFiel: noop,
  }));
  const expired = render(<FormularioCertificadoContenido {...state} cerBase64="simulado" showCertWarning
    parsedCerInfo={{ ...info, rfcTitular: 'AAA000000000' }} isRfcMatch={false}/>);
  expect(expired).toContain('no coincide con el RFC');
  expect(expired).toContain('Este certificado venció');
  expect(expired).toContain('Descargar tus archivos de prueba');
  const expiring = render(<FormularioCertificadoContenido {...state} cerBase64="simulado" showCertWarning isRfcMatch
    isExpiringSoon daysToExpire={3} parsedCerInfo={{ ...info, isExpired: false }}/>);
  expect(expiring).toContain('vence pronto');
});

test('El estado de la e.firma muestra la empresa y reserva el cambio a configuración fiscal', () => {
  const pending: boolean[] = [];
  const client = fiscalClient();
  client.setQueryData(['fiel-status', requestParams.companyId], status);
  const [state] = exercise(() => usePanelDescargaSat({ ...requestParams, onSoapPendingChange: p => pending.push(p) }),
    [], client, deps => deps.length === 2 && typeof deps[1] === 'function' && deps[0] === false);
  if (!state) throw Error('Sin datos del panel');
  expect(state.hasCredentials).toBe(true);
  const active = render(<PanelDescargaSatContenido {...state} canManageFiscal/>);
  expect(active).toContain('Empresa de prueba');
  expect(active).toContain('Cambiar e.firma');
  const reauth = render(<PanelDescargaSatContenido {...state} needsFielReauth canManageFiscal={false}
    isReadOnlyClient panelError="FIEL_REAUTH_REQUIRED"/>);
  expect(reauth).toContain('requiere re-autorización');
  expect(reauth).not.toContain('Cambiar e.firma');
  expect(pending).toContain(false);
});

test('Cambio de empresa reinicia estado y la descarga acota las fechas futuras', () => {
  const params = { ...requestParams, defaultEndDate: '2999-12-31', isReadOnlyClient: true };
  const snapshots = exercise(() => useEstadoDescargaSat(params), [noop], fiscalClient(),
    deps => deps[0] === params.companyId || deps[0] === params.defaultStartDate);
  const last = snapshots.at(-1)!;
  expect(last.fechaFinal < params.defaultEndDate).toBe(true);
  expect(last.passphrase).toBe('');
  expect(() => last.assertWritable()).toThrow('solo lectura');
});

test('Una transición mixta muestra un solo aviso parcial y no anuncia éxito general', () => {
  const client = fiscalClient();
  const data: SatDownloadRequestRecord[] = satRequests.map(r => ({ ...r, estadoSolicitud: 'EN_PROCESO' }));
  client.setQueryData(['sat-requests', requestParams.companyId], data);
  const effects: React.EffectCallback[] = [];
  const [panel] = exercise(() => {
    const hook = spyOn(React, 'useEffect').mockImplementation((callback, deps) => {
      if (deps?.length === 4 && Array.isArray(deps[0]) && deps[3] === requestParams.companyId) effects.push(callback);
    });
    try { return useEstadoDescargaSat(requestParams); } finally { hook.mockRestore(); }
  }, [], client);
  if (!panel || !effects[0]) throw Error('Monitor de solicitudes no configurado');
  expect(panel.assertWritable()).toBe(requestParams.companyId);
  const success = spyOn(panel.toast, 'success').mockImplementation(() => 1);
  const warn = spyOn(panel.toast, 'warning').mockImplementation(() => 1);
  try {
    effects[0]();
    expect(success).not.toHaveBeenCalled();
    panel.satRequests.forEach((row, i) => { row.estadoSolicitud = states[i]!; });
    effects[0]();
    effects[0]();
    expect(success).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toContain('Descarga parcial');
    expect(warn.mock.calls[0]?.[1]).toContain('Emitidas');
    expect(warn.mock.calls[0]?.[1]).toContain('Recibidas');
  } finally { success.mockRestore(); warn.mockRestore(); }
});
