import { z } from 'zod';
import type { CfdiDocument } from './types';
import { isZeroNetCfdi } from './engine/auto-poliza-helpers';

export const metricName = z.enum(['pending','documents','journals','accounts','bank']);
export const metricValue = z.number().int().nonnegative();
export type MetricName = z.infer<typeof metricName>;
export interface CountReader {
  getWorkspaceCount(company: string, metric: MetricName, year: number, month: number, account?: string): Promise<number>;
}

type PendingDocument = Pick<CfdiDocument, 'tipoComprobante' | 'direction' | 'statusSat' | 'polizaId' |
  'total' | 'subtotal' | 'descuento' | 'tipoCambioInvalido' | 'libreCargaReversed' | 'repSustituto'>;

export function pendingForJournal(doc: PendingDocument) {
  return !doc.polizaId && !doc.repSustituto && !doc.libreCargaReversed && !doc.tipoCambioInvalido &&
    doc.statusSat !== 'CANCELADO' && doc.tipoComprobante !== 'T' &&
    !(doc.tipoComprobante === 'N' && doc.direction === 'RECIBIDO') && !isZeroNetCfdi(doc);
}

export function pendingInPeriod(doc: PendingDocument & Pick<CfdiDocument, 'fechaPago' | 'fecha'>, target: string) {
  const paid = doc.tipoComprobante === 'P' || doc.tipoComprobante === 'N';
  return pendingForJournal(doc) && ((paid && doc.fechaPago) || doc.fecha || '').startsWith(target);
}
