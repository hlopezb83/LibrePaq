import { z } from 'zod';
import type { CfdiDocument } from './types';
import { isZeroNetCfdi } from './engine/auto-poliza-helpers';

export const metricName = z.enum(['pending','documents','journals','accounts','bank']);
export const metricValue = z.number().int().nonnegative();
export type MetricName = z.infer<typeof metricName>;
export interface CountReader {
  getWorkspaceCount(company: string, metric: MetricName, year: number, month: number, account?: string): Promise<number>;
}

export function pendingInPeriod(doc: Pick<CfdiDocument, 'tipoComprobante' | 'direction' | 'statusSat' | 'polizaId' |
  'fechaPago' | 'fecha' | 'total' | 'subtotal' | 'descuento'>, target: string) {
  if (doc.polizaId || doc.statusSat === 'CANCELADO' || doc.tipoComprobante === 'T' ||
      (doc.tipoComprobante === 'N' && doc.direction === 'RECIBIDO') || isZeroNetCfdi(doc)) return false;
  return (doc.fechaPago || doc.fecha || '').startsWith(target);
}
