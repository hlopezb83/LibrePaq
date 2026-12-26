import { useState } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import type { Company } from '../../shared/types';
import { RecepcionBancaria } from './RecepcionBancaria';

export function useConsultaOrigen(company: Company, bankActor: string | false | undefined | null,
  hint: string | undefined, configure: (() => void) | undefined) {
  const router = useRouter({ warn: false });
  const [receipt] = useState(() => {
    const params = router?.state.location.search;
    return params?.empresaBanco === company.id && params.mesBanco && Number(params.mesBanco.slice(0, 4)) < 9999
      ? { month: params.mesBanco, id: params.acuse, bank: params.cuentaOrigen } : undefined;
  });
  const [bankMonth, setBankMonth] = useState(receipt?.month);
  const bankPanel = bankActor && <RecepcionBancaria
        initialMonth={bankMonth} focusReceipt={receipt?.month === bankMonth ? receipt?.id : undefined}
        originBank={receipt?.bank} readOnly={!!receipt?.bank}
        remember={(mesBanco, acuse) => {
          setBankMonth(mesBanco);
          if (router) void router.navigate({ to: '/integraciones/librecarga', replace: true, resetScroll: false,
            search: { empresaBanco: company.id, mesBanco, acuse, cuentaOrigen: receipt?.bank } });
        }}
        scope={{ company: company.id, actor: bankActor, year: company.currentYear, month: company.currentPeriod }}
        configure={receipt?.bank ? undefined : configure} />;
  const focusedView = receipt?.bank && <main className="mx-auto max-w-5xl space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="font-semibold">{company.name} · {company.rfc}</h1>
      <Link to="/integraciones/librecarga" search={{ empresaBanco: company.id, mesBanco: bankMonth }}
        className="py-2 text-sm font-medium text-blue-800 underline">Ver todas las cuentas</Link>
    </div>
    {bankPanel || <p role="status">{hint}</p>}
  </main>;
  return { receipt, focusedView, bankPanel };
}
