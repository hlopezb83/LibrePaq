import { useLayoutEffect, useMemo } from 'react';
import { useToast } from '../context/ToastContext';
import { assertOperationalExercise } from '../lib/rebuild-protection';
import { canReadExerciseReports } from '../lib/rebuild-year';

// La pantalla puede conservar el resultado de una lectura anterior a la activación.
// Comprobar al pulsar y descartar cualquier respuesta que llegue a otra vista.
export function useEntregaOperativa(
  company: string | undefined, year: number | undefined, period: number | undefined, source: unknown, view = ''
) {
  const toast = useToast();
  const scope = useMemo(() => ({ active: true }), [company,year,period,source,view]);
  useLayoutEffect(() => {
    scope.active = true;
    return () => { scope.active = false; };
  }, [scope]);
  const current = () => scope.active;
  async function deliver<T>(action: () => T | Promise<T>) {
    if (!current()) return;
    if (canReadExerciseReports()) {
      try {
        if (!company || !year || !period) throw Error();
        await assertOperationalExercise(company,year);
      } catch {
        if (current()) toast.error('No se pudo confirmar el diario operativo. Actualiza el ejercicio antes de usar el informe oficial.');
        return;
      }
      if (!current() || !canReadExerciseReports()) return;
    }
    return action();
  }
  return { current, deliver };
}
