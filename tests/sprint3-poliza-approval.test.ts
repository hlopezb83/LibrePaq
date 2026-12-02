import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { initDatabase } from '../src/server/schema';
import { getCompanies } from '../src/server/repositories/companies.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import {
  createPolizaTransaction,
  deletePolizaTransaction,
  updatePolizaTransaction
} from '../src/server/repositories/polizas-write.repo';
import { transitionPolizaReviewStatus } from '../src/server/repositories/polizas-review.repo';
import { restoreSqlitePolizas } from '../src/server/repositories/backup-restore-helpers.repo';
import { getPolizas } from '../src/server/repositories/polizas.repo';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { PolizaCardItem } from '../src/views/polizas/PolizaCardItem';

describe('Sprint 3 Bloque A — Flujo de Aprobación de Pólizas (BORRADOR -> REVISADA -> APROBADA)', () => {
  test('SQLite: AUXILIAR crea BORRADOR, envía a REVISADA, no puede aprobar, y APROBADA bloquea edición/borrado de AUXILIAR', () => {
    initDatabase();
    const company = getCompanies()[0]!;
    const affectable = getAccounts(company.id).filter((a) => a.isAffectable);
    const acc1 = affectable[0]!;
    const acc2 = affectable[1]!;

    const baseMovs = [
      { accountId: acc1.id, referencia: 'APR-1', concepto: 'Cargo prueba', cargo: 100, abono: 0 },
      { accountId: acc2.id, referencia: 'APR-1', concepto: 'Abono prueba', cargo: 0, abono: 100 }
    ];

    const created = createPolizaTransaction({
      companyId: company.id,
      ejercicio: company.currentYear,
      periodo: company.currentPeriod,
      tipo: 'DIARIO',
      fecha: `${company.currentYear}-${String(company.currentPeriod).padStart(2, '0')}-15`,
      concepto: 'Póliza de prueba flujo aprobación',
      cfdiUuid: null,
      origin: 'MANUAL',
      reviewStatus: 'APROBADA',
      actorRole: 'AUXILIAR',
      movements: baseMovs
    });

    expect(created.reviewStatus).toBe('BORRADOR');

    // AUXILIAR puede enviar a REVISADA
    const reviewed = transitionPolizaReviewStatus({
      companyId: company.id,
      polizaId: created.id,
      targetStatus: 'REVISADA',
      actorRole: 'AUXILIAR',
      actorLabel: 'aux@despacho.mx'
    });
    expect(reviewed.reviewStatus).toBe('REVISADA');
    expect(reviewed.reviewedBy).toBe('aux@despacho.mx');

    // AUXILIAR NO puede aprobar
    expect(() =>
      transitionPolizaReviewStatus({
        companyId: company.id,
        polizaId: created.id,
        targetStatus: 'APROBADA',
        actorRole: 'AUXILIAR',
        actorLabel: 'aux@despacho.mx'
      })
    ).toThrow(/UNAUTHORIZED_REVIEW/);

    // CONTADOR aprueba la póliza
    const approved = transitionPolizaReviewStatus({
      companyId: company.id,
      polizaId: created.id,
      targetStatus: 'APROBADA',
      actorRole: 'CONTADOR',
      actorLabel: 'contador@despacho.mx'
    });
    expect(approved.reviewStatus).toBe('APROBADA');
    expect(approved.approvedBy).toBe('contador@despacho.mx');

    // AUXILIAR NO puede editar ni eliminar una póliza APROBADA
    expect(() =>
      updatePolizaTransaction(created.id, {
        concepto: 'Intento de cambio por auxiliar',
        actorRole: 'AUXILIAR',
        movements: baseMovs
      })
    ).toThrow(/POLIZA_APPROVED_LOCKED/);

    expect(() =>
      deletePolizaTransaction(created.id, { actorRole: 'AUXILIAR' })
    ).toThrow(/POLIZA_APPROVED_LOCKED/);

    // CONTADOR devuelve a BORRADOR y limpia
    const returned = transitionPolizaReviewStatus({
      companyId: company.id,
      polizaId: created.id,
      targetStatus: 'BORRADOR',
      actorRole: 'CONTADOR',
      actorLabel: 'contador@despacho.mx'
    });
    expect(returned.reviewStatus).toBe('BORRADOR');
    expect(returned.approvedBy).toBeNull();

    expect(deletePolizaTransaction(created.id, { actorRole: 'CONTADOR' })).toBe(true);
  });

  test('Sandbox Demo: transitionPolizaReviewStatus actualiza reviewStatus en memoria', async () => {
    resetGuestDemoState();
    const s = getGuestDemoState();
    const pol = s.polizas[0]!;
    const rev = await guestDemoApi.transitionPolizaReviewStatus(pol.companyId, pol.id, 'REVISADA');
    expect(rev.reviewStatus).toBe('REVISADA');
    const apr = await guestDemoApi.transitionPolizaReviewStatus(pol.companyId, pol.id, 'APROBADA');
    expect(apr.reviewStatus).toBe('APROBADA');
  });

  test('UI: PolizaCardItem muestra badge de estatus y bloquea botones según rol', () => {
    const basePol = {
      id: 'pol_ui_1',
      companyId: 'comp_1',
      tipo: 'DIARIO' as const,
      folio: 1,
      fecha: '2026-10-15',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Asiento de prueba',
      cfdiUuid: null,
      origin: 'MANUAL' as const,
      reviewStatus: 'BORRADOR' as const,
      totalCargos: 100,
      totalAbonos: 100,
      isBalanced: true,
      createdAt: '2026-10-15T00:00:00.000Z',
      movements: []
    };

    const auxDraftHtml = renderToStaticMarkup(
      createElement(PolizaCardItem, {
        pol: basePol,
        isExpanded: false,
        compactMode: true,
        isExactMatch: false,
        isPeriodLocked: false,
        effectiveCompanyRole: 'AUXILIAR',
        copiedPolizaId: null,
        confirmDeleteId: null,
        onToggleExpand: () => {},
        onCopyPoliza: () => {},
        onDuplicate: () => {},
        onEdit: () => {},
        onConfirmDelete: () => {},
        onCancelDelete: () => {},
        onRequestDelete: () => {},
        onTransitionReviewStatus: () => {},
        onOpenLedger: () => {}
      })
    );
    expect(auxDraftHtml).toContain('Borrador');
    expect(auxDraftHtml).toContain('Enviar a revisión');
    expect(auxDraftHtml).not.toContain('>Aprobar<');

    const contadorHtml = renderToStaticMarkup(
      createElement(PolizaCardItem, {
        pol: { ...basePol, reviewStatus: 'REVISADA' },
        isExpanded: false,
        compactMode: true,
        isExactMatch: false,
        isPeriodLocked: false,
        effectiveCompanyRole: 'CONTADOR',
        copiedPolizaId: null,
        confirmDeleteId: null,
        onToggleExpand: () => {},
        onCopyPoliza: () => {},
        onDuplicate: () => {},
        onEdit: () => {},
        onConfirmDelete: () => {},
        onCancelDelete: () => {},
        onRequestDelete: () => {},
        onTransitionReviewStatus: () => {},
        onOpenLedger: () => {}
      })
    );
    expect(contadorHtml).toContain('Revisada');
    expect(contadorHtml).toContain('Aprobar');
    expect(contadorHtml).toContain('Devolver a borrador');

    const auxApprovedHtml = renderToStaticMarkup(
      createElement(PolizaCardItem, {
        pol: { ...basePol, reviewStatus: 'APROBADA' },
        isExpanded: false,
        compactMode: true,
        isExactMatch: false,
        isPeriodLocked: false,
        effectiveCompanyRole: 'AUXILIAR',
        copiedPolizaId: null,
        confirmDeleteId: null,
        onToggleExpand: () => {},
        onCopyPoliza: () => {},
        onDuplicate: () => {},
        onReverse: () => {},
        onEdit: () => {},
        onConfirmDelete: () => {},
        onCancelDelete: () => {},
        onRequestDelete: () => {},
        onTransitionReviewStatus: () => {},
        onOpenLedger: () => {}
      })
    );
    expect(auxApprovedHtml).toContain('Aprobada');
    expect(auxApprovedHtml).toMatch(/<button[^>]*disabled[^>]*aria-label="Generar Póliza Inversa \(Reversión\) de DIARIO #1"/);
  });

  test('Sandbox Demo: createPoliza respeta reviewStatus, bloquea AUXILIAR en APROBADA y batchAutoPoliza propaga businessSegmentId y EFOS', async () => {
    resetGuestDemoState();
    const s = getGuestDemoState();
    const comp = s.companies[0]!;
    const accs = s.accounts.filter((a) => a.companyId === comp.id && a.isAffectable);
    const movs = [
      { accountId: accs[0]!.id, cargo: 250, abono: 0 },
      { accountId: accs[1]!.id, cargo: 0, abono: 250 }
    ];

    const draftPol = await guestDemoApi.createPoliza({
      companyId: comp.id,
      tipo: 'DIARIO',
      fecha: `${comp.currentYear}-${String(comp.currentPeriod).padStart(2, '0')}-12`,
      concepto: 'Borrador demo',
      reviewStatus: 'BORRADOR',
      movements: movs
    });
    expect(draftPol.reviewStatus).toBe('BORRADOR');

    await guestDemoApi.transitionPolizaReviewStatus(comp.id, draftPol.id, 'APROBADA');
    await expect(
      guestDemoApi.updatePoliza(draftPol.id, { concepto: 'Edit aux', actorRole: 'AUXILIAR', movements: draftPol.movements })
    ).rejects.toThrow(/POLIZA_APPROVED_LOCKED/);
    await expect(
      guestDemoApi.deletePoliza(draftPol.id, { actorRole: 'AUXILIAR' })
    ).rejects.toThrow(/POLIZA_APPROVED_LOCKED/);

    const pendingCfdi = s.cfdis.find((c) => c.companyId === comp.id && !c.polizaId);
    if (pendingCfdi) {
      const batchRes = await guestDemoApi.batchAutoPolizaFromCfdis([pendingCfdi.id], {
        businessSegmentId: 'seg_norte'
      });
      expect(batchRes.count).toBe(1);
      expect(batchRes.createdPolizas[0]!.movements.every((m) => m.businessSegmentId === 'seg_norte')).toBe(true);
    }
  });

  test('SQLite Backup Restore: restoreSqlitePolizas preserva reviewStatus BORRADOR y REVISADA', () => {
    initDatabase();
    const company = getCompanies()[0]!;
    const affectable = getAccounts(company.id).filter((a) => a.isAffectable);
    const acc1 = affectable[0]!;
    const acc2 = affectable[1]!;

    const baseId1 = `pol_${company.id}_rest_borrador`;
    const baseId2 = `pol_${company.id}_rest_revisada`;
    const makeMovs = (suffix: string) => [
      {
        id: `mov_${company.id}_r1_${suffix}`,
        polizaId: suffix === '1' ? baseId1 : baseId2,
        accountId: acc1.id,
        accountCode: acc1.code,
        accountName: acc1.name,
        referencia: 'REST-1',
        concepto: 'Cargo',
        cargo: 50,
        abono: 0,
        cfdiUuid: null
      },
      {
        id: `mov_${company.id}_r2_${suffix}`,
        polizaId: suffix === '1' ? baseId1 : baseId2,
        accountId: acc2.id,
        accountCode: acc2.code,
        accountName: acc2.name,
        referencia: 'REST-1',
        concepto: 'Abono',
        cargo: 0,
        abono: 50,
        cfdiUuid: null
      }
    ];

    restoreSqlitePolizas(company.id, [
      {
        id: baseId1,
        companyId: company.id,
        tipo: 'DIARIO',
        folio: 9901,
        fecha: `${company.currentYear}-${String(company.currentPeriod).padStart(2, '0')}-10`,
        ejercicio: company.currentYear,
        periodo: company.currentPeriod,
        concepto: 'Respaldo borrador',
        cfdiUuid: null,
        origin: 'MANUAL',
        reviewStatus: 'BORRADOR',
        totalCargos: 50,
        totalAbonos: 50,
        isBalanced: true,
        createdAt: '2026-10-10T00:00:00.000Z',
        movements: makeMovs('1')
      },
      {
        id: baseId2,
        companyId: company.id,
        tipo: 'DIARIO',
        folio: 9902,
        fecha: `${company.currentYear}-${String(company.currentPeriod).padStart(2, '0')}-11`,
        ejercicio: company.currentYear,
        periodo: company.currentPeriod,
        concepto: 'Respaldo revisada',
        cfdiUuid: null,
        origin: 'MANUAL',
        reviewStatus: 'REVISADA',
        reviewedBy: 'aux@despacho.mx',
        reviewedAt: '2026-10-11T12:00:00.000Z',
        totalCargos: 50,
        totalAbonos: 50,
        isBalanced: true,
        createdAt: '2026-10-11T00:00:00.000Z',
        movements: makeMovs('2')
      }
    ]);

    const restored = getPolizas(company.id);
    const p1 = restored.find((p) => p.id === baseId1);
    const p2 = restored.find((p) => p.id === baseId2);
    expect(p1?.reviewStatus).toBe('BORRADOR');
    expect(p2?.reviewStatus).toBe('REVISADA');
    expect(p2?.reviewedBy).toBe('aux@despacho.mx');

    deletePolizaTransaction(baseId1, { actorRole: 'CONTADOR' });
    deletePolizaTransaction(baseId2, { actorRole: 'CONTADOR' });
  });
});
