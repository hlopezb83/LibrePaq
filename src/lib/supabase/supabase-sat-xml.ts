import {
  buildSatAnexo24Xml,
  type Anexo24CfdiMetadata,
  type SatAnexo24Options,
  type SatXmlType
} from '../../shared/sat-anexo24';
import type { ThirdPartyRecord } from '../../shared/types';
import { assertOperationalExercise } from '../rebuild-protection';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { supabasePolizas } from './supabase-polizas';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';

export async function getSatXml(
  companyId: string,
  type: SatXmlType | string,
  year?: number,
  period?: number,
  options?: Omit<SatAnexo24Options, 'cfdiLookup'>
): Promise<{ filename: string; type: string; xml: string; warnings?: string[] }> {
  if (year !== undefined) await assertOperationalExercise(companyId,year);
  const reportData = await supabaseReportsAndDashboard.getReports(companyId, year, period);
  if (reportData.simulation) throw Error('No se permite generar XML con una simulación.');
  const needsPolizas =
    type === 'polizas' ||
    type === 'auxiliar_folios' ||
    type === 'xf' ||
    type === 'auxiliar_cuentas' ||
    type === 'xc';
  const needsCfdiLookup = type === 'polizas' || type === 'auxiliar_folios' || type === 'xf';

  const polizas = needsPolizas
    ? reportData.periodo === 13
      ? Array.from(
          new Map(
            (
              await Promise.all([
                supabasePolizas.getPolizas(companyId, reportData.ejercicio, 12),
                supabasePolizas.getPolizas(companyId, reportData.ejercicio, 13)
              ])
            )
              .flat()
              .map((p) => [p.id, p])
          ).values()
        )
      : await supabasePolizas.getPolizas(companyId, reportData.ejercicio, reportData.periodo)
    : [];

  let trialBalance = reportData.trialBalance;
  if ((type === 'auxiliar_cuentas' || type === 'xc') && reportData.periodo === 13) {
    const decReport = await supabaseReportsAndDashboard.getReports(
      companyId,
      reportData.ejercicio,
      12
    );
    const decMap = new Map(decReport.trialBalance.map((acc) => [acc.id, acc]));
    trialBalance = reportData.trialBalance.map((acc) => {
      const decAcc = decMap.get(acc.id);
      return decAcc ? { ...acc, initialBalanceComputed: decAcc.initialBalanceComputed } : acc;
    });
  }

  let cfdiLookup: Map<string, Anexo24CfdiMetadata> | undefined;
  let thirdParties: ThirdPartyRecord[] | undefined;
  if (needsCfdiLookup) {
    const [cfdis, tps] = await Promise.all([
      supabaseCfdi.getCfdis(companyId, { includeXml: false }),
      supabaseFiscalAndAssets.getThirdParties(companyId)
    ]);
    thirdParties = tps;
    cfdiLookup = new Map<string, Anexo24CfdiMetadata>();
    for (const c of cfdis) {
      if (c.uuid) {
        const counterpartRfc = c.direction === 'EMITIDO' ? c.receptorRfc : c.emisorRfc;
        cfdiLookup.set(c.uuid.toUpperCase(), {
          total: c.total,
          rfcContraparte: counterpartRfc,
          moneda: c.moneda,
          tipoCambio: c.tipoCambio,
          formaPago: c.formaPago,
          emisorNombre: c.emisorNombre
        });
      }
    }
  }

  await assertOperationalExercise(companyId,reportData.ejercicio);
  return buildSatAnexo24Xml(
    reportData.company,
    reportData.ejercicio,
    reportData.periodo,
    type,
    trialBalance,
    polizas,
    { ...options, cfdiLookup, thirdParties }
  );
}
