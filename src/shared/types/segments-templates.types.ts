import type { PolizaType } from './core.types';

export interface BusinessSegment {
  id: string;
  companyId: string;
  code: string;
  name: string;
  parentId?: string | null;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface PolizaTemplateMovement {
  accountCode: string;
  accountName?: string;
  referencia?: string;
  concepto?: string;
  cargoPct?: number;
  abonoPct?: number;
  cargoFixed?: number;
  abonoFixed?: number;
  businessSegmentId?: string | null;
}

export interface PolizaTemplate {
  id: string;
  companyId: string;
  name: string;
  tipo: PolizaType;
  conceptoDefault: string;
  movementsJson: PolizaTemplateMovement[];
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type PolizaTemplateInput = Pick<PolizaTemplate, 'companyId' | 'name' | 'tipo' | 'conceptoDefault' | 'movementsJson'>;

export type BusinessSegmentInput = Pick<BusinessSegment, 'companyId' | 'code' | 'name' | 'parentId'> & { isActive?: boolean };
