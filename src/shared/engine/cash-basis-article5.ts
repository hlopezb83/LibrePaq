import type { CfdiDocument, ThirdPartyRecord } from '../types';

export type Art5IvaClassification = 'GRAVADO' | 'EXENTO' | 'MIXTO';

type Art5TaggedRecord = {
  art5IvaClassification?: string | null;
  art5Clasificacion?: string | null;
  ivaDestinacion?: string | null;
  destinoIva?: string | null;
};

function readExplicitArt5Tag(rec?: Art5TaggedRecord | null): Art5IvaClassification | undefined {
  const raw = rec?.art5IvaClassification ?? rec?.art5Clasificacion ?? rec?.ivaDestinacion ?? rec?.destinoIva;
  const norm = raw ? String(raw).trim().toUpperCase() : '';
  return norm === 'GRAVADO' || norm === 'EXENTO' || norm === 'MIXTO' ? norm : undefined;
}

/** Clasifica un CFDI recibido conforme al Art. 5 fracc. V LIVA (GRAVADO, EXENTO o MIXTO). */
export function classifyReceivedCfdiArt5(
  doc: CfdiDocument,
  hasExemptActs: boolean,
  cfdiByUuid?: ReadonlyMap<string, CfdiDocument>,
  thirdParty?: ThirdPartyRecord
): Art5IvaClassification {
  const direct = readExplicitArt5Tag(doc as Art5TaggedRecord);
  if (direct) return direct;
  if (cfdiByUuid && (doc.tipoComprobante === 'P' || doc.tipoComprobante === 'E')) {
    for (const dr of doc.relatedDocs ?? []) {
      const inh = readExplicitArt5Tag(cfdiByUuid.get((dr.idDocumento || '').trim().toUpperCase()) as Art5TaggedRecord | undefined);
      if (inh) return inh;
    }
    for (const u of (doc.uuidRelacionado || '').split(/[\s,;]+/)) {
      const inh = readExplicitArt5Tag(cfdiByUuid.get(u.trim().toUpperCase()) as Art5TaggedRecord | undefined);
      if (inh) return inh;
    }
  }
  return readExplicitArt5Tag(thirdParty as Art5TaggedRecord | undefined) ?? (hasExemptActs ? 'MIXTO' : 'GRAVADO');
}

export interface Art5IvaBreakdown {
  ivaAcreditableIntacto: number;
  ivaAcreditableMixtoSinProrrateo: number;
  ivaAcreditableMixtoProrrateado: number;
  ivaExentoNoAcreditable: number;
}
