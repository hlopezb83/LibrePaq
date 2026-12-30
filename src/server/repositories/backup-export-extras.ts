import { thirdPartyPercentage } from '../../shared/third-party-percentage';
import { db } from '../connection';
import type { CfdiDocument, FixedAssetRecord, Poliza, ThirdPartyRecord } from '../../shared/types';

export function enrichExtraSqliteExport(
  companyId: string,
  cfdis: CfdiDocument[],
  polizas: Poliza[],
  thirdParties: ThirdPartyRecord[],
  fixedAssets: FixedAssetRecord[]
): {
  cfdis: CfdiDocument[];
  polizas: Poliza[];
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
} {
  const tpRows = db
    .query<Record<string, unknown>, [string]>('SELECT id, deductible_pct, region_fronteriza FROM third_parties WHERE company_id = ?')
    .all(companyId);
  const tpExtra = new Map(tpRows.map((r) => [String(r.id), r]));

  const faRows = db
    .query<Record<string, unknown>, [string]>('SELECT id, fecha_baja, precio_venta, baja_poliza_id, vehicle_cap_type FROM fixed_assets WHERE company_id = ?')
    .all(companyId);
  const faExtra = new Map(faRows.map((r) => [String(r.id), r]));

  return {
    // El lector del respaldo ya incluye datos de cancelación y campos SAT de los movimientos.
    cfdis,
    polizas,
    thirdParties: thirdParties.map((tp) => {
      const ex = tpExtra.get(tp.id);
      const region = String(ex?.region_fronteriza ?? tp.regionFronteriza ?? 'NORTE').toUpperCase();
      return {
        ...tp,
        deductiblePct: thirdPartyPercentage(ex?.deductible_pct ?? tp.deductiblePct),
        regionFronteriza: region === 'SUR' ? 'SUR' : 'NORTE'
      };
    }),
    fixedAssets: fixedAssets.map((fa) => {
      const ex = faExtra.get(fa.id);
      if (!ex) return fa;
      return {
        ...fa,
        fechaBaja: ex.fecha_baja ? String(ex.fecha_baja) : null,
        precioVenta: ex.precio_venta != null ? Number(ex.precio_venta) : null,
        bajaPolizaId: ex.baja_poliza_id ? String(ex.baja_poliza_id) : null,
        vehicleCapType: ex.vehicle_cap_type ? String(ex.vehicle_cap_type) : null
      };
    })
  };
}
