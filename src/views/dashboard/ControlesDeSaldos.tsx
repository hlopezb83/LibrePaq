import { Link } from '@tanstack/react-router';
import { ArrowRight, Landmark, Scale } from 'lucide-react';
import { formatCurrency } from '../../lib/formatters';
import { Kbd, getButtonClasses } from '../../components/ui';
import { DashboardAuditCard } from './DashboardAuditCard';
import type { useControlesDeCierre } from './DashboardAuditBar';

export function ControlesDeSaldos(estado: ReturnType<typeof useControlesDeCierre>) {
  const {
    kpis, isBankReconciled, bankRec, isBankRecLoading, isBankRecError, isTrialBalanced,
    trialBalanceSummary, hasActivity, hasBankActivity, bankTone, trialTone
  } = estado;
  return (
    <>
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
    </>
  );
}
