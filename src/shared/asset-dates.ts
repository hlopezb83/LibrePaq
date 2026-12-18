import { parseCalendarDate } from './date-utils';

export function assertAssetDates(acquired: string, retired?: string | null): void {
  for (const date of retired == null ? [acquired] : [acquired, retired]) {
    if (!date || parseCalendarDate(date).isoDate !== date) {
      throw new Error('Fecha de activo inválida. Usa una fecha válida en formato AAAA-MM-DD.');
    }
  }
  if (retired && retired < acquired) throw new Error('La fecha de baja no puede ser anterior a la adquisición.');
}
