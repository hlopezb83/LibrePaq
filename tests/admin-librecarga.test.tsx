import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  adminError, canMonitorIntegration, controlAllowed, type AdminLink
} from '../src/lib/librecarga/admin';
import { LinkState } from '../src/views/admin/IntegrationDetail';

const row: AdminLink = {
  companyId: 'demo-1', rfc: 'AAA010101AAA', name: 'Empresa', enabled: true,
  orgId: 'org', revision: 'revision', cutoff: '2026-01-01', state: 'active',
  localSuspended: false, remoteSuspended: false, paused: false,
  lastContactAt: null, lastSuccessAt: null, queued: null, failed: null,
  pending: 0, blocked: 0, rejected: 0, alerts: []
};

describe('Supervisión de LibreCarga', () => {
  test('solo el superadmin de nube fuera de Modo Soporte tiene acceso al panel', () => {
    expect(canMonitorIntegration('SUPERADMIN', false, true)).toBe(true);
    for (const role of ['SUPPORT_READONLY','BILLING_OPS','NONE'] as const) {
      expect(canMonitorIntegration(role, false, true)).toBe(false);
    }
    expect(canMonitorIntegration('SUPERADMIN', true, true)).toBe(false);
    expect(canMonitorIntegration('SUPERADMIN', false, false)).toBe(false);
  });

  test('el control local requiere vínculo y revisión vigentes', () => {
    for (const state of ['active','error','paused','suspended'] as const) {
      expect(controlAllowed({ ...row, state })).toBe(true);
    }
    for (const state of ['disabled','waiting','revoked'] as const) {
      expect(controlAllowed({ ...row, state })).toBe(false);
    }
    expect(controlAllowed({ ...row, enabled: false })).toBe(false);
    expect(controlAllowed({ ...row, orgId: null })).toBe(false);
    expect(controlAllowed({ ...row, revision: null })).toBe(false);
  });

  test('los estados y las alertas se entienden sin color ni texto interno del servidor', () => {
    const badge = (input: AdminLink) => renderToStaticMarkup(<LinkState row={input} />);
    expect(badge({ ...row, state: 'paused' })).toContain('Pausada por cliente');
    expect(badge({ ...row, state: 'suspended', alerts: ['rfc_changed'] })).toContain('1 alerta');
    expect(badge({ ...row, state: 'error', alerts: ['no_contact'] })).toContain('Sin comunicación');
    expect(adminError('traza interna')).not.toContain('traza interna');
    expect(adminError('LC_STALE')).toContain('cambió');
  });
});
