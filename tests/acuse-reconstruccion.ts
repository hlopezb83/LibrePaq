import { expect, spyOn } from 'bun:test';
import * as pilot from '../src/lib/rebuild-year';
import { withLocalQueries } from './supabase-lecturas-locales';

type Pendiente = {
  company: string; year: number; book: string; revision: number;
  digest: string; pending: { packet: string } | null;
};

export async function comprobarDevolucion(
  vista: Pendiente, devolver: (motivo: string) => Promise<unknown>, mensaje: string, ocupado = mensaje,
) {
  const { company, year, book, revision, digest } = vista;
  const packet = vista.pending!.packet;
  const motivo = 'Devolver CFD'; // mínimo de doce caracteres
  const permiso = spyOn(pilot, 'canReadExerciseReports').mockReturnValue(false);
  let llamadas = 0;
  let error = '';
  let cambios: Record<string, unknown> = {};
  const acuse = { company, year, book, simulation: true, step: 'reject', packet, revision: revision + 1 };
  try {
    await withLocalQueries((_url, init) => {
      llamadas++;
      const cuerpo = JSON.parse(String(init?.body));
      const { request } = cuerpo.p_data;
      expect(cuerpo).toEqual({
        p_company: company, p_year: year, p_action: 'reject',
        p_data: { book, request, packet, revision, digest, verified: false, reason: motivo },
      });
      if (error) return Response.json({ code: error, message: 'detalle interno' }, { status: 400 });
      return Response.json({ ...acuse, request, ...cambios });
    }, async () => {
      await expect(devolver(motivo)).rejects.toThrow(mensaje);
      permiso.mockReturnValue(true);
      await expect(devolver(' ' + motivo.slice(1))).rejects.toThrow(mensaje);
      await expect(devolver('x'.repeat(401))).rejects.toThrow(mensaje);
      expect(llamadas).toBe(0);
      for (const [codigo, texto] of [['55P03', ocupado], ['42501', mensaje]] as const) {
        error = codigo;
        await expect(devolver(motivo)).rejects.toThrow(texto);
      }
      error = '';
      const otro = crypto.randomUUID();
      const invalidos = [{ company: 'otra' }, { year: year + 1 }, { book: otro }, { revision },
        { step: 'approve' }, { packet: otro }, { request: otro }];
      for (cambios of invalidos) await expect(devolver(motivo)).rejects.toThrow(mensaje);
      cambios = {};
      expect(await devolver(motivo)).toEqual({ ...acuse, request: expect.any(String) });
      expect(llamadas).toBe(3 + invalidos.length);
    });
  } finally {
    permiso.mockRestore();
  }
}
