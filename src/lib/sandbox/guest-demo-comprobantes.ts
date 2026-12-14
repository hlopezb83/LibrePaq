import { fromCents, toCents } from '../../shared/accounting-engine';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import type { CfdiDocument, FixedAssetCategory, FixedAssetsResponse, ThirdPartyRecord, VehicleCapType } from '../../shared/types';
import type { UploadCfdiPayload } from '../data-client.types';
import { requireDemoCompany, getGuestDemoState } from './guest-demo-store';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
export function buildGuestDemoDocuments(deps: {
  getFixedAssets: (companyId: string) => Promise<FixedAssetsResponse>;
}) {
  return {
    async getCfdiXml(cfdiId: string): Promise<string> {
      return getGuestDemoState().cfdis.find((c) => c.id === cfdiId)?.xmlRaw ?? '';
    },

    async deleteCfdi(cfdiId: string): Promise<{ deleted: boolean }> {
      const s = getGuestDemoState();
      const cfdi = s.cfdis.find((c) => c.id === cfdiId);
      if (cfdi?.polizaId) throw new Error('Desvincula o elimina la póliza asociada antes de borrar el CFDI.');
      s.cfdis = s.cfdis.filter((c) => c.id !== cfdiId);
      return { deleted: true };
    },

    async uploadCfdi(payload: UploadCfdiPayload): Promise<CfdiDocument> {
      requireDemoCompany(payload.companyId);
      if ('isForeignNoCfdi' in payload && payload.isForeignNoCfdi) {
        const s = getGuestDemoState();
        const fecha = payload.fecha || new Date().toISOString().slice(0, 10);
        const ivaTrasladado = payload.ivaTrasladado ?? 0;
        const doc: CfdiDocument = {
          id: `cfdi_${crypto.randomUUID().slice(0, 10)}`,
          companyId: payload.companyId,
          uuid: `EXT-${fecha.replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          fecha, fechaPago: null, tipoComprobante: 'I', direction: 'RECIBIDO',
          serie: 'EXT', folio: payload.numFactExt || 'S/N',
          emisorRfc: payload.taxId || payload.counterpartyRfc || 'XEXX010101000', emisorNombre: payload.counterpartyName,
          receptorRfc: 'XAXX010101000', receptorNombre: 'Empresa Demo',
          conceptoPrincipal: payload.conceptoPrincipal, claveProdServ: '80101500',
          moneda: payload.moneda || 'MXN', tipoCambio: payload.tipoCambio ?? 1,
          subtotal: payload.subtotal, descuento: 0, ivaTrasladado, isrRetenido: 0, ivaRetenido: 0,
          total: fromCents(toCents(payload.subtotal) + toCents(ivaTrasladado)),
          metodoPago: payload.metodoPago ?? 'PUE', formaPago: '03', usoCfdi: 'G03',
          uuidRelacionado: null, statusSat: 'VIGENTE', polizaId: null, polizaFolio: null,
          xmlRaw: '', deductiblePct: payload.deductiblePct, isForeignNoCfdi: true
        };
        s.cfdis.unshift(doc);
        return doc;
      }
      if (payload.xmlRaw) {
        const res = await guestDemoPolizasCfdi.batchUploadCfdiXmls(payload.companyId, [payload.xmlRaw]);
        if (res.uploaded[0]) return res.uploaded[0];
        const parsed = parseCfdiXmlString(payload.xmlRaw);
        const existing = getGuestDemoState().cfdis.find((c) => c.companyId === payload.companyId && c.uuid === parsed.uuid);
        if (existing) return existing;
      }
      throw new Error('Se requiere XML válido en modo demo.');
    },

    async saveThirdParty(payload: Omit<ThirdPartyRecord, 'id' | 'updatedAt'>): Promise<ThirdPartyRecord> {
      const s = getGuestDemoState();
      const cleanRfc = payload.rfc.trim().toUpperCase();
      const record: ThirdPartyRecord = {
        ...payload,
        id: `tp_${payload.companyId}_${cleanRfc}`,
        rfc: cleanRfc,
        updatedAt: new Date().toISOString()
      };
      s.thirdParties = [...s.thirdParties.filter((t) => !(t.companyId === payload.companyId && t.rfc === cleanRfc)), record];
      return record;
    },

    async createFixedAsset(payload: {
      companyId: string; codigo: string; nombre: string; categoria: FixedAssetCategory;
      fechaAdquisicion: string; cfdiUuid?: string | null; montoOriginalInversion: number; tasaAnualPct: number;
      mesesDepreciadosPrevios?: number; inpcAdquisicion?: number; inpcMedioPeriodo?: number;
      cuentaActivoCode?: string; cuentaDepAcumCode?: string; cuentaGastoDepCode?: string;
      vehicleCapType?: VehicleCapType | null;
    }) {
      const inpcAdq = payload.inpcAdquisicion ?? 132.54;
      const inpcMedio = payload.inpcMedioPeriodo ?? 136.82;
      if (!Number.isFinite(inpcAdq) || inpcAdq <= 0 || !Number.isFinite(inpcMedio) || inpcMedio <= 0) {
        throw new Error('El INPC de adquisición y el INPC medio del periodo deben ser mayores a cero.');
      }
      const s = getGuestDemoState();
      s.fixedAssets.push({
        id: `fa_${crypto.randomUUID().slice(0, 10)}`,
        companyId: payload.companyId,
        codigo: payload.codigo,
        nombre: payload.nombre,
        categoria: payload.categoria,
        fechaAdquisicion: payload.fechaAdquisicion,
        cfdiUuid: payload.cfdiUuid ?? null,
        montoOriginalInversion: payload.montoOriginalInversion,
        tasaAnualPct: payload.tasaAnualPct,
        mesesDepreciadosPrevios: payload.mesesDepreciadosPrevios ?? 0,
        inpcAdquisicion: payload.inpcAdquisicion ?? 132.54,
        inpcMedioPeriodo: payload.inpcMedioPeriodo ?? 136.82,
        cuentaActivoCode: payload.cuentaActivoCode || '156-01-001',
        cuentaDepAcumCode: payload.cuentaDepAcumCode || '171-01-001',
        cuentaGastoDepCode: payload.cuentaGastoDepCode || '601-01-006',
        vehicleCapType: payload.vehicleCapType ?? null,
        estatus: 'ACTIVO',
        createdAt: new Date().toISOString()
      });
      return deps.getFixedAssets(payload.companyId);
    },

    async deleteFixedAsset(assetId: string) {
      const s = getGuestDemoState();
      s.fixedAssets = s.fixedAssets.filter((a) => a.id !== assetId);
      return { deleted: true };
    },

  };
}
