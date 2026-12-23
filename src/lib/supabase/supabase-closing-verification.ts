import { supabase } from '../supabase';
import type { SatCfdiStatusCheckResult } from '../../shared/types';
import { annualClosing } from './supabase-annual-closing';

interface SatVerifySingleEdgeItem {
  cfdiId: string;
  uuid: string;
  ok: boolean;
  evidenceSaved?: boolean;
  statusSat: string | null;
  codigoEstatus: string | null;
  esCancelable: string | null;
  estatusCancelacion: string | null;
  validacionEfos: string | null;
  polizaId?: string | null;
  cancelledWithPoliza?: boolean;
  error?: string;
}

interface SatVerifySingleEdgeResponse {
  ok: boolean;
  error?: string;
  results?: SatVerifySingleEdgeItem[];
}

export const supabaseClosingAndVerification = {
  ...annualClosing,

  /** Verifica el estatus individual de un CFDI ante el SAT via Edge Function `sat-status-verify` (sin CORS). */
  async verifyCfdiSatStatus(
    cfdiId: string
  ): Promise<SatCfdiStatusCheckResult & { cancelledWithPoliza: boolean }> {
    if (!supabase) throw new Error('Supabase no disponible');

    const { data: cfdi, error } = await supabase
      .from('cfdi_documents')
      .select('id, company_id, uuid, emisor_rfc, receptor_rfc, total, status_sat, tipo_comprobante, poliza_id, is_foreign_no_cfdi')
      .eq('id', cfdiId)
      .single();

    if (error || !cfdi) throw new Error('CFDI no encontrado.');

    const isNoCfdi =
      Boolean((cfdi as { is_foreign_no_cfdi?: boolean | null }).is_foreign_no_cfdi) ||
      /^(?:EXT|NOCFDI)-/i.test(String(cfdi.uuid || '').trim());
    if (isNoCfdi) {
      const offlineEstado: 'VIGENTE' | 'CANCELADO' =
        String(cfdi.status_sat || 'VIGENTE').toUpperCase() === 'CANCELADO'
          ? 'CANCELADO'
          : 'VIGENTE';
      return {
        uuid: String(cfdi.uuid || ''),
        codigoEstatus: 'N - Comprobante extranjero o gasto sin CFDI (sin verificación SAT SOAP).',
        estadoSat: offlineEstado,
        esCancelable: 'No aplica (sin CFDI)',
        estatusCancelacion: 'No aplica',
        validacionEfos: 'NO_VERIFICADO_TIMEOUT_SAT',
        soapEnvelopeXml: '',
        modoConsulta: 'OFFLINE_UNVERIFIED',
        cancelledWithPoliza: offlineEstado === 'CANCELADO' && Boolean(cfdi.poliza_id)
      };
    }

    const isPago = String(cfdi.tipo_comprobante || '').toUpperCase() === 'P';

    const { data: edgeData, error: edgeError } =
      await supabase.functions.invoke<SatVerifySingleEdgeResponse>('sat-status-verify', {
        body: {
          action: 'VERIFY_BATCH',
          companyId: String(cfdi.company_id),
          items: [
            {
              cfdiId: String(cfdi.id),
              uuid: String(cfdi.uuid || ''),
              emisorRfc: String(cfdi.emisor_rfc || ''),
              receptorRfc: String(cfdi.receptor_rfc || ''),
              total: isPago ? 0 : Number(cfdi.total || 0)
            }
          ]
        }
      });

    if (edgeError) {
      let msg = edgeError.message;
      try {
        const ctxJson = await (edgeError as { context?: Response }).context?.json();
        if (ctxJson?.error) msg = String(ctxJson.error);
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    if (!edgeData?.ok) {
      throw new Error(edgeData?.error || 'Error verificando estatus del CFDI ante el SAT.');
    }

    const item = edgeData.results?.[0];
    if (!item) {
      throw new Error('La Edge Function sat-status-verify no devolvió resultados para el CFDI.');
    }

    const hadPoliza = Boolean(item.polizaId ?? cfdi.poliza_id);

    if (!item.ok || item.evidenceSaved !== true || item.cfdiId !== cfdi.id ||
        item.uuid?.toUpperCase() !== String(cfdi.uuid).toUpperCase() || edgeData.results?.length !== 1 ||
        !/^S\s*-/.test(item.codigoEstatus ?? '') || !['VIGENTE', 'CANCELADO'].includes(item.statusSat ?? '')) {
      const offlineEstado: 'VIGENTE' | 'CANCELADO' =
        String(cfdi.status_sat || 'VIGENTE').toUpperCase() === 'CANCELADO'
          ? 'CANCELADO'
          : 'VIGENTE';
      return {
        uuid: item.uuid || String(cfdi.uuid || ''),
        codigoEstatus: item.error || 'N - Sin verificar ante el SAT.',
        estadoSat: offlineEstado,
        esCancelable: item.esCancelable || 'No verificable sin conexión',
        estatusCancelacion: item.estatusCancelacion || 'Sin respuesta del SAT',
        validacionEfos: 'NO_VERIFICADO_TIMEOUT_SAT',
        soapEnvelopeXml: '',
        modoConsulta: 'OFFLINE_UNVERIFIED',
        cancelledWithPoliza:
          Boolean(item.cancelledWithPoliza) || (offlineEstado === 'CANCELADO' && hadPoliza)
      };
    }

    const estadoSat: 'VIGENTE' | 'CANCELADO' =
      String(item.statusSat || '').toUpperCase() === 'CANCELADO' ? 'CANCELADO' : 'VIGENTE';
    const validacionEfos: SatCfdiStatusCheckResult['validacionEfos'] =
      String(item.validacionEfos || '').includes('100')
        ? '100_PRESUNTO_O_DEFINITIVO_69B'
        : item.validacionEfos?.startsWith('200') ? '200_LIMPIO' : 'NO_VERIFICADO_TIMEOUT_SAT';

    return {
      uuid: item.uuid || String(cfdi.uuid || ''),
      codigoEstatus: item.codigoEstatus!,
      estadoSat,
      esCancelable: item.esCancelable || 'Sin información',
      estatusCancelacion: item.estatusCancelacion || 'Ninguno',
      validacionEfos,
      soapEnvelopeXml: '',
      modoConsulta: 'SAT_LIVE',
      cancelledWithPoliza:
        Boolean(item.cancelledWithPoliza) || (estadoSat === 'CANCELADO' && hadPoliza)
    };
  }
};
