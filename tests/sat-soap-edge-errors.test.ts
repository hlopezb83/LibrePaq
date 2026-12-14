import { describe, expect, it } from 'bun:test';
import { extractSoapEdgeErrorMessage } from '../src/lib/supabase/supabase-soap-errors';

describe('Errores de la función de descarga SAT', () => {
  it('usa el error o mensaje informado por la función', async () => {
    for (const body of [{ error: 'Credencial inválida', message: 'Otro' }, { message: 'Credencial inválida' }]) {
      const error = Object.assign(new Error('Edge'), { context: Response.json(body) });
      expect(await extractSoapEdgeErrorMessage(error)).toBe('Credencial inválida');
    }
  });

  it('conserva el diagnóstico original si la respuesta no es JSON o no tiene mensaje', async () => {
    for (const context of [new Response('Error'), Response.json({}), undefined]) {
      const error = Object.assign(new Error('Sin respuesta'), { context });
      expect(await extractSoapEdgeErrorMessage(error)).toBe('Sin respuesta');
    }
    expect(await extractSoapEdgeErrorMessage(null)).toBe('Error de comunicación');
  });
});
