import { expect, test } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { getRequiredSupabase } from '../src/lib/supabase';
import { fetchAllMatchedMovementIdsAcrossPeriods, fetchVerifiedMovementsForCompany } from '../src/lib/supabase/supabase-bank-validation';
import { clearBankMatchesForMovements } from '../src/lib/supabase/supabase-bank-match-cleanup';
import { fetchActiveN1MatchedMap } from '../src/lib/supabase/supabase-bank-helpers';
import { fetchSupabaseDepreciationHistoryMap } from '../src/lib/supabase/supabase-fiscal-assets-history';
import { getPeriodLocksByYear } from '../src/lib/supabase/supabase-period-locks-batch';
import { exportPolizaPedimentos } from '../src/lib/supabase/supabase-backup-pedimentos';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { statusReader } from '../src/lib/supabase/supabase-fiel-status';
import { getFielCredentialStatus } from '../src/server/repositories/fiel-credentials.repo';
import { openBooks } from './repositorios-escenarios';
import { db, ensureDatabaseInitialized, getSatDownloadRequests } from '../src/server/db';
import { mapDbSatRequest } from '../src/lib/supabase/supabase-soap-mappers';
import { requestHistory } from '../src/lib/supabase/supabase-soap-history';
import { parseAnexo24PolizasXmlGroups } from '../src/lib/services/poliza-anexo24-pl-parser';
import { parseAnexo24XmlCatalogOrBalanza } from '../src/lib/services/catalogo-anexo24-xml-parser';

test('La conciliación carga líneas y aplicaciones, y elimina una sola vez las coincidencias repetidas', async () => {
  const writes: string[] = [];
  await withLocalQueries((url, init) => {
    if (init?.method !== 'GET') {
      writes.push(init?.method ?? '');
      return Response.json([]);
    }
    if (url.pathname.endsWith('/bank_statement_lines')) return Response.json([{ id: 'linea', matched_movement_id: 'pago' }]);
    return Response.json([{ bank_line_id: 'linea', movement_id: 'comision' }]);
  }, async () => {
    const ids = await fetchAllMatchedMovementIdsAcrossPeriods('empresa');
    expect([...ids]).toEqual(['pago', 'comision']);
    const active = await fetchActiveN1MatchedMap('empresa', new Set(['linea']));
    expect(active.byLineId.get('linea')).toEqual(['comision']);
    expect(await clearBankMatchesForMovements([...ids])).toEqual(['linea']);
  });
  expect(writes).toEqual(['PATCH', 'DELETE', 'DELETE']);
});

test('Una consulta bancaria inconsistente detiene la operación antes de una escritura', async () => {
  const polizas = { company_id: 'empresa', ejercicio: 2026, periodo: 13 };
  const row = { id: 'pago', poliza_id: 'p1', account_id: 'banco', polizas, cargo: 0, abono: '10.45' };
  const read = () => fetchVerifiedMovementsForCompany('empresa', ['pago']);
  await withLocalQueries(() => Response.json([row]), async () => {
    expect((await read()).get('pago')).toMatchObject({ periodo: 13, abono: 10.45 });
  });
  for (const values of [null, { ...row, polizas: [] }, { ...row, polizas: { ...polizas, company_id: 'otra' } },
    { ...row, abono: true }, { ...row, id: '' }, { ...row, id: 'ajeno' }]) {
    await withLocalQueries(() => Response.json([values]), async () => {
      await expect(read()).rejects.toThrow();
    });
  }
});

test('La exportación rechaza pedimentos fuera de la póliza y cierres de otro ejercicio', async () => {
  await withLocalQueries(() => Response.json([{ poliza_id: 'p2', id: 'ped' }]), async () => {
    await expect(exportPolizaPedimentos(getRequiredSupabase(), ['p1'])).rejects.toThrow(/otra póliza/);
  });
  const lock = { company_id: 'empresa', ejercicio: 2026, periodo: 8, is_locked: true };
  for (const invalid of [{ ejercicio: 2025 }, { company_id: 'otra' }, { is_locked: 'false' }, { periodo: 14 }]) {
    await withLocalQueries(() => Response.json([{ ...lock, ...invalid }]), async () => {
      await expect(getPeriodLocksByYear('empresa', 2026)).rejects.toThrow(/cierres/);
    });
  }
});

test('Sin e.firma, demo, SQLite y nube devuelven sólo el estado vacío de la empresa solicitada', async () => {
  await withLocalQueries(() => Response.json([]), async () => {
    for (const companyId of ['empresa-A', 'empresa-B']) {
      const expected = {
        companyId, hasCredentials: false, rfcTitular: null, nombreTitular: null, numeroSerieCertificado: null,
        validFrom: null, validTo: null, isExpired: false, sha1Fingerprint: null, certificateBase64: null, updatedAt: null
      };
      expect(getFielCredentialStatus(companyId)).toStrictEqual(expected);
      expect(await guestDemoApi.getFielStatus(companyId)).toStrictEqual(expected);
      expect(await statusReader.getFielStatus(companyId)).toStrictEqual(expected);
    }
  });
});

test('SQLite y nube conservan el historial SAT y cada modo aplica su propia lectura del contador', async () => {
  ensureDatabaseInitialized();
  db.exec('SAVEPOINT historial_sat');
  try {
    const { id: companyId } = openBooks();
    const row = {
      id: 'solicitud-sat-local', company_id: companyId, id_solicitud_sat: 'FOL-17', tipo_solicitud: 'EMITIDOS',
      fecha_inicial: '2026-10-01', fecha_final: '2026-10-31', estado_solicitud: 'TERMINADA',
      codigo_estado_sat: '5000', mensaje_sat: 'Listo', id_paquete_sat: 'PAQ-4', cfdis_descargados: 7,
      modo_ejecucion: 'SANDBOX_CRYPTO', soap_request_xml: '<solicita/>', soap_response_xml: '<respuesta/>',
      created_at: '2026-11-02T00:00:00Z'
    };
    const expected = {
      id: row.id, companyId, idSolicitudSat: 'FOL-17', tipoSolicitud: 'EMITIDOS',
      fechaInicial: '2026-10-01', fechaFinal: '2026-10-31', estadoSolicitud: 'TERMINADA',
      codigoEstadoSat: '5000', mensajeSat: 'Listo', idPaqueteSat: 'PAQ-4', cfdisDescargados: 7,
      modoEjecucion: 'SANDBOX_CRYPTO', soapRequestXml: '<solicita/>', soapResponseXml: '<respuesta/>',
      createdAt: '2026-11-02T00:00:00Z'
    } as const;
    const columns = Object.keys(row).join(',');
    db.prepare(`INSERT INTO sat_download_requests (${columns}) VALUES (${Object.keys(row).map(() => '?')})`)
      .run(...Object.values(row));
    expect(getSatDownloadRequests(companyId)).toStrictEqual([expected]);
    await withLocalQueries(() => Response.json([row]), async () => {
      expect(await requestHistory.getSatDownloadRequests(companyId)).toStrictEqual([expected]);
    });
    db.prepare("UPDATE sat_download_requests SET cfdis_descargados='0x07' WHERE id=?").run(row.id);
    expect(getSatDownloadRequests(companyId)[0]?.cfdisDescargados).toBe(7);
    expect(() => mapDbSatRequest({ ...row, cfdis_descargados: '7' })).toThrow();
  } finally {
    db.exec('ROLLBACK TO historial_sat; RELEASE historial_sat');
  }
});

test('El historial de solicitudes SOAP no presenta un RFC ajeno ni un estado inventado', async () => {
  const row = { id: 'r', company_id: 'empresa', id_solicitud_sat: 'FOLIO', tipo_solicitud: 'RECIBIDOS',
    fecha_inicial: '2026-01-01', fecha_final: '2026-01-02', estado_solicitud: 'TERMINADA', codigo_estado_sat: '5000',
    mensaje_sat: 'OK', id_paquete_sat: null, cfdis_descargados: 2, modo_ejecucion: 'SANDBOX_CRYPTO',
    soap_request_xml: '', soap_response_xml: '', created_at: '2026-01-02' };
  for (const record of [row, { ...row, estado_solicitud: 'EQUIVOCADO' }, { ...row, company_id: 'otra' }]) {
    await withLocalQueries(() => Response.json([record]), async () => {
      expect(await requestHistory.getSatDownloadRequests('empresa')).toHaveLength(record === row ? 1 : 0);
    });
  }
});

test('Un catálogo malformado informa el índice y una raíz irregular no produce pólizas', () => {
  const result = parseAnexo24XmlCatalogOrBalanza('<Catalogo><Ctas>texto</Ctas><Ctas NumCta="102-01" Desc="Banco"/></Catalogo>');
  expect(result.rows).toHaveLength(1);
  expect(result.skipped[0]?.lineNumber).toBe(1);
  const errors: string[] = [];
  expect(parseAnexo24PolizasXmlGroups('<Polizas>texto</Polizas>', errors)).toEqual([]);
  expect(errors).toHaveLength(1);
});

test('Activos en nube distingue el periodo 13 del corte y una tabla ausente de una consulta denegada', async () => {
  const read = () => fetchSupabaseDepreciationHistoryMap('empresa', [
    { id: 'uno', mesesDepreciadosPrevios: 5.5 }, { id: 'dos', mesesDepreciadosPrevios: -1 }
  ], 2026, 13);
  const rows = [12, 13].map(periodo => ({ asset_id: 'uno', ejercicio: 2026, periodo }));
  await withLocalQueries(() => Response.json(rows), async () => {
    const history = await read();
    expect([...history.mesesAlCorteByAssetId]).toEqual([['uno', 4], ['dos', 0]]);
    expect([...history.depreciatedAssetIdsInPeriod]).toEqual(['uno']);
  });
  await withLocalQueries(() => Response.json({ message: '42P01 does not exist' }, { status: 404 }), async () => {
    const history = await read();
    expect([...history.mesesAlCorteByAssetId]).toEqual([['uno', 5], ['dos', 0]]);
    expect(history.depreciatedAssetIdsInPeriod.size).toBe(0);
  });
  await withLocalQueries(() => Response.json({ message: 'denegada' }, { status: 403 }), async () => {
    await expect(read()).rejects.toThrow('Error en consulta paginada PostgREST: denegada');
  });
});
