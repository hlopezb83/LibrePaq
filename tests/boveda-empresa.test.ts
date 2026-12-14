import { expect, test } from 'bun:test';
import { supabaseCfdi as vault } from '../src/lib/supabase/supabase-cfdi';
import { withLocalQueries } from './supabase-lecturas-locales';
import { companyId, invoice, other, rfc } from './boveda-empresa-xml';

const foreignXml = invoice(12, other, 'CCC010101CCC');

for (const mode of ['individual', 'lote']) {
  test('La carga ' + mode + ' se detiene al fallar la lectura de la empresa o faltar el RFC', async () => {
    const cases = [
      { response: () => Response.json({ message: 'Sin acceso' }, { status: 403 }), message: /verificar la empresa/ },
      { response: () => Response.json([]), message: /verificar la empresa/ },
      { response: () => Response.json([{ rfc: null }]), message: /RFC de la empresa/ },
      { response: () => Response.json([{ rfc: '  ' }]), message: /RFC de la empresa/ }
    ];
    for (const scenario of cases) {
      const calls: string[] = [];
      await withLocalQueries((url, init) => {
        calls.push([init?.method, url.pathname, url.searchParams.get('id')].join(' '));
        if (url.pathname.endsWith('/companies')) return scenario.response();
        if (init?.method === 'POST') return Response.json(JSON.parse(String(init.body)));
        return Response.json([]);
      }, async () => {
        const upload = mode === 'individual'
          ? vault.uploadCfdi({ companyId, xmlRaw: foreignXml })
          : vault.batchUploadCfdiXmls(companyId, [invoice(1), foreignXml]);
        await expect(upload).rejects.toThrow(scenario.message);
        expect(calls).toEqual(['GET /rest/v1/companies eq.' + companyId]);
      });
    }
  });
}

test('La pertenencia del XML se valida por emisor o receptor, con el RFC del despacho normalizado', async () => {
  const writes: unknown[] = [];
  await withLocalQueries((url, init) => {
    if (url.pathname.endsWith('/companies')) return Response.json([{ rfc: '  ' + rfc.toLowerCase() + ' ' }]);
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      writes.push(...(Array.isArray(body) ? body : [body]));
      return Response.json(body);
    }
    return Response.json([]);
  }, async () => {
    await expect(vault.uploadCfdi({ companyId, xmlRaw: foreignXml })).rejects.toThrow('CFDI_RFC_MISMATCH');
    expect(writes).toHaveLength(0);
    const single = await vault.uploadCfdi({ companyId, xmlRaw: invoice(1) });
    expect(single.direction).toBe('EMITIDO');
    const batch = await vault.batchUploadCfdiXmls(companyId, [foreignXml, invoice(2, other, rfc)]);
    expect(batch.rejectedForeign).toBe(1);
    expect(batch.uploaded).toHaveLength(1);
    expect(batch.uploaded[0]?.direction).toBe('RECIBIDO');
    expect(writes).toMatchObject([
      { company_id: companyId, direction: 'EMITIDO' },
      { company_id: companyId, direction: 'RECIBIDO' }
    ]);
  });
});

test('Las capturas sin XML conservan el flujo manual y de proveedor extranjero en empresas sin RFC', async () => {
  await withLocalQueries((url, init) => {
    if (url.pathname.endsWith('/companies')) return Response.json([{ rfc: '', name: 'Empresa en alta' }]);
    if (init?.method === 'POST') return Response.json(JSON.parse(String(init.body)));
    return Response.json([]);
  }, async () => {
    const common = { companyId, fecha: '2026-02-03', subtotal: 100 };
    const manual = await vault.uploadCfdi(common);
    expect(manual).toMatchObject({ companyId, total: 116, xmlRaw: '' });
    const foreign = await vault.uploadCfdi({ ...common, isForeignNoCfdi: true, moneda: 'USD', tipoCambio: 19.4,
      counterpartyName: 'Servicios Globales', conceptoPrincipal: 'Flete internacional' });
    expect(foreign).toMatchObject({ companyId, total: 100, moneda: 'USD', xmlRaw: '' });
  });
});
