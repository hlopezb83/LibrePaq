import { generateMonthlyCfdiBatchXmls } from '../../shared/sat-monthly-batch';
import { getTodayLocalIso } from '../../shared/date-utils';
import type { CfdiDocument, SatDownloadRequestRecord } from '../../shared/types';
import { supabase } from '../supabase';
import { supabaseCfdi } from './supabase-cfdi';
import { buildDemoSatDownloadRecords, saveSoapRequestToStorage } from './supabase-soap-mappers';
import { extractSoapEdgeErrorMessage } from './supabase-soap-errors';
import { pendingRequests } from './supabase-soap-pending';
import { requestHistory } from './supabase-soap-history';

export const supabaseSoapDownload = {
  ...requestHistory,

  async executeSatSoapDownload(payload: {
    companyId: string;
    tipoSolicitud: 'EMITIDOS' | 'RECIBIDOS' | 'AMBOS';
    fechaInicial: string;
    fechaFinal: string;
    modoEjecucion?: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
    isDemoCompany?: boolean;
  }): Promise<{
    requestRecord: SatDownloadRequestRecord;
    requestRecords?: SatDownloadRequestRecord[];
    partialErrors?: Array<{ tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS'; error: string }>;
    downloadedCfdis: CfdiDocument[];
  }> {
    const modo = payload.modoEjecucion === 'SAT_LIVE' ? 'SAT_LIVE' : 'SANDBOX_CRYPTO';
    let companyRfc = 'TNN180920K71';
    let companyName = 'TRANSPORTES DEL NORTE Y NORESTE SA DE CV';

    if (supabase) {
      try {
        const { data: comp } = await supabase
          .from('companies')
          .select('rfc, name')
          .eq('id', payload.companyId)
          .maybeSingle();
        if (comp?.rfc) {
          companyRfc = comp.rfc.toUpperCase();
          companyName = comp.name || companyName;
        }
      } catch {
        // Fallback
      }
    }

    const isDemo =
      Boolean(payload.isDemoCompany) ||
      companyName.startsWith('[DEMO]') ||
      companyRfc === 'CEJ2106158A0' ||
      payload.companyId.includes('demo') ||
      payload.companyId.startsWith('sandbox_');

    // Clamping de fechaFinal en horario oficial CDMX (America/Mexico_City) para evitar error 301 del SAT por fechas futuras
    const todayIso = getTodayLocalIso();
    const safeFechaFinal = payload.fechaFinal > todayIso ? todayIso : payload.fechaFinal;
    const safeFechaInicial = payload.fechaInicial > safeFechaFinal ? safeFechaFinal : payload.fechaInicial;

    let edgeRecord: SatDownloadRequestRecord | null = null;
    let edgeRecords: SatDownloadRequestRecord[] = [];
    let partialErrors: Array<{ tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS'; error: string }> | undefined;
    const canInvokeEdge = Boolean(supabase && typeof supabase.functions?.invoke === 'function');
    if (canInvokeEdge && (!isDemo || typeof window !== 'undefined')) {
      try {
        const { data, error } = await supabase!.functions.invoke<{
          ok: boolean;
          error?: string;
          requestRecord: SatDownloadRequestRecord;
          requestRecords?: SatDownloadRequestRecord[];
          partialErrors?: Array<{ tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS'; error: string }>;
        }>('sat-soap-sync', {
          body: {
            companyId: payload.companyId,
            companyRfc,
            companyName,
            tipoSolicitud: payload.tipoSolicitud,
            fechaInicial: safeFechaInicial,
            fechaFinal: safeFechaFinal,
            modoEjecucion: modo
          }
        });
        if (!error && data?.ok && (data.requestRecord || data.requestRecords?.length)) {
          edgeRecords = Array.isArray(data.requestRecords) && data.requestRecords.length > 0
            ? data.requestRecords
            : [data.requestRecord];
          edgeRecord = edgeRecords[0] ?? null;
          partialErrors = data.partialErrors;
        } else if (!isDemo) {
          const errMsg =
            data?.error ||
            (error ? await extractSoapEdgeErrorMessage(error) : '') ||
            'La Edge Function sat-soap-sync no devolvió un registro válido de solicitud SAT.';
          throw new Error(errMsg);
        }
      } catch (err) {
        if (!isDemo) throw err;
      }
    } else if (!isDemo) {
      throw new Error('Supabase Edge Function sat-soap-sync no disponible para descarga SAT en producción.');
    }

    if (!isDemo && !edgeRecord) {
      throw new Error('La Edge Function sat-soap-sync no devolvió el registro de solicitud SAT.');
    }

    const effectiveTipos: Array<'EMITIDOS' | 'RECIBIDOS'> =
      payload.tipoSolicitud === 'AMBOS' ? ['RECIBIDOS', 'EMITIDOS'] : [payload.tipoSolicitud];
    const xmls = isDemo
      ? effectiveTipos.flatMap((tipo) =>
          generateMonthlyCfdiBatchXmls({
            company: { id: payload.companyId, rfc: companyRfc, name: companyName },
            tipoSolicitud: tipo,
            fechaInicial: safeFechaInicial,
            fechaFinal: safeFechaFinal
          })
        )
      : [];
    const batchRes = xmls.length > 0
      ? await supabaseCfdi.batchUploadCfdiXmls(payload.companyId, xmls)
      : { uploaded: [], skippedDuplicates: 0 };

    if (edgeRecord) {
      return {
        requestRecord: edgeRecord,
        requestRecords: edgeRecords,
        ...(partialErrors && partialErrors.length > 0 ? { partialErrors } : {}),
        downloadedCfdis: batchRes.uploaded
      };
    }

    const createdRecords = buildDemoSatDownloadRecords({
      companyId: payload.companyId,
      companyRfc,
      effectiveTipos,
      fechaInicial: safeFechaInicial,
      fechaFinal: safeFechaFinal,
      modo,
      uploadedCount: batchRes.uploaded.length > 0 ? batchRes.uploaded.length : xmls.length
    });

    if (supabase) {
      try {
        await supabase.from('sat_download_requests').insert(
          createdRecords.map((r) => ({
            id: r.id, company_id: r.companyId, id_solicitud_sat: r.idSolicitudSat,
            tipo_solicitud: r.tipoSolicitud, fecha_inicial: r.fechaInicial, fecha_final: r.fechaFinal,
            estado_solicitud: r.estadoSolicitud, codigo_estado_sat: r.codigoEstadoSat, mensaje_sat: r.mensajeSat,
            id_paquete_sat: r.idPaqueteSat, cfdis_descargados: r.cfdisDescargados, modo_ejecucion: r.modoEjecucion,
            soap_request_xml: r.soapRequestXml, soap_response_xml: r.soapResponseXml, created_at: r.createdAt
          }))
        );
      } catch { /* Fallback */ }
    } else if (typeof window !== 'undefined' && window.localStorage) {
      let existing = await supabaseSoapDownload.getSatDownloadRequests(payload.companyId);
      for (const rec of [...createdRecords].reverse()) {
        saveSoapRequestToStorage(payload.companyId, rec, existing);
        existing = [rec, ...existing].slice(0, 30);
      }
    }

    return { requestRecord: createdRecords[0]!, requestRecords: createdRecords, downloadedCfdis: batchRes.uploaded };
  },

  ...pendingRequests,
};
