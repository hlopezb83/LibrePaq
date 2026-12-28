import { useEffect, useState } from 'react';
import { parseCalendarDate } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import type { CfdiDocument } from '../../shared/types';

type Alcance = 'CURRENT' | 'ALL';
export type VerMesPago = (row: CfdiDocument) => { mes: string; abrir: () => void } | undefined;

// Al consultar otro mes no se cambia el periodo de la empresa ni se habilitan escrituras.
export function useConsultaMesPago(company: string, year: number, activePeriod: number) {
  const [view, setView] = useState<{ company: string; year: number; activePeriod: number; month: number }>();
  const currentPeriod = view?.company === company && view.year === year && view.activePeriod === activePeriod
    ? view.month : activePeriod;
  const soloConsulta = currentPeriod !== activePeriod;
  useEffect(() => { setView(undefined); }, [company, year, activePeriod]);

  function controles(scope: Alcance, change: (next: Alcance) => void, clear: () => void, busy: boolean) {
    const setPeriodScope = (next: Alcance) => {
      if (soloConsulta) { setView(undefined); clear(); }
      change(next);
    };
    const verMesPago: VerMesPago = row => {
      if (busy || scope !== 'ALL' || !company || row.companyId !== company ||
          row.tipoComprobante !== 'P' || !row.fechaPago) return;
      const paid = parseCalendarDate(row.fechaPago);
      if (paid.year !== year || paid.isoDate !== row.fechaPago.slice(0, 10)) return;
      const mes = MESES_SAT.find(m => m.periodo === paid.month)?.nombre.toLowerCase();
      if (!mes) return;
      return {
        mes, abrir: () => {
          clear();
          setView(paid.month === activePeriod ? undefined : { company, year, activePeriod, month: paid.month });
          change('CURRENT');
        }
      };
    };
    return { setPeriodScope, verMesPago, soloConsulta, activePeriod };
  }
  return { currentPeriod, soloConsulta, controles };
}
