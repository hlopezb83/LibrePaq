import { describe, expect, it } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider } from '../../../context/ToastContext';
import type { SatDownloadRequestRecord } from '../../../shared/types';
import { SatPendingStatusBanner } from '../sat-soap/SatPendingStatusBanner';
import { SatRequestsHistoryCard } from '../sat-soap/SatRequestsHistoryCard';
import { SatSoapDownloadCard } from '../sat-soap/SatSoapDownloadCard';
import { SatSoapFielPanel } from '../sat-soap/SatSoapFielPanel';
import {
  getSatDownloadButtonLabel,
  getSatDownloadDesc,
  getSatTipoSolicitudLabel,
  getSatTipoSolicitudOptions
} from '../sat-soap/satTipoLabels';

function makePendingReq(overrides: Partial<SatDownloadRequestRecord>): SatDownloadRequestRecord {
  return {
    id: 'req_1',
    companyId: 'cmp_1',
    idSolicitudSat: 'FOLIO-SAT-1234',
    tipoSolicitud: 'RECIBIDOS',
    fechaInicial: '2026-01-01',
    fechaFinal: '2026-12-14',
    estadoSolicitud: 'ACEPTADA',
    codigoEstadoSat: '5000',
    mensajeSat: 'En proceso',
    idPaqueteSat: null,
    cfdisDescargados: 0,
    modoEjecucion: 'SAT_LIVE',
    soapRequestXml: '<req/>',
    soapResponseXml: '<res/>',
    createdAt: '2026-12-14T18:00:00Z',
    ...overrides
  };
}

describe('SAT SOAP Régimen 605 labels and SatPendingStatusBanner', () => {
  it('adapts labels, options, button label, and download desc for Régimen 605 vs general regimes', () => {
    expect(getSatTipoSolicitudLabel('RECIBIDOS', true)).toBe('Recibidos (Nómina y Deducciones)');
    expect(getSatTipoSolicitudLabel('RECIBIDOS', false)).toBe('Recibidas (Gastos)');
    expect(getSatTipoSolicitudLabel('EMITIDOS', true)).toBe('Emitidas (Ingresos)');
    expect(getSatTipoSolicitudLabel('AMBOS', true)).toBe('Recibidos (Nómina y Deducciones) y Emitidos');
    expect(getSatTipoSolicitudLabel('AMBOS', false)).toBe('Emitidas y Recibidas');

    const opts605 = getSatTipoSolicitudOptions(true);
    const rec605 = opts605.find((o) => o.id === 'RECIBIDOS');
    expect(rec605?.label).toBe('Nómina y Deducciones');
    expect(rec605?.desc).toContain('Recibos de nómina');

    const optsDefault = getSatTipoSolicitudOptions(false);
    expect(optsDefault.find((o) => o.id === 'RECIBIDOS')?.label).toBe('Facturas de Gastos');

    expect(
      getSatDownloadButtonLabel({ isPending: true, hasCredentials: true, tipoSolicitud: 'RECIBIDOS', isRegimen605: true })
    ).toBe('Descargando del SAT...');
    expect(
      getSatDownloadButtonLabel({ isPending: false, hasCredentials: false, tipoSolicitud: 'RECIBIDOS', isRegimen605: true })
    ).toBe('Conecta tu e.firma primero');
    expect(
      getSatDownloadButtonLabel({
        isPending: false,
        hasCredentials: true,
        activePendingId: 'ABCDEF123456',
        tipoSolicitud: 'RECIBIDOS',
        isRegimen605: true
      })
    ).toBe('Solicitud en proceso (ABCDEF12...)');
    expect(
      getSatDownloadButtonLabel({ isPending: false, hasCredentials: true, tipoSolicitud: 'AMBOS', isRegimen605: true })
    ).toBe('Descargar Emitidas y Recibidas');
    expect(
      getSatDownloadButtonLabel({ isPending: false, hasCredentials: true, tipoSolicitud: 'EMITIDOS', isRegimen605: true })
    ).toBe('Descargar Emitidas (Ingresos)');
    expect(
      getSatDownloadButtonLabel({ isPending: false, hasCredentials: true, tipoSolicitud: 'RECIBIDOS', isRegimen605: true })
    ).toBe('Descargar Recibidos (Nómina y Deducciones)');
    expect(
      getSatDownloadButtonLabel({ isPending: false, hasCredentials: true, tipoSolicitud: 'RECIBIDOS', isRegimen605: false })
    ).toBe('Descargar Recibidas (Gastos)');

    expect(getSatDownloadDesc('AMBOS', true)).toBe('nómina, deducciones e ingresos');
    expect(getSatDownloadDesc('AMBOS', false)).toBe('gastos e ingresos');
    expect(getSatDownloadDesc('EMITIDOS', true)).toBe('emitidas (ingresos)');
    expect(getSatDownloadDesc('RECIBIDOS', true)).toBe('recibidos (nómina y deducciones)');
    expect(getSatDownloadDesc('RECIBIDOS', false)).toBe('recibidas (gastos)');
  });

  it('renders SatPendingStatusBanner with Nómina y Deducciones when isRegimen605 is true and Gastos by default', () => {
    const reqs = [
      makePendingReq({ id: 'r1', tipoSolicitud: 'RECIBIDOS', idSolicitudSat: 'FOLIO-REC-01' }),
      makePendingReq({ id: 'r2', tipoSolicitud: 'EMITIDOS', idSolicitudSat: 'FOLIO-EMI-02' })
    ];

    const html605 = renderToStaticMarkup(
      <SatPendingStatusBanner pendingRequests={reqs} isRegimen605={true} />
    );
    expect(html605).toContain('Recibidos (Nómina y Deducciones)');
    expect(html605).toContain('Emitidas (Ingresos)');
    expect(html605).not.toContain('Recibidas (Gastos)');

    const htmlDefault = renderToStaticMarkup(
      <SatPendingStatusBanner pendingRequests={reqs} />
    );
    expect(htmlDefault).toContain('Recibidas (Gastos)');
    expect(htmlDefault).not.toContain('Recibidos (Nómina y Deducciones)');
  });

  it('renders SatRequestsHistoryCard and SatSoapDownloadCard with Régimen 605 labels vs default', () => {
    const reqs = [
      makePendingReq({ id: 'r1', tipoSolicitud: 'RECIBIDOS', estadoSolicitud: 'TERMINADA', cfdisDescargados: 6 }),
      makePendingReq({ id: 'r2', tipoSolicitud: 'EMITIDOS', estadoSolicitud: 'ACEPTADA' })
    ];

    const hist605 = renderToStaticMarkup(
      <ToastProvider>
        <SatRequestsHistoryCard satRequests={reqs} isRegimen605={true} defaultOpen />
      </ToastProvider>
    );
    expect(hist605).toContain('Recibidos (Nómina y Deducciones)');
    expect(hist605).toContain('Emitidas (Ingresos)');

    const histDefault = renderToStaticMarkup(
      <ToastProvider>
        <SatRequestsHistoryCard satRequests={reqs} defaultOpen />
      </ToastProvider>
    );
    expect(histDefault).toContain('Recibidas (Gastos)');

    const card605 = renderToStaticMarkup(
      <ToastProvider>
        <SatSoapDownloadCard
          tipoSolicitud="RECIBIDOS"
          setTipoSolicitud={() => {}}
          fechaInicial="2026-01-01"
          setFechaInicial={() => {}}
          fechaFinal="2026-12-14"
          setFechaFinal={() => {}}
          modoEjecucion="SAT_LIVE"
          setModoEjecucion={() => {}}
          soapDownloadMutation={{ isPending: false, mutate: () => {} }}
          hasCredentials={true}
          satRequests={reqs}
          isRegimen605={true}
        />
      </ToastProvider>
    );
    expect(card605).toContain('Nómina y Deducciones');
    expect(card605).toContain('Descargar Recibidos (Nómina y Deducciones)');

    const cardDefault = renderToStaticMarkup(
      <ToastProvider>
        <SatSoapDownloadCard
          tipoSolicitud="RECIBIDOS"
          setTipoSolicitud={() => {}}
          fechaInicial="2026-01-01"
          setFechaInicial={() => {}}
          fechaFinal="2026-12-14"
          setFechaFinal={() => {}}
          modoEjecucion="SAT_LIVE"
          setModoEjecucion={() => {}}
          soapDownloadMutation={{ isPending: false, mutate: () => {} }}
          hasCredentials={true}
          satRequests={reqs}
        />
      </ToastProvider>
    );
    expect(cardDefault).toContain('Descargar Recibidas (Gastos)');

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const panelHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <SatSoapFielPanel
            companyId="cmp_1"
            companyRfc="LOBH831029IX9"
            defaultStartDate="2026-01-01"
            defaultEndDate="2026-12-14"
          />
        </ToastProvider>
      </QueryClientProvider>
    );
    expect(panelHtml).toContain('Descarga de Facturas del Periodo desde el SAT');
  });
});
