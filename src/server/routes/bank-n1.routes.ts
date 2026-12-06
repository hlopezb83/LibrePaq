import { Hono } from 'hono';
import { resolveRequestActor } from '../auth-actor';
import { extractBankStatementMovements, validateBankPdfRequest } from '../../../supabase/functions/extract-bank-statement/handler';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/accounting-engine';
import type { BankN1ApplyItem, BankN1MatchProposal } from '../../shared/types/bank-n1.types';
import { db } from '../connection';
import { addBankStatementLinesTransaction, getBankReconciliation } from '../repositories/bank.repo';
import {
  applyManyToOneMatchesRepo,
  ensureBankN1MatchesTable,
  listBankN1MatchesRepo,
  proposeManyToOneMatchesRepo
} from '../repositories/bank-n1.repo';
import {
  collectAllMatchedMovementIdsSqlite,
  isCompatibleBankMovementSign
} from '../repositories/bank-reconciliation-helpers';
import { assertPeriodOpen } from '../repositories/period-locks.repo';
import { resolveYearAndPeriod } from '../validators';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';

export const bankN1Routes = new Hono();

bankN1Routes.get('/companies/:companyId/bank-reconciliation/n-to-1', (c) => {
  const companyId = c.req.param('companyId');
  const accessErr = assertRouteCompanyAccess(c, companyId);
  if (accessErr) return accessErr;

  const company = getAuthorizedCompanyForRoute(c, companyId);
  if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

  const { year, period } = resolveYearAndPeriod(c.req.query('year'), c.req.query('period'), company);
  const accountId = c.req.query('accountId') || `${company.id}_102-01-001`;
  const maxGroupSize = c.req.query('maxGroupSize') ? Number(c.req.query('maxGroupSize')) : 5;
  const toleranceCents = c.req.query('toleranceCents') ? Number(c.req.query('toleranceCents')) : 5;

  const res = proposeManyToOneMatchesRepo(company.id, accountId, year, period, maxGroupSize, toleranceCents, resolveRequestActor(c));
  if (!res) return c.json({ error: 'Cuenta bancaria no encontrada' }, 404);
  return c.json(res);
});

bankN1Routes.post('/companies/:companyId/bank-reconciliation/n-to-1', async (c) => {
  try {
    const companyId = c.req.param('companyId');
    const accessErr = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (accessErr) return accessErr;

    const company = getAuthorizedCompanyForRoute(c, companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      accountId?: string;
      year?: number;
      period?: number;
      proposals?: Array<BankN1ApplyItem | BankN1MatchProposal>;
    };
    const accountId = body.accountId || `${company.id}_102-01-001`;
    const actor = resolveRequestActor(c);
    const items = Array.isArray(body.proposals) && body.proposals.length > 0
      ? body.proposals
      : proposeManyToOneMatchesRepo(company.id, accountId, body.year, body.period, 5, 5, actor)?.proposals ?? [];

    const applied = applyManyToOneMatchesRepo(company.id, accountId, items, body.year, body.period, actor);
    if (!applied) return c.json({ error: 'Cuenta bancaria no encontrada' }, 404);
    return c.json(applied);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

bankN1Routes.post('/companies/:companyId/bank-reconciliation/n-to-m', async (c) => {
  try {
    const companyId = c.req.param('companyId');
    const accessErr = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (accessErr) return accessErr;

    const company = getAuthorizedCompanyForRoute(c, companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      accountId?: string;
      year?: number;
      period?: number;
      items?: Array<{ bankLineIds: string[]; movementIds: string[] }>;
    };
    const accountId = body.accountId || `${company.id}_102-01-001`;
    const items = Array.isArray(body.items) ? body.items : [];
    const effectiveYear = body.year || company.currentYear;
    const effectivePeriod = body.period || company.currentPeriod;

    ensureBankN1MatchesTable(db);
    assertPeriodOpen(company.id, effectiveYear, effectivePeriod);
    const recon = getBankReconciliation(company.id, accountId, effectiveYear, effectivePeriod);
    if (!recon) return c.json({ error: 'Cuenta bancaria no encontrada' }, 404);

    const matchedLineIds: string[] = [];
    const globallyMatchedMovIds = collectAllMatchedMovementIdsSqlite(db, company.id);
    const selectLine = db.prepare(
      'SELECT id, ejercicio, periodo, cargo_banco, abono_banco, matched_movement_id FROM bank_statement_lines WHERE id = ? AND company_id = ? AND account_id = ?'
    );
    const selectMov = db.prepare(`
      SELECT m.id as movement_id, m.poliza_id, m.cargo, m.abono, p.ejercicio, p.periodo
      FROM poliza_movements m INNER JOIN polizas p ON p.id = m.poliza_id
      WHERE m.id = ? AND p.company_id = ? AND m.account_id = ?
    `);
    const updLine = db.prepare(
      'UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id = ? AND company_id = ? AND matched_movement_id IS NULL'
    );
    const insMatch = db.prepare(`
      INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(bank_line_id, movement_id) DO UPDATE SET
        poliza_id = excluded.poliza_id, matched_amount = excluded.matched_amount, created_at = datetime('now')
    `);

    db.transaction(() => {
      for (const item of items) {
        const lineIds = [...new Set((item.bankLineIds || []).filter(Boolean))];
        const movIds = [...new Set((item.movementIds || []).filter(Boolean))];
        if (lineIds.length === 0 || movIds.length === 0 || (lineIds.length < 2 && movIds.length < 2)) continue;
        const lines = lineIds.map((id) => selectLine.get(id, company.id, accountId) as {
          id: string; ejercicio: number; periodo: number; cargo_banco: number; abono_banco: number; matched_movement_id: string | null;
        } | null).filter((l): l is {
          id: string; ejercicio: number; periodo: number; cargo_banco: number; abono_banco: number; matched_movement_id: string | null;
        } => Boolean(l && !l.matched_movement_id));
        if (lines.length !== lineIds.length) continue;
        let pairDir: 'DEPOSIT' | 'WITHDRAWAL' | null = null;
        let bankCents = 0;
        for (const l of lines) {
          assertPeriodOpen(company.id, Number(l.ejercicio), Number(l.periodo));
          const cCents = toCents(Number(l.cargo_banco));
          const aCents = toCents(Number(l.abono_banco));
          assertAccountingInvariant(
            (aCents > 0 && cCents === 0) || (cCents > 0 && aCents === 0),
            'INVALID_BANK_AMOUNT',
            `La línea bancaria ${l.id} no tiene un importe válido en un solo sentido.`
          );
          const lineDir: 'DEPOSIT' | 'WITHDRAWAL' = aCents > 0 ? 'DEPOSIT' : 'WITHDRAWAL';
          assertAccountingInvariant(
            pairDir === null || pairDir === lineDir,
            'DIRECTION_MISMATCH',
            'Todas las líneas bancarias del grupo deben tener el mismo sentido (solo depósito o solo retiro).'
          );
          pairDir = lineDir;
          bankCents += aCents > 0 ? aCents : cCents;
        }

        const movs: Array<{ movementId: string; polizaId: string; amount: number; cents: number }> = [];
        let ok = true;
        const ref = lines[0]!;
        for (const mId of movIds) {
          if (globallyMatchedMovIds.has(mId)) { ok = false; break; }
          const mr = selectMov.get(mId, company.id, accountId) as {
            movement_id: string; poliza_id: string; cargo: number; abono: number; ejercicio: number; periodo: number;
          } | null;
          if (!mr) { ok = false; break; }
          assertPeriodOpen(company.id, Number(mr.ejercicio), Number(mr.periodo));
          const sc = isCompatibleBankMovementSign({
            cargoBanco: Number(ref.cargo_banco), abonoBanco: Number(ref.abono_banco),
            cargoContable: Number(mr.cargo), abonoContable: Number(mr.abono)
          });
          if (!sc.compatible || sc.bookAmountCents <= 0) { ok = false; break; }
          movs.push({ movementId: mr.movement_id, polizaId: mr.poliza_id, amount: fromCents(sc.bookAmountCents), cents: sc.bookAmountCents });
        }
        if (!ok || movs.length !== movIds.length) continue;
        const movCents = movs.reduce((s, m) => s + m.cents, 0);
        if (Math.abs(movCents - bankCents) > 5) continue;

        const primaryMov = movs[0]!;
        let claimed = 0;
        for (const l of lines) { claimed += updLine.run(primaryMov.movementId, l.id, company.id).changes; }
        if (claimed !== lines.length) throw new Error('CONCURRENT_MATCH_CONFLICT');
        if (lines.length === 1) {
          for (const m of movs) {
            insMatch.run(`bsm_${crypto.randomUUID().slice(0, 12)}`, company.id, lines[0]!.id, m.movementId, m.polizaId, m.amount);
            globallyMatchedMovIds.add(m.movementId);
          }
          matchedLineIds.push(lines[0]!.id);
        } else {
          for (const l of lines) {
            const amt = fromCents(Math.max(toCents(Number(l.cargo_banco)), toCents(Number(l.abono_banco))));
            insMatch.run(`bsm_${crypto.randomUUID().slice(0, 12)}`, company.id, l.id, primaryMov.movementId, primaryMov.polizaId, amt);
            matchedLineIds.push(l.id);
          }
          for (const m of movs.slice(1)) {
            insMatch.run(`bsm_${crypto.randomUUID().slice(0, 12)}`, company.id, lines[0]!.id, m.movementId, m.polizaId, 0);
            globallyMatchedMovIds.add(m.movementId);
          }
          globallyMatchedMovIds.add(primaryMov.movementId);
        }
      }
    })();

    return c.json({
      appliedCount: matchedLineIds.length,
      matchedLineIds,
      matches: listBankN1MatchesRepo(company.id),
      reconciliation: getBankReconciliation(company.id, accountId, effectiveYear, effectivePeriod)
    });
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

bankN1Routes.post('/companies/:companyId/bank-reconciliation/import-pdf-lines', async (c) => {
  try {
    const companyId = c.req.param('companyId');
    const accessErr = assertRouteCompanyAccess(c, companyId, { requireWrite: true });
    if (accessErr) return accessErr;

    const company = getAuthorizedCompanyForRoute(c, companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

    const body = (await c.req.json()) as {
      accountId?: string;
      lines?: Array<Record<string, unknown>>;
    };
    const accountId = body.accountId || `${company.id}_102-01-001`;
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    const normalized = rawLines.map((l) => ({
      fecha: typeof l.fecha === 'string' ? l.fecha : undefined,
      referencia: typeof l.referencia === 'string' ? l.referencia : undefined,
      descripcion: typeof l.descripcion === 'string' ? l.descripcion : undefined,
      cargoBanco: Number(l.cargoBanco ?? l.cargo ?? 0),
      abonoBanco: Number(l.abonoBanco ?? l.abono ?? 0)
    }));

    const reconciliation = addBankStatementLinesTransaction(company, accountId, normalized);
    if (!reconciliation) return c.json({ error: 'Cuenta bancaria no encontrada' }, 404);
    return c.json(reconciliation, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

bankN1Routes.post('/companies/:companyId/bank-reconciliation/extract-pdf', async (c) => {
  const companyId = c.req.param('companyId');
  const accessErr = assertRouteCompanyAccess(c, companyId, { requireWrite: true });
  if (accessErr) return accessErr;

  const body = (await c.req.json().catch(() => ({}))) as { data?: unknown; mimeType?: unknown };
  const invalid = validateBankPdfRequest(body.data, body.mimeType);
  if (invalid) {
    const status = invalid === 'FILE_TOO_LARGE' ? 413 : 400;
    return c.json({ ok: false, code: invalid, error: 'Archivo PDF inválido o excede 10 MB.' }, status);
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const result = await extractBankStatementMovements(body.data as string, body.mimeType as string, apiKey);
  if (!result.ok) {
    const status = result.code === 'AI_NOT_CONFIGURED' ? 500 : result.code === 'INVALID_DOCUMENT' ? 422 : 503;
    return c.json({ ok: false, code: result.code, error: `Error IA (${result.code})` }, status);
  }
  return c.json(result);
});
