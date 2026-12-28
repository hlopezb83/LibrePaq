import { useState } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { Plug } from 'lucide-react';
import { getButtonClasses, LoadingState, PageHeader } from '../../components/ui';
import type { Company } from '../../shared/types';
import { RecepcionBancaria } from './RecepcionBancaria';

export function useConsultaOrigen(company: Company, bankActor: string | false | undefined | null,
  hint: string | undefined, configure: (() => void) | undefined) {
  const router = useRouter({ warn: false });
  const [receipt] = useState(() => {
    const params = router?.state.location.search;
    return params?.empresaBanco === company.id && params.mesBanco && Number(params.mesBanco.slice(0, 4)) < 9999
      ? { month: params.mesBanco, id: params.acuse, bank: params.cuentaOrigen, version: params.versionAcuse } : undefined;
  });
  const [bankMonth, setBankMonth] = useState(receipt?.month);
  const bankPanel = bankActor && <RecepcionBancaria
        initialMonth={bankMonth} focusVersion={receipt?.version} focusReceipt={receipt?.month === bankMonth ? receipt?.id : undefined}
        originBank={receipt?.bank} readOnly={!!receipt?.bank}
        remember={(mesBanco, acuse) => {
          setBankMonth(mesBanco);
          if (router) void router.navigate({ to: '/integraciones/librecarga', replace: true, resetScroll: false,
            search: { empresaBanco: company.id, mesBanco, acuse, cuentaOrigen: receipt?.bank,
              versionAcuse: acuse && acuse === receipt?.id ? receipt.version : undefined } });
        }}
        scope={{ company: company.id, actor: bankActor, year: company.currentYear, month: company.currentPeriod }}
        configure={receipt?.bank ? undefined : configure} />;
  const focusedView = receipt?.bank && <div className="space-y-4">
    <PageHeader icon={<Plug className="w-5 h-5" aria-hidden="true" />}
      title={<>{company.name} · <span className="font-mono">{company.rfc}</span></>}
      actions={<Link to="/integraciones/librecarga" search={{ empresaBanco: company.id, mesBanco: bankMonth }}
        className={getButtonClasses('secondary', 'sm')}>Ver todas las cuentas</Link>} />
    {bankPanel || <LoadingState title={hint} />}
  </div>;
  return { receipt, focusedView, bankPanel };
}
