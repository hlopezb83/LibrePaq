import type { PolizaTemplate, PolizaTemplateMovement, PolizaType } from '../../shared/types';
import { getGuestDemoState } from './guest-demo-store';

export function listDemoPolizaTemplates(companyId: string): PolizaTemplate[] {
  return getGuestDemoState()
    .polizaTemplates.filter((t) => t.companyId === companyId && t.isActive !== false)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function createDemoPolizaTemplate(payload: {
  companyId: string;
  name: string;
  tipo: PolizaType;
  conceptoDefault: string;
  movementsJson: PolizaTemplateMovement[];
}): PolizaTemplate {
  const s = getGuestDemoState();
  const cleanName = payload.name.trim();
  if (!cleanName) throw new Error('El nombre de la plantilla es obligatorio.');
  const now = new Date().toISOString();
  const tpl: PolizaTemplate = {
    id: `ptpl_${crypto.randomUUID().slice(0, 10)}`,
    companyId: payload.companyId,
    name: cleanName,
    tipo: payload.tipo,
    conceptoDefault: payload.conceptoDefault.trim(),
    movementsJson: payload.movementsJson,
    isActive: true,
    createdAt: now,
    updatedAt: now
  };
  s.polizaTemplates.push(tpl);
  return tpl;
}

export function updateDemoPolizaTemplate(
  id: string,
  payload: { companyId: string; name: string; tipo: PolizaType; conceptoDefault: string; movementsJson: PolizaTemplateMovement[] }
): PolizaTemplate {
  const s = getGuestDemoState();
  const tpl = s.polizaTemplates.find((t) => t.id === id && t.companyId === payload.companyId);
  if (!tpl) throw new Error('Plantilla no encontrada.');
  tpl.name = payload.name.trim();
  tpl.tipo = payload.tipo;
  tpl.conceptoDefault = payload.conceptoDefault.trim();
  tpl.movementsJson = payload.movementsJson;
  tpl.updatedAt = new Date().toISOString();
  return { ...tpl };
}

export function deleteDemoPolizaTemplate(id: string, companyId: string): { deleted: boolean } {
  const s = getGuestDemoState();
  const before = s.polizaTemplates.length;
  s.polizaTemplates = s.polizaTemplates.filter((t) => !(t.id === id && t.companyId === companyId));
  return { deleted: s.polizaTemplates.length < before };
}
