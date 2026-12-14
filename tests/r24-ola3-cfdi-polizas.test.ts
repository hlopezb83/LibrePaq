import { readVaultComponent } from './cfdi-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient } from '@tanstack/react-query';
import { db } from '../src/server/connection';
import { unlinkReversedCancelledCfdisRepo } from '../src/server/repositories/cfdi-unlink.repo';
import { cfdiRoutes } from '../src/server/routes/cfdi.routes';
import { buildRelatedCfdiOverridesFromRows } from '../src/shared/engine/auto-poliza-related';
import { assertRelatedCfdiAllowedForPoliza } from '../src/shared/engine/auto-poliza-related-guard';
import { checkCfdi69BBlock } from '../src/shared/engine/efos-69b-block';
import type { CfdiDocument, Poliza } from '../src/shared/types';
import { CfdiEfosBanner } from '../src/views/cfdi/CfdiEfosBanner';
import {
  canOverrideEfos69B,
  detectCreditNoteOverApplied,
  resolveAllowEfos69B,
  resolveEfosLevel
} from '../src/views/cfdi/cfdiContabilizarOptions';
import { reverseCancelledCfdiPolizas } from '../src/lib/services/cfdi-reversal.service';
import { buildSavePolizaPayload } from '../src/views/polizas/polizaEditorHelpers';

const ROOT = join(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-r24-1',
    companyId: 'comp-r24',
    uuid: 'AAAA1111-1111-4111-8111-111111111111',
    fecha: '2026-05-15',
    tipoComprobante: 'E',
    direction: 'RECIBIDO',
    serie: 'NC',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'EMP260101AA1',
    receptorNombre: 'Empresa SA',
    conceptoPrincipal: 'Devolución',
    claveProdServ: '84111506',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G02',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

function makePoliza(overrides: Partial<Poliza> & { reversedPolizaId?: string | null } = {}): Poliza {
  return {
    id: 'pol-r24-orig',
    companyId: 'comp-r24',
    tipo: 'EGRESO',
    folio: 5,
    fecha: '2026-01-20',
    ejercicio: 2026,
    periodo: 1,
    concepto: 'Gasto enero',
    cfdiUuid: 'CCCC3333-3333-4333-8333-333333333333',
    cfdiUuids: ['CCCC3333-3333-4333-8333-333333333333'],
    origin: 'ADD_AUTO',
    totalCargos: 1160,
    totalAbonos: 1160,
    isBalanced: true,
    createdAt: '2026-01-20T10:00:00Z',
    movements: [
      {
        id: 'm1',
        polizaId: 'pol-r24-orig',
        accountId: 'a1',
        accountCode: '601-01-001',
        accountName: 'Gastos',
        referencia: 'E-5',
        concepto: 'Gasto',
        cargo: 1160,
        abono: 0,
        cfdiUuid: 'CCCC3333-3333-4333-8333-333333333333'
      },
      {
        id: 'm2',
        polizaId: 'pol-r24-orig',
        accountId: 'a2',
        accountCode: '102-01-001',
        accountName: 'Bancos',
        referencia: 'E-5',
        concepto: 'Banco',
        cargo: 0,
        abono: 1160,
        cfdiUuid: 'CCCC3333-3333-4333-8333-333333333333'
      }
    ],
    ...overrides
  };
}

describe('Ronda 24 Ola 3 — CFDI 4.0, REP 2.0, EFOS 69-B y Pólizas UI/API', () => {
  it('1. [INT-02] buildRelatedCfdiOverridesFromRows propaga statusSat y relatedStatusSat=CANCELADO cuando todos están cancelados', () => {
    const allCancelled = buildRelatedCfdiOverridesFromRows(
      [
        { uuid: 'u1', status_sat: 'cancelado', moneda: 'MXN', total: 1000, metodo_pago: 'PPD' },
        { uuid: 'u2', status_sat: 'CANCELADO', moneda: 'MXN', total: 500, metodo_pago: 'PPD' }
      ],
      'P',
      2
    );
    expect(allCancelled.relatedStatusSat).toBe('CANCELADO');
    expect(allCancelled.relatedDocsMetaByUuid?.U1?.statusSat).toBe('CANCELADO');
    expect(allCancelled.relatedDocsMetaByUuid?.U2?.statusSat).toBe('CANCELADO');

    const repCfdi = makeCfdi({ tipoComprobante: 'P', uuidRelacionado: 'U1' });
    expect(() => assertRelatedCfdiAllowedForPoliza(repCfdi, allCancelled)).toThrow(/CANCELADO/);

    const mixed = buildRelatedCfdiOverridesFromRows(
      [
        { uuid: 'u1', status_sat: 'CANCELADO', moneda: 'MXN', total: 1000 },
        { uuid: 'u2', status_sat: 'VIGENTE', moneda: 'MXN', total: 500 }
      ],
      'E',
      2
    );
    expect(mixed.relatedStatusSat).toBe('CANCELADO');
    expect(mixed.relatedDocsMetaByUuid?.U1?.statusSat).toBe('CANCELADO');
    expect(mixed.relatedDocsMetaByUuid?.U2?.statusSat).toBe('VIGENTE');
  });

  it('2a. [INT-08] assertRelatedCfdiAllowedForPoliza suma saldo combinado en NC multi-documento', () => {
    const u1 = '11111111-1111-4111-8111-111111111111';
    const u2 = '22222222-2222-4222-8222-222222222222';
    const ncMulti = makeCfdi({
      tipoComprobante: 'E',
      total: 1000,
      uuidRelacionado: u1,
      relatedDocs: [
        { idDocumento: u1.toLowerCase(), numParcialidad: 1, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 },
        { idDocumento: u2, numParcialidad: 1, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 }
      ]
    });

    // 600 + 600 = 1200 >= 1000 -> permitido sin override
    expect(() =>
      assertRelatedCfdiAllowedForPoliza(ncMulti, {
        relatedDocsMetaByUuid: {
          [u1]: { statusSat: 'VIGENTE', saldoInsolutoMxn: 600 },
          [u2]: { statusSat: 'VIGENTE', totalMxn: 600 }
        }
      })
    ).not.toThrow();

    // 1300 > 1200 -> bloqueado salvo allowOverAppliedCredit: true
    const ncExcede = makeCfdi({ ...ncMulti, total: 1300 });
    expect(() =>
      assertRelatedCfdiAllowedForPoliza(ncExcede, {
        relatedDocsMetaByUuid: {
          [u1]: { statusSat: 'VIGENTE', saldoInsolutoMxn: 600 },
          [u2]: { statusSat: 'VIGENTE', totalMxn: 600 }
        }
      })
    ).toThrow(/supera el saldo insoluto/);

    expect(() =>
      assertRelatedCfdiAllowedForPoliza(
        ncExcede,
        {
          relatedDocsMetaByUuid: {
            [u1]: { statusSat: 'VIGENTE', saldoInsolutoMxn: 600 },
            [u2]: { statusSat: 'VIGENTE', totalMxn: 600 }
          }
        },
        { allowOverAppliedCredit: true }
      )
    ).not.toThrow();

    // Si falta un UUID relacionado en relatedDocsMetaByUuid, no bloquea en falso por suma parcial
    expect(() =>
      assertRelatedCfdiAllowedForPoliza(ncMulti, {
        relatedDocsMetaByUuid: {
          [u1]: { statusSat: 'VIGENTE', saldoInsolutoMxn: 600 }
        }
      })
    ).not.toThrow();
  });

  it('2b. [INT-08] cfdi.routes propaga allowOverAppliedCredit y UI detecta/confirma NC excedida', async () => {
    expect(read('src/server/routes/cfdi.routes.ts')).toContain('registrarPolizasCfdi(cfdiRoutes)');
    const routesSrc = read('src/server/routes/cfdi-posting.routes.ts');
    expect(routesSrc).toContain('body.allowOverAppliedCredit === true');
    expect(cfdiRoutes).toBeDefined();

    const u1 = '11111111-1111-4111-8111-111111111111';
    const u2 = '22222222-2222-4222-8222-222222222222';
    const inv1 = makeCfdi({ id: 'i1', uuid: u1, tipoComprobante: 'I', total: 600 });
    const inv2 = makeCfdi({ id: 'i2', uuid: u2, tipoComprobante: 'I', total: 600 });
    const ncOk = makeCfdi({
      tipoComprobante: 'E',
      total: 1000,
      uuidRelacionado: u1,
      relatedDocs: [
        { idDocumento: u1, numParcialidad: 1, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 },
        { idDocumento: u2, numParcialidad: 1, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 }
      ]
    });
    expect(detectCreditNoteOverApplied(ncOk, [inv1, inv2]).exceeds).toBe(false);
    expect(detectCreditNoteOverApplied(ncOk, [inv1, inv2]).saldoRefMxn).toBe(1200);

    const ncOver = makeCfdi({ ...ncOk, total: 1300 });
    const overRes = detectCreditNoteOverApplied(ncOver, [inv1, inv2]);
    expect(overRes.exceeds).toBe(true);
    expect(overRes.saldoRefMxn).toBe(1200);

    const modalSrc = readVaultComponent('CfdiContabilizarModal');
    expect(modalSrc).toContain('allowOverAppliedCredit');
    expect(modalSrc).toContain('cfdi-over-applied-confirm');
  });

  it('3. [INT-07] EFOS 69-B: fuente única checkCfdi69BBlock, EMITIDO nunca bloquea, 100=PRESUNTO, DESVIRTUADO/FAVORABLE ganan', () => {
    // SAT "100" es PRESUNTO (nunca DEFINITIVO), permitiendo allowEfos69B
    expect(resolveEfosLevel({ validacionEfos: '100' })).toBe('PRESUNTO');
    expect(resolveEfosLevel({ validacionEfos: '100', rfcStatus: 'DESVIRTUADO' })).toBe('NONE');
    expect(resolveEfosLevel({ validacionEfos: '100', rfcStatus: 'FAVORABLE' })).toBe('NONE');
    expect(resolveEfosLevel({ validacionEfos: '100', tp69B: 'DESVIRTUADO' })).toBe('NONE');
    expect(resolveEfosLevel({ validacionEfos: '100', tp69B: 'DEFINITIVO_EFOS' })).toBe('DEFINITIVO');

    // Coherencia exacta con checkCfdi69BBlock
    const emitDef = makeCfdi({ direction: 'EMITIDO', receptorRfc: 'AAA010101AAA', validacionEfos: '100' });
    expect(checkCfdi69BBlock(emitDef, 'DEFINITIVO_EFOS').isBlocked).toBe(false);
    expect(canOverrideEfos69B(emitDef, 'PRESUNTO')).toBe(false);
    expect(resolveAllowEfos69B(emitDef, 'PRESUNTO', true)).toBe(false);

    const rec100 = makeCfdi({ direction: 'RECIBIDO', emisorRfc: 'XAXX010101000', validacionEfos: '100' });
    expect(checkCfdi69BBlock(rec100).isBlocked).toBe(true);
    expect(checkCfdi69BBlock(rec100).severity).toBe('PRESUNTO');
    expect(checkCfdi69BBlock(rec100, null, null, { allowEfos69B: true }).isBlocked).toBe(false);

    const efosHookSrc = read('src/views/cfdi/useCfdiEfosState.ts');
    expect(efosHookSrc).toContain('checkCfdi69BBlock');

    // CfdiEfosBanner: EMITIDO informativo (tone warning), nunca dice bloqueado
    const emitBannerHtml = renderToStaticMarkup(
      React.createElement(CfdiEfosBanner, {
        direction: 'EMITIDO',
        rfc: 'AAA010101AAA',
        situacionLabel: 'DEFINITIVO',
        level: 'DEFINITIVO',
        canOverride: false,
        confirmed: false,
        onConfirmedChange: () => {}
      })
    );
    expect(emitBannerHtml).toContain('Aviso informativo');
    expect(emitBannerHtml).toContain('nunca se bloquean');
    expect(emitBannerHtml).not.toContain('no puede contabilizarse');
  });

  it('4. [INT-11] buildSavePolizaPayload siempre asigna origin MANUAL para pólizas nuevas', () => {
    const built = buildSavePolizaPayload({
      companyId: 'comp-r24',
      editingPolizaId: null,
      editingPolizaPeriodo: null,
      currentYear: 2026,
      currentPeriod: 5,
      tipo: 'DIARIO',
      fecha: '2026-05-15',
      concepto: 'Póliza manual con CFDI ligado',
      cfdiUuid: 'aaaa1111-1111-4111-8111-111111111111',
      cfdiUuids: ['aaaa1111-1111-4111-8111-111111111111'],
      movements: []
    });
    expect(built.isEdit).toBe(false);
    if (!built.isEdit) {
      expect(built.payload.origin).toBe('MANUAL');
      expect(built.payload.cfdiUuid).toBe('AAAA1111-1111-4111-8111-111111111111');
    }
  });

  it('5a. [INT-09] usePolizasMutations valida targetPeriod abierto (Febrero) aunque la póliza original sea de Enero cerrado', () => {
    const mutSrc = read('src/views/polizas/usePolizasMutations.ts');
    expect(mutSrc).toContain('const targetPeriod = currentPeriod ?? poliza.periodo;');
    expect(mutSrc).toContain("periodScope: 'CURRENT'");
    expect(mutSrc).toContain('periodo: targetPeriod');
    expect(mutSrc).not.toContain("periodScope !== 'CURRENT' && isPeriodLocked");
  });

  it('5b. [INT-09] cfdi-unlink.repo y reverseCancelledCfdiPolizas permiten desvincular CFDI de periodo cerrado con póliza inversa válida en periodo abierto', async () => {
    const tag = `r24_ola3_${Date.now()}`;
    const compId = `comp_${tag}`;
    const origPolId = `pol_orig_${tag}`;
    const revPolId = `pol_rev_${tag}`;
    const badRevPolId = `pol_bad_${tag}`;
    const cfdiId = `cfdi_${tag}`;
    const uuid = `UUID-${tag}`.toUpperCase();

    db.exec('PRAGMA busy_timeout = 5000;');
    db.prepare(
      `INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at)
       VALUES (?, 'R24 Test', 'R24010101AAA', '601', '06700', 'XXX-XX-XXX', 2026, 2, '2026-01-01')`
    ).run(compId);

    try {
      // Periodo 1 (Enero) CERRADO, Periodo 2 (Febrero) ABIERTO
      db.prepare(
        `INSERT INTO period_locks (company_id, ejercicio, periodo, is_locked, locked_at, notes)
         VALUES (?, 2026, 1, 1, '2026-02-01', 'Cerrado')`
      ).run(compId);

      // Asegurar columna reversed_poliza_id y crear póliza original (P1 cerrado), inversa válida (P2 abierto) y no ligada (P2 abierto)
      const cols = db.query('PRAGMA table_info(polizas)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'reversed_poliza_id')) {
        db.exec('ALTER TABLE polizas ADD COLUMN reversed_poliza_id TEXT NULL;');
      }

      db.prepare(
        `INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, created_at, reversed_poliza_id)
         VALUES (?, ?, 'EGRESO', 1, '2026-01-15', 2026, 1, 'Orig Ene', ?, 'ADD_AUTO', '2026-01-15', NULL)`
      ).run(origPolId, compId, uuid);
      db.prepare(
        `INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, created_at, reversed_poliza_id)
         VALUES (?, ?, 'EGRESO', 2, '2026-02-15', 2026, 2, 'Reverso en Feb', NULL, 'MANUAL', '2026-02-15', ?)`
      ).run(revPolId, compId, origPolId);
      db.prepare(
        `INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, created_at, reversed_poliza_id)
         VALUES (?, ?, 'EGRESO', 3, '2026-02-16', 2026, 2, 'No ligada', NULL, 'MANUAL', '2026-02-16', NULL)`
      ).run(badRevPolId, compId);

      db.prepare(
        `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, poliza_id, xml_raw)
         VALUES (?, ?, ?, '2026-01-15', 'I', 'RECIBIDO', 'A', '1', 'PROV010101AA1', 'Prov', 'R24010101AAA', 'R24', 'Concepto', '84111506', 'MXN', 1, 100, 0, 16, 0, 0, 116, 'PUE', '03', 'G03', 'CANCELADO', ?, '')`
      ).run(cfdiId, compId, uuid, origPolId);
      db.prepare(
        `INSERT INTO poliza_cfdis (id, company_id, poliza_id, cfdi_uuid) VALUES (?, ?, ?, ?)`
      ).run(`pc_${tag}`, compId, origPolId, uuid);

      // Sin reversePolizaId -> bloqueado por periodo 1 cerrado
      expect(() => unlinkReversedCancelledCfdisRepo(compId, [cfdiId])).toThrow(/CERRADO/);

      // Con reversePolizaId sin reversed_poliza_id -> bloqueado por periodo 1 cerrado
      expect(() => unlinkReversedCancelledCfdisRepo(compId, [cfdiId], badRevPolId)).toThrow(/CERRADO/);

      // Con reversePolizaId válido en periodo abierto (Febrero) vinculado vía reversed_poliza_id -> éxito
      const res = unlinkReversedCancelledCfdisRepo(compId, [cfdiId], revPolId);
      expect(res.unlinkedCount).toBe(1);

      const cfdiRow = db.query('SELECT poliza_id FROM cfdi_documents WHERE id = ?').get(cfdiId) as { poliza_id: string | null };
      expect(cfdiRow.poliza_id).toBeNull();
      const pcRow = db.query('SELECT id FROM poliza_cfdis WHERE poliza_id = ?').get(origPolId);
      expect(pcRow).toBeNull();
    } finally {
      db.prepare('DELETE FROM companies WHERE id = ?').run(compId);
    }

    // reverseCancelledCfdiPolizas en Febrero abierto revierte póliza de Enero y envía systemJobKey + reversedPolizaId
    const origPol = makePoliza({ id: 'pol-ene-closed', ejercicio: 2026, periodo: 1 });
    const drafts: Array<Record<string, unknown>> = [];
    const createdRev = makePoliza({ id: 'pol-feb-rev', ejercicio: 2026, periodo: 2, reversedPolizaId: 'pol-ene-closed' });
    const count = await reverseCancelledCfdiPolizas({
      companyId: 'comp-r24',
      currentYear: 2026,
      currentPeriod: 2,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [{ id: 'cfdi-canc-ene', uuid: 'CCCC3333-3333-4333-8333-333333333333', polizaId: 'pol-ene-closed' }],
      queryClient: new QueryClient(),
      getPolizasFn: async () => [origPol],
      createPolizaFn: async (d: unknown) => {
        drafts.push(d as Record<string, unknown>);
        return createdRev;
      },
      unlinkCfdiPolizas: async () => {},
      toast: { success: () => {}, info: () => {}, warning: () => {}, error: () => {} }
    });
    expect(count).toBe(1);
    expect(drafts[0]?.periodo).toBe(2);
    expect(drafts[0]?.reversedPolizaId).toBe('pol-ene-closed');
    expect(drafts[0]?.systemJobKey).toBe('REVERSE:pol-ene-closed');
  });

  it('6. [Multi-RFC Quick Wins] useCfdiFilters, CfdiDropzoneBar y useAddCfdiMutations aislan estado al cambiar empresa/periodo', () => {
    const filtersSrc = read('src/views/cfdi/useCfdiFilters.ts');
    expect(filtersSrc).toContain("setSearchQuery('')");
    expect(filtersSrc).toContain("setTab('ALL')");
    expect(filtersSrc).toContain("setTipoFilter('ALL')");
    expect(filtersSrc).toContain("setStatusSatFilter('ALL')");
    expect(filtersSrc).toContain("setMetodoFilter('ALL')");
    expect(filtersSrc).toContain("setFormaPagoFilter('ALL')");

    const dropzoneSrc = readVaultComponent('CfdiDropzoneBar');
    expect(dropzoneSrc).toContain('setConfirmBatchPoliza(false)');
    expect(dropzoneSrc).toContain('[activeCompanyId, currentYear, currentPeriod]');

    const mutSrc = readVaultComponent('useAddCfdiMutations');
    expect(mutSrc).toContain('if (latestCompanyIdRef.current !== res.targetCompanyId) return;');
    expect(mutSrc).toContain('if (latestCompanyIdRef.current !== targetCompanyId) return;');
    expect(mutSrc).toContain('const targetCompanyId = activeCompanyId;');
  });

  it('7. Invariantes del repo: <= 350 líneas y cero ": any" en todos los archivos propios', () => {
    const ownedFiles = [
      'src/shared/engine/auto-poliza-related.ts',
      'src/shared/engine/auto-poliza-related-guard.ts',
      'src/server/routes/cfdi.routes.ts',
      'src/server/repositories/cfdi-unlink.repo.ts',
      'src/views/cfdi/useCfdiEfosState.ts',
      'src/views/cfdi/cfdiContabilizarOptions.ts',
      'src/views/cfdi/CfdiEfosBanner.tsx',
      'src/views/cfdi/CfdiContabilizarModal.tsx',
      'src/lib/services/cfdi-reversal.service.ts',
      'src/views/cfdi/useCfdiFilters.ts',
      'src/views/cfdi/useAddCfdiMutations.ts',
      'src/views/cfdi/CfdiDropzoneBar.tsx',
      'src/views/polizas/polizaEditorHelpers.ts',
      'src/views/polizas/usePolizasMutations.ts'
    ];
    for (const f of ownedFiles) {
      const src = read(f);
      const lineCount = src.replace(/\r?\n$/, '').split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(/:\s*any\b/.test(src)).toBe(false);
    }
  });
});
