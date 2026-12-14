import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { PolizaTemplate, PolizaTemplateMovement, PolizaType } from '../../shared/types';

function mapTemplateRow(r: Record<string, unknown>): PolizaTemplate {
  let movs: PolizaTemplateMovement[] = [];
  if (typeof r.movements_json === 'string') {
    try {
      movs = JSON.parse(r.movements_json) as PolizaTemplateMovement[];
    } catch {
      movs = [];
    }
  } else if (Array.isArray(r.movements_json)) {
    movs = r.movements_json as PolizaTemplateMovement[];
  }
  return {
    id: String(r.id),
    companyId: String(r.company_id),
    name: String(r.name || ''),
    tipo: String(r.tipo || 'DIARIO') as PolizaType,
    conceptoDefault: String(r.concepto_default || ''),
    movementsJson: movs,
    isActive: Boolean(r.is_active ?? 1),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

export function listPolizaTemplatesRepo(companyId: string): PolizaTemplate[] {
  const rows = db
    .query('SELECT * FROM poliza_templates WHERE company_id = ? AND is_active = 1 ORDER BY name ASC')
    .all(companyId) as Array<Record<string, unknown>>;
  return rows.map(mapTemplateRow);
}

export function createPolizaTemplateRepo(input: {
  companyId: string;
  name: string;
  tipo: PolizaType;
  conceptoDefault: string;
  movementsJson: PolizaTemplateMovement[];
}): PolizaTemplate {
  assertAccountingInvariant(Boolean(input.name?.trim()), 'INVALID_TEMPLATE', 'El nombre de la plantilla es obligatorio.');
  assertAccountingInvariant(Array.isArray(input.movementsJson) && input.movementsJson.length > 0, 'INVALID_TEMPLATE', 'La plantilla debe incluir al menos una partida.');
  const id = `ptpl_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO poliza_templates (id, company_id, name, tipo, concepto_default, movements_json, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(id, input.companyId, input.name.trim(), input.tipo, (input.conceptoDefault || '').trim(), JSON.stringify(input.movementsJson), now, now);
  const row = db.query('SELECT * FROM poliza_templates WHERE id = ?').get(id) as Record<string, unknown>;
  return mapTemplateRow(row);
}

export function updatePolizaTemplateRepo(
  id: string,
  companyId: string,
  input: {
    name: string;
    tipo: PolizaType;
    conceptoDefault: string;
    movementsJson: PolizaTemplateMovement[];
  }
): PolizaTemplate | null {
  assertAccountingInvariant(Boolean(input.name?.trim()), 'INVALID_TEMPLATE', 'El nombre de la plantilla es obligatorio.');
  const now = new Date().toISOString();
  const res = db.prepare(`
    UPDATE poliza_templates
    SET name = ?, tipo = ?, concepto_default = ?, movements_json = ?, updated_at = ?
    WHERE id = ? AND company_id = ?
  `).run(input.name.trim(), input.tipo, (input.conceptoDefault || '').trim(), JSON.stringify(input.movementsJson), now, id, companyId);
  if (res.changes === 0) return null;
  const row = db.query('SELECT * FROM poliza_templates WHERE id = ?').get(id) as Record<string, unknown>;
  return mapTemplateRow(row);
}

export function deletePolizaTemplateRepo(id: string, companyId: string): boolean {
  const res = db.prepare('DELETE FROM poliza_templates WHERE id = ? AND company_id = ?').run(id, companyId);
  return res.changes > 0;
}
