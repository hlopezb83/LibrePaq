import { anexoCfdiLookup, anexoSources, decemberOpening, uniqueAnexoPolizas } from '../../shared/sat-anexo24-helpers';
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
  const { needsPolizas, needsCfdiLookup, useDecember } = anexoSources(type, reportData.periodo);

  const polizas = needsPolizas
    ? reportData.periodo === 13
      ? uniqueAnexoPolizas((await Promise.all([
          supabasePolizas.getPolizas(companyId, reportData.ejercicio, 12),
          supabasePolizas.getPolizas(companyId, reportData.ejercicio, 13)
        ])).flat())
      : await supabasePolizas.getPolizas(companyId, reportData.ejercicio, reportData.periodo)
    : [];

  let trialBalance = reportData.trialBalance;
  if (useDecember) {
    const december = await supabaseReportsAndDashboard.getReports(companyId, reportData.ejercicio, 12);
    trialBalance = decemberOpening(trialBalance, december.trialBalance);
  }

  let cfdiLookup: Map<string, Anexo24CfdiMetadata> | undefined;
  let thirdParties: ThirdPartyRecord[] | undefined;
  if (needsCfdiLookup) {
    const [cfdis, tps] = await Promise.all([
      supabaseCfdi.getCfdis(companyId, { includeXml: false }),
      supabaseFiscalAndAssets.getThirdParties(companyId)
    ]);
    thirdParties = tps;
    cfdiLookup = anexoCfdiLookup(cfdis);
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
