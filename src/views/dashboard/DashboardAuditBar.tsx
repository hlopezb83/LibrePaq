import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  FileCode2,
  Landmark,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap
} from 'lucide-react';
import { formatCurrency } from '../../lib/formatters';
import { Button, Kbd, SectionCard, StatusBadge, getButtonClasses } from '../../components/ui';
import type {
  BankReconciliationResponse,
  CfdiDocument,
  DashboardSummary,
  DashboardTrialBalanceSummary
} from '../../shared/types';
import { DashboardAuditCard, type AuditCardTone } from './DashboardAuditCard';
import type { EfosDashboardSummary } from './dashboardHelpers';

export interface DashboardAuditBarProps {
  mesActualNombre: string;
  companyYear: number;
  kpis: DashboardSummary['kpis'];
  isBankReconciled: boolean;
  bankRec: BankReconciliationResponse | null | undefined;
  isBankRecLoading?: boolean;
  isBankRecError?: boolean;
  isTrialBalanced: boolean;
  trialBalanceSummary: DashboardTrialBalanceSummary | null | undefined;
  pendingCfdis: CfdiDocument[];
  efosSummary?: EfosDashboardSummary;
  isBatchAutoPolizaPending: boolean;
  isSingleAutoPolizaPending?: boolean;
  onBatchAutoPoliza: (ids: string[]) => void;
  isPeriodLocked?: boolean;
  isReadOnly?: boolean;
}

export function DashboardAuditBar({
  mesActualNombre,
  companyYear,
  kpis,
  isBankReconciled,
  bankRec,
  isBankRecLoading = false,
  isBankRecError = false,
  isTrialBalanced,
  trialBalanceSummary,
  pendingCfdis,
  efosSummary,
  isBatchAutoPolizaPending,
  isSingleAutoPolizaPending = false,
  onBatchAutoPoliza,
  isPeriodLocked = false,
  isReadOnly = false
}: DashboardAuditBarProps) {
  const hasActivity = kpis.totalPolizasPeriodo > 0 || kpis.cfdisTotalesPeriodo > 0;
  const hasBankActivity = Boolean(
    bankRec && (bankRec.statementLines.length > 0 || bankRec.bookMovements.length > 0)
  );
  const isTruncatedPending =
    pendingCfdis.length > 0 && kpis.cfdisPendientesContabilizar > pendingCfdis.length;
  const efosCount = efosSummary?.efosCount ?? 0;

  const addTone: AuditCardTone =
    kpis.cfdisPendientesContabilizar > 0
      ? 'warning'
      : kpis.cfdisTotalesPeriodo === 0
      ? 'neutral'
      : 'success';

  const bankTone: AuditCardTone =
    isBankRecLoading || isBankRecError || !hasBankActivity
      ? 'neutral'
      : !isBankReconciled
      ? 'warning'
      : 'success';

  const trialTone: AuditCardTone = !isTrialBalanced
    ? 'danger'
    : !hasActivity
    ? 'neutral'
    : 'success';

  return (
    <SectionCard
      icon={<Zap className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      title={`Auditoría y Tareas Prioritarias del Periodo (${mesActualNombre} ${companyYear})`}
      subtitle="Acceso directo en 1 clic a los módulos con comprobantes o partidas pendientes"
      actions={
        <Link
          to="/fiscal-bancos"
          search={{ tab: 'PADRON_RFC' } as unknown as Record<string, string>}
          title={
            efosCount > 0
              ? `Se detectaron ${efosCount} RFC(s) señalados en lista negra SAT Art. 69-B. Haz clic para auditar en Padrón RFC.`
              : 'Consultar Padrón RFC y verificación preventiva Lista 69-B del SAT'
          }
          className="inline-flex rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <StatusBadge
            tone={efosCount > 0 ? 'red' : 'slate'}
            icon={
              efosCount > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
              )
            }
          >
            {efosCount > 0 ? `Alerta Art. 69-B: ${efosCount} EFOS` : 'Padrón Art. 69-B: 0 EFOS'}
          </StatusBadge>
        </Link>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <DashboardAuditCard
          icon={FileCode2}
          title="CFDIs en Bóveda ADD"
          tone={addTone}
          badgeText={
            kpis.cfdisPendientesContabilizar > 0
              ? `${kpis.cfdisPendientesContabilizar} pendientes`
              : kpis.cfdisTotalesPeriodo === 0
              ? 'Sin CFDIs'
              : '100% Contabilizado'
          }
          description={
            kpis.cfdisPendientesContabilizar > 0 ? (
              <>
                Existen{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {kpis.cfdisPendientesContabilizar}
                </strong>{' '}
                archivos XML esperando ser contabilizados en póliza.
                {isTruncatedPending && (
                  <span className="block mt-1 text-[11px] font-medium text-amber-900">
                    Mostrando {pendingCfdis.length} de {kpis.cfdisPendientesContabilizar} pendientes.
                  </span>
                )}
              </>
            ) : kpis.cfdisTotalesPeriodo === 0 ? (
              'Aún no hay archivos XML CFDI 4.0 registrados en este periodo contable.'
            ) : (
              'Todos los archivos XML CFDI 4.0 del periodo han sido transformados en pólizas cuadradas.'
            )
          }
          footerLeft={
            kpis.cfdisPendientesContabilizar >= 1 && pendingCfdis.length > 0 ? (
              <Button
                variant="primary"
                size="sm"
                loading={isBatchAutoPolizaPending}
                disabled={isBatchAutoPolizaPending || isSingleAutoPolizaPending || isPeriodLocked || isReadOnly}
                onClick={() => onBatchAutoPoliza(pendingCfdis.map((c) => c.id))}
                title={
                  isReadOnly
                    ? 'Modo solo lectura: no tienes permisos para generar pólizas'
                    : isPeriodLocked
                    ? 'Periodo cerrado con candado fiscal'
                    : isSingleAutoPolizaPending || isBatchAutoPolizaPending
                    ? 'Procesando generación de pólizas contables...'
                    : isTruncatedPending
                    ? `Generar pólizas del lote mostrado (${pendingCfdis.length} de ${kpis.cfdisPendientesContabilizar} pendientes)`
                    : `Generar pólizas de los ${pendingCfdis.length} archivos XML pendientes en 1 clic`
                }
                leftIcon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
              >
                {isBatchAutoPolizaPending
                  ? 'Contabilizando...'
                  : `Contabilizar lote (${pendingCfdis.length})`}
              </Button>
            ) : (
              <span className="text-[11px] font-mono text-slate-600">
                Atajo: <Kbd>Alt+2</Kbd>
              </span>
            )
          }
          footerRight={
            <Link to="/add" className={getButtonClasses('secondary', 'sm')}>
              <span>Ir al ADD (Alt+2)</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          }
        />

        <DashboardAuditCard
          icon={Landmark}
          title="Conciliación Bancaria"
          tone={bankTone}
          badgeText={
            isBankRecLoading
              ? 'Verificando...'
              : isBankRecError
              ? 'No disponible'
              : !hasBankActivity
              ? 'Sin movimientos'
              : !isBankReconciled
              ? `${
                  (bankRec?.summary.movimientosPendientesBanco ?? 0) +
                  (bankRec?.summary.movimientosPendientesLibros ?? 0)
                } por conciliar`
              : 'Conciliado 100%'
          }
          description={
            isBankRecLoading ? (
              'Consultando extractos bancarios y movimientos en libros del periodo...'
            ) : isBankRecError ? (
              'No fue posible obtener el estado de conciliación bancaria en este momento.'
            ) : !hasBankActivity ? (
              'Importa tu estado de cuenta bancario o registra pólizas de bancos para conciliar el periodo.'
            ) : !isBankReconciled ? (
              'Partidas bancarias pendientes de cruzar con libros. Cruza depósitos y cheques para cerrar bancos.'
            ) : (
              <>
                Extracto bancario verificado contra libro mayor. Saldo disponible:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {formatCurrency(kpis.efectivoBancos)}
                </strong>
                .
              </>
            )
          }
          footerLeft={
            <span className="text-[11px] font-mono text-slate-600">
              Atajo: <Kbd>Alt+5</Kbd>
            </span>
          }
          footerRight={
            <Link
              to="/fiscal-bancos"
              className={
                bankTone === 'warning'
                  ? getButtonClasses('primary', 'sm', 'bg-amber-700 hover:bg-amber-800')
                  : bankTone === 'success'
                  ? getButtonClasses('export-outline', 'sm')
                  : getButtonClasses('secondary', 'sm')
              }
            >
              <span>
                {bankTone === 'neutral'
                  ? 'Ir a Bancos'
                  : bankTone === 'warning'
                  ? 'Conciliar Bancos'
                  : 'Ver Cédula Bancaria'}
              </span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          }
        />

        <DashboardAuditCard
          icon={Scale}
          title="Balanza de Comprobación"
          tone={trialTone}
          badgeText={
            !isTrialBalanced
              ? 'Descuadrada'
              : !hasActivity
              ? 'Sin movimientos'
              : 'Partida Doble'
          }
          description={
            !isTrialBalanced ? (
              <>
                Alerta: Existe una discrepancia de{' '}
                <strong className="font-mono tabular-nums text-red-900">
                  {formatCurrency(trialBalanceSummary?.difference || 0)}
                </strong>{' '}
                entre cargos y abonos del mes.
              </>
            ) : !hasActivity ? (
              'Captura pólizas o contabiliza archivos XML para generar movimientos en tu Balanza de Comprobación.'
            ) : (
              'Sumas iguales en Cargos y Abonos verificadas. Lista para exportar en XML SAT Anexo 24.'
            )
          }
          footerLeft={
            <span className="text-[11px] font-mono text-slate-600">
              Atajo: <Kbd>Alt+6</Kbd>
            </span>
          }
          footerRight={
            <Link
              to="/reportes"
              className={
                !isTrialBalanced
                  ? getButtonClasses('danger', 'sm')
                  : !hasActivity
                  ? getButtonClasses('secondary', 'sm')
                  : getButtonClasses('export-outline', 'sm')
              }
            >
              <span>{!isTrialBalanced ? 'Auditar Descuadre' : 'Ver Balanza Anexo 24'}</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          }
        />
      </div>
    </SectionCard>
  );
}
