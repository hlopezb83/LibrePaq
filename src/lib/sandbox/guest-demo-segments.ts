import type { BusinessSegment } from '../../shared/types';
import { getGuestDemoState } from './guest-demo-store';

export function listDemoBusinessSegments(companyId: string): BusinessSegment[] {
  return getGuestDemoState()
    .businessSegments.filter((s) => s.companyId === companyId)
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function createDemoBusinessSegment(payload: {
  companyId: string;
  code: string;
  name: string;
  parentId?: string | null;
  isActive?: boolean;
}): BusinessSegment {
  const s = getGuestDemoState();
  const cleanCode = payload.code.trim().toUpperCase();
  const cleanName = payload.name.trim();
  if (!cleanCode || !cleanName) {
    throw new Error('Código y nombre del segmento son obligatorios.');
  }
  const dup = s.businessSegments.some((seg) => seg.companyId === payload.companyId && seg.code === cleanCode);
  if (dup) throw new Error(`Ya existe un segmento con código ${cleanCode}.`);
  const now = new Date().toISOString();
  const seg: BusinessSegment = {
    id: `seg_${crypto.randomUUID().slice(0, 10)}`,
    companyId: payload.companyId,
    code: cleanCode,
    name: cleanName,
    parentId: payload.parentId || null,
    isActive: payload.isActive ?? true,
    createdAt: now,
    updatedAt: now
  };
  s.businessSegments.push(seg);
  return seg;
}

export function updateDemoBusinessSegment(
  id: string,
  payload: { companyId: string; code: string; name: string; parentId?: string | null; isActive?: boolean }
): BusinessSegment {
  const s = getGuestDemoState();
  const seg = s.businessSegments.find((item) => item.id === id && item.companyId === payload.companyId);
  if (!seg) throw new Error('Segmento no encontrado.');
  seg.code = payload.code.trim().toUpperCase();
  seg.name = payload.name.trim();
  seg.parentId = payload.parentId || null;
  seg.isActive = payload.isActive ?? true;
  seg.updatedAt = new Date().toISOString();
  return { ...seg };
}

export function deleteDemoBusinessSegment(id: string, companyId: string): { deleted: boolean } {
  const s = getGuestDemoState();
  const before = s.businessSegments.length;
  s.businessSegments = s.businessSegments.filter((item) => !(item.id === id && item.companyId === companyId));
  return { deleted: s.businessSegments.length < before };
}
