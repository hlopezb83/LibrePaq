import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { PeriodLockConfirmDialog } from '../src/components/shell/PeriodLockConfirmDialog';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { DashboardTrendSection } from '../src/views/dashboard/DashboardTrendSection';
import { PolizaEditorTitle } from '../src/views/polizas/PolizaEditorTitleBar';
import { PolizaMovementAmountCells } from '../src/views/polizas/PolizaMovementAmountCells';

const noop = () => undefined;

test('L06 y U01 · el cierre distingue verificación, error y conteo válido', () => {
  const render = (checking: boolean, failed: boolean, isPeriodLocked = false) =>
    renderToStaticMarkup(<PeriodLockConfirmDialog dialogRef={{ current: null }}
      isOpen isPeriodLocked={isPeriodLocked} companyName="Demo" companyRfc="AAA010101AAA"
      period={10} year={2026} isPending={false} onCancel={noop} onConfirm={noop}
      pendingCfdisCount={495} unreconciledBankLinesCount={1} preLockCheck={{ checking, failed, retry: noop }} />);
  expect(render(true, false)).toContain('Verificando comprobantes');
  const error = render(false, true);
  expect(error).toContain('No pudimos verificar los pendientes');
  expect(error).toContain('Reintentar');
  expect(error).toMatch(/<button[^>]*disabled[^>]*>[^<]*Sí, bloquear periodo/);
  expect(error).not.toContain('495 CFDI');
  expect(render(false, false)).toContain('1 movimiento(s) bancario(s)');
  expect(render(false, true, true)).not.toContain('No pudimos verificar');
});

test('U02 · una tendencia ausente ofrece reintento sin mostrar un saldo ficticio', () => {
  const html = renderToStaticMarkup(<DashboardTrendSection unavailable companyYear={2026}
    currentPeriod={10} monthlyTrend={[]} maxBar={0} onUpdatePeriod={noop} onRetry={noop} />);
  expect(html).toContain('Tendencia no disponible');
  expect(html).toContain('Reintentar');
  expect(html).not.toContain('$0');
});

test('U03 · cargo y abono conservan la cuenta incluso al desplazar la tabla', () => {
  const refs = { current: [] };
  const account = createMockCatalog().accounts.find(a => a.id === 'acc-bancos')!;
  const html = renderToStaticMarkup(<PolizaMovementAmountCells idx={0} movementsCount={2} isLastRow={false}
    difference={20} affectableAccounts={[account]} accountRefs={refs} cargoRefs={refs} abonoRefs={refs}
    mov={{ accountId: account.id, referencia: '', concepto: '', cargo: 20, abono: 0 }}
    setMovements={noop} applyBalanceToRow={noop} onRowFocus={noop} onDeleteRow={noop}
    autoBalanceDifference={noop} onLastRowSubmitFocus={noop} />);
  expect(html.split(account.code + ' · ' + account.name)).toHaveLength(3);
});

test('U04 · las dos modalidades del editor tienen título corto y folio o estado', () => {
  for (const id of [null, 'poliza']) {
    const html = renderToStaticMarkup(<PolizaEditorTitle editingPolizaId={id} isPeriodLocked={false}
      predictedNextFolio={51} tipo="DIARIO" />);
    expect(html).toContain(id ? 'Editar póliza' : 'Nueva póliza');
    expect(html).toContain(id ? 'Modo Edición' : 'DIARIO #51');
    expect(html).toContain(id ? 'Editar Póliza Contable' : 'Capturar Nueva Póliza Contable');
  }
});
