import { expect, spyOn, test } from 'bun:test';
import { bankN1Routes } from '../src/server/routes/bank-n1.routes';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { createHash } from 'node:crypto';
import * as local from '../src/shared/gemini-bank-extractor';
import * as edge from '../supabase/functions/extract-bank-statement/handler';
import * as sat from '../src/shared/sat-69b-precedence';
import * as satEdge from '../supabase/functions/_shared/sat-69b-precedence';

for (const [mode, { pickMostConclusive69B: pick, normalizeSat69BSituacion: normalize }] of Object.entries({ sat, satEdge })) {
  test(mode + ' conserva la prioridad 69-B en ambos órdenes y el desempate explícito', () => {
    const favorable = { situacion: 'FAVORABLE', publicacionDof: '08/10/2026' } as const;
    const definitivo = { situacion: 'DEFINITIVO', publicacionDof: '2026-10-08' } as const;
    const after = { ...definitivo, publicacionDof: '9-10-2026' };
    const before = { ...definitivo, publicacionDof: '2026/10/7' };
    const presunto = { situacion: 'PRESUNTO', publicacionDof: '2026-11-15' } as const;
    expect(normalize(' sentencia favorable ')).toBe('FAVORABLE');
    expect(normalize('sin clasificación')).toBeNull();
    expect(pick(null, presunto)).toBe(presunto);
    for (const [winner, loser] of [[favorable, presunto], [after, favorable], [favorable, before]] as const) {
      expect(pick<sat.Sat69BPrecedenceItem>(winner, loser, { tie: 'next' })).toBe(winner);
      expect(pick<sat.Sat69BPrecedenceItem>(loser, winner)).toBe(winner);
    }
    for (const publicacionDof of ['2026-10-08', null, 'sin fecha', '']) {
      const same = { ...definitivo, publicacionDof };
      for (const [a, b] of [[favorable, same], [same, favorable]] as const) {
        expect(pick<sat.Sat69BPrecedenceItem>(a, b)).toBe(favorable);
        expect(pick<sat.Sat69BPrecedenceItem>(a, b, { tie: 'severity' })).toBe(favorable);
        expect(pick<sat.Sat69BPrecedenceItem>(a, b, { tie: 'next' })).toBe(b);
      }
    }
    const copy = { ...favorable };
    expect(pick(favorable, copy)).toBe(copy);
  });
}

const reply = (text: string) => Response.json({ candidates: [{ content: { parts: [{}, { text }] } }] });
const valid = JSON.stringify({ banco: ' Banco ', cuenta: ' 005 ', periodo: ' 2026-10 ', moneda: ' mxn ', movimientos: [
  { fecha: '8 OCT 26', referencia: ' X ', descripcion: ' Comisión ', cargo: '($1,200.568)' },
  { fecha: '29/02/2025', cargo: 123 }, null, { fecha: '2026-10-09', abono: 0 },
  { fecha: '2026/10/09', abono: -60.999 }
] });
for (const [mode, { validateBankPdfRequest: validate, extractBankStatementMovements: extract }] of Object.entries({ local, edge })) {
  test(mode + ' conserva el límite, tipos de archivo, solicitud, normalización y errores de extracción bancaria', async () => {
    const pdf = 'application/pdf';
    const max = 'a'.repeat(10 * 1024 * 1024);
    for (const mime of [pdf, 'image/png', 'image/jpeg', 'image/webp']) expect(validate(max, mime)).toBeNull();
    expect(validate(max + 'x', pdf)).toBe('FILE_TOO_LARGE');
    expect(validate(' ', pdf)).toBe('INVALID_INPUT');
    expect(validate('a', 'image/gif')).toBe('INVALID_INPUT');
    const calls: unknown[] = [];
    let response = () => reply('Resultado: ' + valid);
    const provider = Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push([String(url), init?.method, init?.headers, init?.signal instanceof AbortSignal,
        createHash('sha256').update(String(init?.body)).digest('hex')]);
      return response();
    }, { preconnect: () => {} });
    const run = () => extract('YWJj', pdf, 'prueba', provider);
    expect(await extract('YWJj', pdf, undefined, provider)).toEqual({ ok: false, code: 'AI_NOT_CONFIGURED' });
    expect(calls).toHaveLength(0);
    expect(await run()).toEqual({ ok: true, banco: 'Banco', cuenta: '005', periodo: '2026-10', moneda: 'MXN', movimientos: [
      { fecha: '2026-10-08', referencia: 'X', descripcion: 'Comisión', cargo: 1200.57, abono: 0 },
      { fecha: '2026-10-09', referencia: 'MOV-BANCO', descripcion: 'Movimiento bancario', cargo: 0, abono: 61 }
    ] });
    // Incluye el texto exacto de la instrucción, el PDF y las opciones del modelo.
    expect(calls).toEqual([['https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      'POST', { 'Content-Type': 'application/json', 'x-goog-api-key': 'prueba' }, true,
      'f3385d2dd716126497770d3797e3ff7a28f7143a89fdb15b211da7089f284b25']]);
    for (const invalid of ['texto', '{"banco":null,"movimientos":[]}']) {
      response = () => reply(invalid);
      expect(await run()).toEqual({ ok: false, code: 'INVALID_DOCUMENT' });
    }
    for (response of [() => new Response(null, { status: 503 }), () => Response.json({ candidates: [] }),
      () => { throw new DOMException('Tiempo agotado', 'TimeoutError'); }]) {
      expect(await run()).toEqual({ ok: false, code: 'AI_UNAVAILABLE' });
    }
    expect(calls).toHaveLength(6);
  });
}
test('La ruta local de extracción conserva permisos, estados y mensajes sin llamar al proveedor en vivo', async () => {
  const owner = 'pruebas-pdf';
  const company = createCompanyRecord({ name: 'Pruebas PDF', userId: owner, rfc: 'PDP260101AA1',
    regimenFiscal: '601', codigoPostal: '06600', currentYear: 2026, currentPeriod: 10, catalogPreset: 'SAT_STANDARD' });
  const endpoint = '/companies/' + company.id + '/bank-reconciliation/extract-pdf';
  const post = (data: string, user = owner) => bankN1Routes.request(endpoint, {
    method: 'POST', headers: { 'X-User-Id': user, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data, mimeType: 'application/pdf' })
  });
  const env = { GEMINI_API_KEY: process.env.GEMINI_API_KEY, GOOGLE_API_KEY: process.env.GOOGLE_API_KEY };
  const provider = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async () => reply('inválido'), { preconnect: () => {} }));
  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    expect((await post('YWJj', 'ajeno')).status).toBe(403);
    const missing = await post('YWJj');
    expect(missing.status).toBe(500);
    expect(await missing.json()).toEqual({ ok: false, code: 'AI_NOT_CONFIGURED', error: 'Error IA (AI_NOT_CONFIGURED)' });
    process.env.GEMINI_API_KEY = 'prueba';
    const invalid = await post('');
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ ok: false, code: 'INVALID_INPUT', error: 'Archivo PDF inválido o excede 10 MB.' });
    expect(provider).not.toHaveBeenCalled();
    const document = await post('YWJj');
    expect(document.status).toBe(422);
    expect(await document.json()).toEqual({ ok: false, code: 'INVALID_DOCUMENT', error: 'Error IA (INVALID_DOCUMENT)' });
    provider.mockRejectedValueOnce(new Error('Tiempo agotado'));
    const timeout = await post('YWJj');
    expect(timeout.status).toBe(503);
    expect(await timeout.json()).toEqual({ ok: false, code: 'AI_UNAVAILABLE', error: 'Error IA (AI_UNAVAILABLE)' });
    provider.mockResolvedValueOnce(reply(valid));
    const result = await post('YWJj');
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ ok: true, banco: 'Banco', cuenta: '005' });
    expect(provider).toHaveBeenCalledTimes(3);
  } finally {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    provider.mockRestore();
    expect(deleteCompanyRecord(company.id, owner)).toBe(true);
  }
});
