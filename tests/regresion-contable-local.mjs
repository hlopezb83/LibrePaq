// Ejecutar con bun tests/regresion-contable-local.mjs en la raíz. Solo datos sintéticos.
if (import.meta.main) {
  process.env.LIBREPAQ_DB_PATH = ':memory:';
  process.env.VITE_SUPABASE_URL = 'http://127.0.0.1:1/ci-mock.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'ci-mock-anon-key-for-unit-tests-only';
}
export async function runCases() {
  if (process.env.LIBREPAQ_DB_PATH !== ':memory:' || !process.env.VITE_SUPABASE_URL?.includes('ci-mock.supabase.co')) {
    throw new Error('Las regresiones solo admiten SQLite en memoria y Supabase simulado.');
  }
  const previousFetch = globalThis.fetch;
  const { initDatabase } = await import('../src/server/schema');
  const { db } = await import('../src/server/connection');
  initDatabase();
  db.exec('SAVEPOINT auditoria_contable');
  try {
    globalThis.fetch = () => {
      throw Error('Se prohíben las solicitudes de red');
    };
    const { createCompanyRecord } = await import('../src/server/repositories/companies.repo');
    const { getAccounts } = await import('../src/server/repositories/accounts.repo');
    const { computeCxcCxpAging: aging } = await import('../src/shared/engine/cxc-cxp.engine');
    const { indexPaidDocuments: indexDiot } = await import('../src/shared/engine/diot-period');
    const { groupDiotSuppliers: group } = await import('../src/shared/engine/diot-suppliers');
    const { resolveOpenUsdPpdCfdis: openUsd, hasUnpaidPpdInvoicesByDirection: unpaid } =
      await import('../src/shared/engine/fiscal-pending-invoices');
    const { computeUsdPosition: fx } = await import('../src/shared/engine/fiscal-usd-position');
    const { accumulateCashFlows: flows } = await import('../src/shared/engine/cash-basis-activity');
    const { computePayrollPeriodSummary: payroll } = await import('../src/shared/engine/payroll-period');
    const {
      parseRawBankCsv: parse,
      detectBankCsvMapping: detect,
      mapBankCsvRows: map,
    } = await import('../src/shared/csv-bank-mapper');
    const { parseBankStatementCsv: read } = await import('../src/shared/csv-bank-parser');
    const { parseCfdiXmlString: xml } = await import('../src/shared/cfdi-xml');
    const co = createCompanyRecord({
      name: 'Empresa QA',
      rfc: 'BCN2001019J8',
      regimenFiscal: '601',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 10,
      initialBankName: 'QA',
      initialBankAccount: '01948271',
      initialBankBalance: 100000,
      createOpeningEntry: true,
    });
    const accounts = getAccounts(co.id),
      acc = (code) => accounts.find((x) => x.code === code);
    const results = [];
    const check = (id, expected, actual) =>
      results.push({ id, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });
    const attempt = (fn) => {
      try {
        fn();
        return 'aceptado';
      } catch (e) {
        return 'rechazado';
      }
    };
    const A = '00000000-0000-4000-8000-000000000001',
      B = '00000000-0000-4000-8000-000000000002';
    const inv = (uuid, total = 100, extra = {}) => ({
      id: uuid,
      companyId: co.id,
      uuid,
      fecha: '2026-01-01',
      tipoComprobante: 'I',
      direction: 'EMITIDO',
      statusSat: 'VIGENTE',
      metodoPago: 'PPD',
      moneda: 'MXN',
      tipoCambio: 1,
      emisorRfc: 'AAA010101AAA',
      receptorRfc: 'BBB010101BBB',
      emisorNombre: 'QA',
      receptorNombre: 'Cliente',
      conceptoPrincipal: 'Servicio',
      ivaTrasladado: 0,
      ivaRetenido: 0,
      isrRetenido: 0,
      descuento: 0,
      subtotal: total,
      total,
      ...extra,
    });
    const usd = (uuid, total = 100) => inv(uuid, total, { moneda: 'USD', tipoCambio: 18 });
    const dr = (idDocumento, impPagado, fechaPago, extra = {}) => ({
      idDocumento,
      fechaPago,
      impPagado,
      impSaldoAnt: 100,
      impSaldoInsoluto: 100 - impPagado,
      monedaDr: 'MXN',
      numParcialidad: 1,
      ...extra,
    });
    const rep = (rows, extra = {}) =>
      inv(
        'P',
        rows.reduce((s, r) => s + r.impPagado, 0),
        {
          tipoComprobante: 'P',
          fecha: '2026-02-03',
          fechaPago: rows[0].fechaPago,
          metodoPago: 'PUE',
          polizaId: 'PP',
          relatedDocs: rows,
          uuidRelacionado: rows[0].idDocumento,
          ...extra,
        },
      );
    const note = (uuid, total, date, ref = A) =>
      inv(uuid, total, { tipoComprobante: 'E', fecha: date, metodoPago: 'PUE', polizaId: uuid, uuidRelacionado: ref });
    const calc = (cfdis, asOfIso = '2026-01-31') => aging({ companyId: co.id, cfdis, asOfIso });
    const params = (cfdis, periodo, ids) => ({
      company: co,
      ejercicio: 2026,
      periodo,
      cfdis,
      polizaIdsInPeriod: new Set(ids),
      trialBalance: [],
      prorationFactor: 1,
    });
    const diot = (p) => [...group(p, indexDiot(p)).byRfcOp.values()];
    const received = (docs) =>
      docs.map((d) => ({ ...d, direction: 'RECIBIDO', emisorRfc: 'BBB010101BBB', receptorRfc: co.rfc }));
    const many = [...Array.from({ length: 250 }, (_, i) => usd('U' + i, 1)), usd('LAST', 10000)];
    const position = (docs) => fx({ tipoCambioDofCierre: 20 }, openUsd(docs, 2026, 1));
    check('control-250', 250, position(many.slice(0, 250)).validUsdCount);
    check(
      'USD-1',
      [251, 10250, 20500],
      [position(many).validUsdCount, position(many).netUsdCents / 100, position(many).diffCambiariaCents / 100],
    );
    check('USD-1-reversa', 10250, position(many.toReversed()).netUsdCents / 100);
    const drUsd = (id, value, date, extra = {}) =>
      dr(id, value, date, { monedaDr: 'USD', pagoMoneda: 'USD', pagoTipoCambio: 18, ...extra });
    const rpUsd = (rows, extra = {}) => rep(rows, { moneda: 'USD', tipoCambio: 18, ...extra });
    const dated = [usd(A), usd(B), rpUsd([drUsd(A, 100, '2026-01-29'), drUsd(B, 100, '2026-02-02')])];
    check('control-cartera-corte', 1800, calc(dated).cxcTotal);
    check('USD-2', 100, position(dated).netUsdCents / 100);
    check('USD-2-ppd', true, unpaid(dated, 2026, 1).hasUnpaidEmitidos);
    check('control-febrero', 0, openUsd(dated, 2026, 2).length);
    const cancelled = [
      usd(A),
      rpUsd([drUsd(A, 40, '2026-01-03')], { uuid: 'PX', statusSat: 'CANCELADO' }),
      rpUsd([drUsd(A, 60, '2026-01-10', { impSaldoAnt: 60, impSaldoInsoluto: 0, numParcialidad: 2 })]),
    ];
    check('control-cartera-cancelada', 720, calc(cancelled).cxcTotal);
    check('USD-3', 40, position(cancelled).netUsdCents / 100);
    check('USD-3-ppd', true, unpaid(cancelled, 2026, 1).hasUnpaidEmitidos);
    const multi = [inv(A), inv(B), note('NC', 100, '2026-01-10', A + ' ' + B)];
    check('control-cartera-multiple', 100, calc(multi).cxcTotal);
    check('PPD-1', true, unpaid(multi, 2026, 1).hasUnpaidEmitidos);
    const cash = (docs) => flows(params(docs, 2, ['N2']), false, 2);
    const base = [inv(A), rep([dr(A, 50, '2026-01-03')])];
    const n1 = note('N1', 40, '2026-01-20'),
      n2 = note('N2', 40, '2026-02-01');
    const natural = [...base, n1, n2],
      reverse = [...base, n2, n1];
    check('control-notas-feb', 1000, cash(natural).ncIngCents);
    check('NC-1', 1000, cash(reverse).ncIngCents);
    check('control-notas-acumulado', 0, cash(reverse).ingAcumCents);
    const jan = diot(params(received(natural), 1, ['N1', 'PP'])),
      feb = diot(params(received(natural), 2, ['N2']));
    check('control-diot-ene', 10, jan[0]?.totalPagado);
    check('NC-2', -10, feb[0]?.totalPagado);

    const payrollTest = (code, value) =>
      payroll({
        cfdis: [],
        trialBalance: [
          { ...acc(code), periodCredits: value, periodCharges: 0, finalBalance: value, initialBalanceComputed: 0 },
        ],
        ejercicio: 2026,
        periodo: 10,
      });
    const pay = payrollTest('216-02-001', 250);
    check('control-isr', 250, payrollTest('216-01-001', 250).isrRetenidoLibros);
    check('NOM-1', [0, 'SIN_NOMINA'], [pay.isrRetenidoLibros, pay.amarreStatus]);
    const csv = (s) => {
      const raw = parse(s);
      return map(raw.rows, detect(raw.headers, raw.rows), '2026-10-31');
    };
    const typeBank = 'Fecha,Concepto,Monto,Tipo\n2026-10-05,Retiro,200.00,C\n2026-10-06,Dep,300.00,A';
    const net = (rows) => rows.reduce((s, r) => s + r.abono - r.cargo, 0);
    check(
      'control-banco-tipo',
      100,
      read(typeBank, '').reduce((s, r) => s + r.abonoBanco - r.cargoBanco, 0),
    );
    check('BAN-1', 100, net(csv(typeBank)));
    const badDate = 'Fecha;Concepto;Monto\n2026-10-01;SPEI;500\n31/02/2026;Cargo;-200';
    check(
      'BAN-2',
      'rechazado',
      attempt(() => csv(badDate)),
    );
    let badNet = 0;
    attempt(() => {
      badNet = net(csv(badDate));
    });
    check('BAN-2-neto', 0, badNet);
    check(
      'BAN-3',
      'rechazado',
      attempt(() => csv('Fecha;Concepto;Monto\n2026-10-01;SPEI;500\n2026-10-03;Pago')),
    );
    const corrupt = 'Fecha;Concepto;Monto\n2026-10-01;SPEI;12MXN34';
    check(
      'BAN-4',
      'rechazado',
      attempt(() => csv(corrupt)),
    );
    let badValue = 0;
    attempt(() => {
      badValue = net(csv(corrupt));
    });
    check('BAN-4-valor', 0, badValue);

    // XML sintético con impuestos explícitos por pago.
    const pagoXml = (
      uuid,
      date,
      rate,
      amount,
    ) => `<pago20:Pago FechaPago="${date}T10:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="${amount}">
<pago20:DoctoRelacionado IdDocumento="${uuid}" MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="${amount}" ImpPagado="${amount}" ImpSaldoInsoluto="0" ObjetoImpDR="02">
<pago20:ImpuestosDR><pago20:TrasladosDR><pago20:TrasladoDR BaseDR="100" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="${rate}" ImporteDR="${amount - 100}"/></pago20:TrasladosDR></pago20:ImpuestosDR></pago20:DoctoRelacionado>
<pago20:ImpuestosP><pago20:TrasladosP><pago20:TrasladoP BaseP="100" ImpuestoP="002" TipoFactorP="Tasa" TasaOCuotaP="${rate}" ImporteP="${amount - 100}"/></pago20:TrasladosP></pago20:ImpuestosP></pago20:Pago>`;
    const mixedXml = `<?xml version="1.0" encoding="utf-8"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-02-03T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
<cfdi:Emisor Rfc="AAA010101AAA" Nombre="QA" RegimenFiscal="601"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="Cliente" DomicilioFiscalReceptor="06000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>
<cfdi:Complemento><pago20:Pagos Version="2.0"><pago20:Totales MontoTotalPagos="216.00" TotalTrasladosBaseIVA16="100.00" TotalTrasladosImpuestoIVA16="16.00" TotalTrasladosBaseIVA0="100.00" TotalTrasladosImpuestoIVA0="0.00"/>
${pagoXml(A, '2026-01-30', '0.160000', 116)}${pagoXml(B, '2026-02-02', '0.000000', 100)}</pago20:Pagos>
<tfd:TimbreFiscalDigital UUID="22222222-2222-3333-4444-555555555555" FechaTimbrado="2026-02-03T12:05:00"/></cfdi:Complemento></cfdi:Comprobante>`;
    const parsed = { ...inv('P'), ...xml(mixedXml), polizaId: 'PP', direction: 'EMITIDO' };
    check(
      'control-xml-pagos',
      [16, 100, 100, 2],
      [parsed.ivaTrasladado, parsed.taxBreakdown?.base16, parsed.taxBreakdown?.base0, parsed.relatedDocs?.length],
    );
    const mixedFlow = (m) => flows(params([parsed], m, m === 1 ? ['PP'] : []), false, m);
    check('REP-1', [100, 16, 0], [mixedFlow(1).repIngCents / 100, mixedFlow(1).emI16 / 100, mixedFlow(1).emB0 / 100]);
    check(
      'REP-1-feb',
      [100, 0, 100],
      [mixedFlow(2).repIngCents / 100, mixedFlow(2).emI16 / 100, mixedFlow(2).emB0 / 100],
    );
    check('control-xml-total', 200, mixedFlow(2).ingAcumCents / 100);
    const legacyRows = parsed.relatedDocs.map(({ impuestosPago, ...row }) => row);
    const { getCfdiDocuments } = await import('../src/server/repositories/cfdi-documents');
    db.query(
      `INSERT INTO cfdi_documents(id,company_id,uuid,fecha,fecha_pago,tipo_comprobante,direction,
      serie,folio,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,
      subtotal,total,iva_trasladado,related_docs,tax_breakdown,xml_raw)
      VALUES(?,?,?,'2026-02-03','2026-01-30','P','EMITIDO','','','AAA010101AAA','QA','BBB010101BBB','Cliente',
        'Pago','84111506',200,216,16,?,?,?)`,
    ).run(
      co.id + '-legacy',
      co.id,
      parsed.uuid,
      JSON.stringify(legacyRows),
      JSON.stringify(parsed.taxBreakdown),
      mixedXml,
    );
    const legacy = getCfdiDocuments(co.id).find((doc) => doc.id === co.id + '-legacy');
    check('REP-1-historico-sqlite', 16, legacy?.relatedDocs[0]?.impuestosPago?.iva16);
    const { hydrateCfdiXml } = await import('../src/lib/supabase/supabase-cfdi-xml');
    const { readRelated } = await import('../src/shared/engine/cfdi-json');
    const oldRow = { id: 'legacy', tipo_comprobante: 'P', fecha_pago: '2026-01-30', related_docs: legacyRows };
    const xmlClient = {
      from: () => ({
        select: () => ({
          eq: () => ({ in: async () => ({ data: [{ id: 'legacy', xml_raw: mixedXml }], error: null }) }),
        }),
      }),
    };
    await hydrateCfdiXml(xmlClient, co.id, [oldRow]);
    check('REP-1-historico-supabase', 100, readRelated(oldRow.related_docs, oldRow)?.[1].impuestosPago?.base0);
    check(
      'BAN-1-conflicto-lector',
      'rechazado',
      attempt(() => read(typeBank.replace('300.00,A', '-300.00,A'), '')),
    );
    check('BAN-4-moneda-externa', 1234, net(csv(corrupt.replace('12MXN34', 'MXN 1234'))));
    const orig1 = inv(A, 116, { subtotal: 100, ivaTrasladado: 16 }),
      orig2 = inv(B, 100);
    const mixedRows = [dr(A, 116, '2026-01-08', { impSaldoAnt: 116, impSaldoInsoluto: 0 }), dr(B, 100, '2026-01-08')];
    const diotMix = (rows) =>
      diot(
        params(
          received([
            orig1,
            orig2,
            rep(rows, {
              fecha: '2026-01-09',
              taxBreakdown: {
                base16: 0,
                iva16: 0,
                base8: 0,
                iva8: 0,
                base0: rows.reduce((s, r) => s + r.impPagado, 0),
                baseExento: 0,
                ieps: 0,
                isSyntheticFallback: true,
              },
            }),
          ]),
          1,
          ['PP'],
        ),
      )[0];
    check('control-herencia-uno', 16, diotMix([mixedRows[0]]).ivaAcreditable16);
    check('control-herencia-dos', 0, diotMix([mixedRows[1]]).ivaAcreditable16);
    check('DIO-1', [16, 16], [diotMix(mixedRows).ivaAcreditable16, diotMix(mixedRows.toReversed()).ivaAcreditable16]);
    const {
      createFixedAssetRecord: createAsset,
      retireFixedAssetRecord: retire,
      updateFixedAssetRecord: edit,
      deleteFixedAssetRecord: removeAsset,
    } = await import('../src/server/repositories/fixed-assets.repo');
    const { setPeriodLock: lock } = await import('../src/server/repositories/period-locks.repo');
    const {
      createPolizaTransaction: post,
      updatePolizaTransaction: editEntry,
      deletePolizaTransaction: del,
    } = await import('../src/server/repositories/polizas.repo');
    const { saveInventoryPeriodRepo: saveInv, getInventoryPeriodRepo: getInv } =
      await import('../src/server/repositories/inventory.repo');
    const { buildCostOfSalesPolizaPlan: costPlan } = await import('../src/shared/engine/cost-of-sales.engine');
    const input = {
      ejercicio: 2026,
      periodo: 10,
      initialInventory: 1000,
      purchasesOverride: 0,
      finalInventory: 400,
      method: 'ANALITICO',
    };
    const plan = costPlan({
      ...input,
      companyId: co.id,
      year: 2026,
      period: 10,
      costOfSales: 600,
      accounts,
      purchasesPeriod: 0,
    });
    const journal = (movements, extra = {}) =>
      post({
        companyId: co.id,
        tipo: plan.tipo,
        fecha: plan.fecha,
        ejercicio: 2026,
        periodo: 10,
        concepto: plan.concepto,
        cfdiUuid: null,
        origin: 'MANUAL',
        movements,
        ...extra,
      });
    const posted = journal(plan.movements);
    const postedCost = () =>
      db
        .query(
          "select sum(m.cargo-m.abono) costo from poliza_movements m join accounts a on a.id=m.account_id where m.poliza_id=? and a.code like '501%'",
        )
        .get(posted.id).costo;
    saveInv(co.id, { ...input, polizaId: posted.id });
    check('control-costo', 600, postedCost());
    check(
      'control-guardar',
      'rechazado',
      attempt(() => saveInv(co.id, { ...input, finalInventory: 100 })),
    );
    const changeVoucher = () =>
      editEntry(posted.id, {
        concepto: 'Corrección de monto',
        movements: plan.movements.map((m) => ({ ...m, cargo: m.cargo * 2, abono: m.abono * 2 })),
      });
    check('INV-1', 'rechazado', attempt(changeVoucher));
    const got = getInv(co.id, 2026, 10);
    check('INV-1-monto', got.costOfSales, got.polizaId === posted.id ? postedCost() : got.costOfSales);
    del(posted.id);
    const excess = { ...input, periodo: 9, initialInventory: 100, finalInventory: 500 };
    check(
      'INV-2',
      'rechazado',
      attempt(() => saveInv(co.id, excess)),
    );
    check('INV-2-registro', 0, getInv(co.id, 2026, 9).finalInventory);
    const badLink = { ...input, periodo: 8, polizaId: 'NO-EXISTE' };
    check(
      'INV-3',
      'rechazado',
      attempt(() => saveInv(co.id, badLink)),
    );
    check(
      'INV-3-edicion',
      'aceptado',
      attempt(() => saveInv(co.id, { ...badLink, polizaId: null })),
    );
    const asset = (codigo, fechaAdquisicion = '2026-01-01', mesesDepreciadosPrevios = 0) => {
      createAsset(co.id, {
        codigo,
        fechaAdquisicion,
        nombre: 'Activo QA',
        categoria: 'COMPUTO_30',
        montoOriginalInversion: 12000,
        tasaAnualPct: 30,
        mesesDepreciadosPrevios,
      });
      return db.query('select id from fixed_assets where company_id=? and codigo=?').get(co.id, codigo).id;
    };
    const state = (id) =>
      db
        .query('select estatus,fecha_adquisicion,fecha_baja,precio_venta,baja_poliza_id from fixed_assets where id=?')
        .get(id);
    const existsPol = (id) => Boolean(db.query('SELECT id from polizas where id=?').get(id));
    const af = asset('A1');
    const disposal = retire(af, {
      fechaBaja: '2026-07-15',
      precioVenta: 4000,
      generatePoliza: true,
      ivaRatePct: 0,
    }).poliza;
    check('control-baja', true, state(af)?.baja_poliza_id === disposal.id && existsPol(disposal.id));
    const originalSale = state(af).precio_venta;
    check('control-poliza-baja', ['2026-07-15', 4000], [disposal.fecha.slice(0, 10), originalSale]);
    check(
      'AF-1',
      'rechazado',
      attempt(() => edit(af, { precioVenta: 7000, fechaBaja: '2026-08-01' })),
    );
    check('AF-1-fecha', ['2026-07-15', originalSale], [state(af)?.fecha_baja, state(af)?.precio_venta]);
    check(
      'AF-2',
      'rechazado',
      attempt(() => removeAsset(af)),
    );
    check('AF-2-estado', true, Boolean(state(af)) || !existsPol(disposal.id));
    const af2 = asset('A2', '2025-11-01', 6);
    lock(co.id, 2025, 11, true);
    check(
      'AF-3',
      'rechazado',
      attempt(() => edit(af2, { mesesDepreciadosPrevios: 0 })),
    );
    check(
      'AF-3-edicion',
      'aceptado',
      attempt(() => edit(af2, { nombre: 'Equipo QA' })),
    );

    // Los dos transportes quedan interceptados en memoria, con el patrón de tests/sat-descarga-integridad.test.ts.
    const { createClient } = await import('@supabase/supabase-js');
    const { generateKeyPairSync } = await import('node:crypto');
    const { verifySatDownloads } = await import('../supabase/functions/sat-soap-sync/verifica-service');
    const { runCronEnqueueAutoSync } = await import('../supabase/functions/sat-soap-sync/auto-sync-scheduler');
    const { SAT_TEST_FIEL_RFC: rfc } = await import('../supabase/functions/sat-soap-sync/fiel-crypto');
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const mockCredential = {
      cer_base64: 'MIIBADCCAQA=',
      rfc_titular: rfc,
      private_key_pem: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
    };
    const scheduleRow = (id, expiry, errors = 0) => ({
      company_id: id,
      auto_sync_consecutive_errors: errors,
      auto_sync_frequency: 'DAILY',
      valid_to: expiry,
      rfc_titular: rfc,
    });
    function satTest(response, opts = {}) {
      const writes = [];
      globalThis.fetch = Object.assign(
        async (input) => {
          if (String(input).includes('Autenticacion.svc'))
            return new Response('<AutenticaResult>TEST</AutenticaResult>');
          return new Response('<Envelope>' + response + '</Envelope>');
        },
        { preconnect() {} },
      );
      const db = createClient('http://127.0.0.1:9', 'mock', {
        auth: { autoRefreshToken: false, persistSession: false },
        global: {
          fetch: Object.assign(
            async (input, init) => {
              const url = new URL(String(input)),
                table = url.pathname.split('/').pop();
              if (table === 'claim_sat_download_requests_atomic')
                return Response.json([
                  {
                    id: 'sol',
                    id_solicitud_sat: 'FOLIO',
                    cfdis_descargados: 0,
                    retry_count: 2,
                    tipo_solicitud: 'RECIBIDOS',
                  },
                ]);
              if (init.method === 'GET') {
                if (table === 'companies') return Response.json([{ rfc }]);
                if (table === 'fiel_credentials' && url.searchParams.has('limit')) {
                  const after = url.searchParams.get('valid_to');
                  const rows = opts.rows.filter((r) => !after || new Date(r.valid_to).getTime() > Date.now());
                  return Response.json(rows.slice(0, Number(url.searchParams.get('limit'))));
                }
                if (table === 'fiel_credentials') return Response.json(opts.missing ? [] : [mockCredential]);
                return Response.json([]);
              }
              const row = JSON.parse(String(init.body));
              writes.push({ table, row });
              if (opts.failUpdate === 'missing' && table === 'fiel_credentials')
                return new Response(null, { status: 204, headers: { 'Content-Range': '*/0' } });
              if (opts.failUpdate && table === 'fiel_credentials')
                return Response.json({ message: 'Fallo simulado' }, { status: 400 });
              return new Response(null, { status: 204, headers: { 'Content-Range': '*/1' } });
            },
            { preconnect() {} },
          ),
        },
      });
      return { db, writes };
    }
    const satCase = async (text) => {
      const { db, writes } = satTest(text);
      const res = await verifySatDownloads(db, { companyId: 'prueba' });
      const row = writes[0]?.row;
      return [res.status, row?.estado_solicitud, row?.retry_count, row?.codigo_estado_sat, row?.mensaje_sat];
    };
    const good = await satCase(
      '<VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5000" NumeroCFDIs="0"/>',
    );
    check('control-SAT-cero', [200, 'TERMINADA', 0], good.slice(0, 3));
    const processing = await satCase('<VerificaSolicitudDescargaResult EstadoSolicitud="2" CodEstatus="5000"/>');
    check('control-SAT-proceso', [200, 'EN_PROCESO', 2], processing.slice(0, 3));
    const missingTag = await satCase('<Body/>');
    check('SAT-1', 3, missingTag[2]);
    check('SAT-1-texto', false, missingTag[4]?.includes('preparando'));
    check(
      'control-SAT-5004',
      'TERMINADA',
      (await satCase('<VerificaSolicitudDescargaResult EstadoSolicitud="5" CodEstatus="5004"/>'))[1],
    );
    const wrongCode = await satCase(
      '<VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5004" NumeroCFDIs="2"><IdsPaquetes>PKG_A</IdsPaquetes></VerificaSolicitudDescargaResult>',
    );
    check('SAT-2', false, wrongCode[1] === 'TERMINADA');
    const expired = scheduleRow('caduca', '2020-01-01'),
      goodRow = scheduleRow('vigente', '2099-10-01', 2);
    const cronCase = async (rows, failUpdate = false, cap = 10) => {
      const { db, writes } = satTest('', { rows, missing: true, failUpdate });
      const result = await runCronEnqueueAutoSync(db, cap);
      return [result.ok, result.data?.checked, result.data?.paused, writes.length];
    };
    check('control-cron', [true, 1, 1, 1], await cronCase([goodRow]));
    check(
      'SAT-3',
      [true, 1, 1, 1],
      await cronCase([...Array.from({ length: 10 }, (_, i) => ({ ...expired, company_id: 'exp-' + i })), goodRow]),
    );
    const failed = await cronCase([goodRow], true);
    check('SAT-4-sin-filas', false, (await cronCase([goodRow], 'missing'))[0]);
    check('SAT-4', [false, 0], [failed[0], failed[2] ?? 0]);

    const originalBlock = () => {
      throw new Error('Red deshabilitada');
    };
    globalThis.fetch = originalBlock;
    const { getRequiredSupabase } = await import('../src/lib/supabase');
    const { supabaseCfdi } = await import('../src/lib/supabase/supabase-cfdi');
    const client = getRequiredSupabase();
    const rowCfdi = (id, tipo_comprobante, fecha, extra = {}) => ({
      id,
      uuid: id,
      company_id: co.id,
      fecha,
      tipo_comprobante,
      status_sat: 'VIGENTE',
      direction: 'EMITIDO',
      metodo_pago: 'PPD',
      moneda: 'MXN',
      total: 100,
      subtotal: 100,
      concepto_principal: 'Servicio',
      emisor_nombre: 'QA',
      receptor_nombre: 'Cliente',
      emisor_rfc: co.rfc,
      receptor_rfc: 'BBB010101BBB',
      ...extra,
    });
    const crossRows = [
      rowCfdi(A, 'I', '2025-12-18', { moneda: 'USD', tipo_cambio: 18 }),
      rowCfdi('33333333-3333-3333-3333-333333333333', 'P', '2026-01-09', {
        fecha_pago: '2025-12-30',
        metodo_pago: 'PUE',
        total: 75,
        subtotal: 75,
        related_docs: [
          dr(B, 40, '2025-12-30'),
          dr(B, 35, '2026-01-02', { numParcialidad: 2, impSaldoAnt: 60, impSaldoInsoluto: 25 }),
        ],
      }),
    ];
    const stub = createClient('http://127.0.0.1:9', 'mock', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: Object.assign(
          async (input) => Response.json(String(input).includes('cfdi_documents') ? crossRows : []),
          {
            preconnect() {},
          },
        ),
      },
    });
    const from = client.from;
    client.from = stub.from.bind(stub);
    try {
      const complete = await supabaseCfdi.getCfdis(co.id);
      const year = await supabaseCfdi.getCfdis(co.id, { ejercicio: 2026, includePortfolioHistory: true });
      const perYear = (docs) => flows(params(docs, 1, []), false, 1).repIngCents / 100;
      check('control-docs', 2, complete.length);
      check('control-cambio-ejercicio', 35, perYear(complete));
      check('REP-2', 35, perYear(year));
      check('control-cambio-saldo', 100, position(complete).netUsdCents / 100);
      check('USD-4', 100, position(year).netUsdCents / 100);
    } finally {
      client.from = from;
    }
    const { addBankStatementLinesTransaction: addBank } = await import('../src/server/repositories/bank.repo');
    const { bankLines } = await import('../src/server/routes/accounting-import');
    const upload = (rows) => addBank(co, co.id + '_102-01-001', bankLines.parse(rows));
    const countLines = () => db.query('select count(*) n from bank_statement_lines where company_id=?').get(co.id).n;
    const loadCsv = (txt) =>
      upload(
        csv(txt).map((r) => ({
          fecha: r.fecha,
          referencia: r.referencia,
          descripcion: r.descripcion,
          cargoBanco: r.cargo,
          abonoBanco: r.abono,
        })),
      );
    loadCsv(typeBank);
    check(
      'BAN-1-sql',
      100,
      db.query('select sum(abono_banco-cargo_banco) neto from bank_statement_lines where company_id=?').get(co.id).neto,
    );
    const before = countLines();
    attempt(() => loadCsv(badDate));
    check('BAN-2-sql', 0, countLines() - before);
    const bankRef = (ref) => loadCsv('Fecha;Referencia;Descripcion;Monto\n2026-10-06;' + ref + ';SPEI;500');
    const beforeDedup = countLines();
    bankRef('CSV-900');
    bankRef('CSV-901');
    check('BAN-5', 2, countLines() - beforeDedup);
    const cBefore = countLines();
    bankRef('SPEI-900');
    bankRef('SPEI-901');
    check('control-distintas', 2, countLines() - cBefore);
    const creditXml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-01-03T10:00:00" TipoDeComprobante="E" SubTotal="100" Total="100" Moneda="USD" TipoCambio="18" MetodoPago="PUE" FormaPago="15">
<cfdi:CfdiRelacionados TipoRelacion="01"><cfdi:CfdiRelacionado UUID="${A}"/><cfdi:CfdiRelacionado UUID="${B}"/></cfdi:CfdiRelacionados>
<cfdi:Emisor Rfc="AAA010101AAA" Nombre="QA" RegimenFiscal="601"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="Cliente" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="G02"/>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Bonificación" ValorUnitario="100" Importe="100" ObjetoImp="01"/></cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="22222222-2222-3333-4444-555555555556" FechaTimbrado="2026-01-03T10:05:00"/></cfdi:Complemento></cfdi:Comprobante>`;
    const parsedCredit = { ...inv('NC'), ...xml(creditXml), direction: 'EMITIDO' };
    check('control-relaciones', 2, parsedCredit.relatedDocs?.length);
    const tras = [usd(A), usd(B), parsedCredit];
    check('control-cartera-multiple-usd', 1800, calc(tras).cxcTotal);
    check('USD-5', 100, position(tras).netUsdCents / 100);
    check('control-sat-enero', false, unpaid([inv(A), rep([dr(A, 100, '2026-01-03')])], 2026, 1).hasUnpaidEmitidos);

    const { inventoryPeriod } = await import('../src/lib/supabase/supabase-inventory-period');
    const mockInventory = async (fail) => {
      const fake = createClient('http://127.0.0.1:9', 'mock', {
        auth: { autoRefreshToken: false, persistSession: false },
        global: {
          fetch: Object.assign(
            async (input) => {
              const u = new URL(String(input)),
                table = u.pathname.split('/').at(-1);
              if (table === 'companies')
                return Response.json([
                  { id: co.id, name: co.name, rfc: co.rfc, current_year: 2026, current_period: 10 },
                ]);
              if (table === 'inventory_periods') {
                const p = u.searchParams.get('periodo');
                if (p === 'eq.' + fail)
                  return Response.json({ message: 'Fallo de consulta simulado' }, { status: 400 });
                if (p === 'eq.10')
                  return Response.json([
                    {
                      id: 'inv',
                      initial_inventory: 1000,
                      purchases_override: 0,
                      final_inventory: 400,
                      poliza_id: 'p',
                      method: 'ANALITICO',
                    },
                  ]);
                if (p === 'eq.9') return Response.json([{ final_inventory: 850 }]);
              }
              return Response.json([]);
            },
            { preconnect() {} },
          ),
        },
      });
      client.from = fake.from.bind(fake);
      try {
        const data = await inventoryPeriod.getInventoryPeriod(co.id, 2026, fail === 9 ? 10 : fail === 11 ? 12 : 10);
        return [data.initialInventory, data.finalInventory, data.polizaId, data.costOfSales];
      } catch {
        return 'error';
      } finally {
        client.from = from;
      }
    };
    check('control-lectura-inv', [1000, 400, 'p', 600], await mockInventory(0));
    check('INV-4', 'error', await mockInventory(10));
    check('INV-4-anterior', 'error', await mockInventory(11));
    const fullyCredited = [usd(A), usd(B), { ...parsedCredit, total: 200, subtotal: 200 }];
    check('control-credito-total', 0, calc(fullyCredited).cxcTotal);
    check('USD-5-total', 0, position(fullyCredited).netUsdCents / 100);
    check('PPD-1-xml', false, unpaid(fullyCredited, 2026, 1).hasUnpaidEmitidos);
    const { computePayrollExtendedAmarre: extPayroll } = await import('../src/shared/engine/payroll-summary.engine');
    const ext = extPayroll({
      cfdis: [],
      trialBalance: [
        { ...acc('216-02-001'), periodCredits: 250, periodCharges: 0, finalBalance: 250, initialBalanceComputed: 0 },
      ],
      polizas: [],
      ejercicio: 2026,
      periodo: 10,
    });
    check('NOM-1-rubro', 0, ext.rubros?.find((r) => r.key === 'ISR')?.librosAmount);

    check('control-vigente', true, existsPol(disposal.id));

    check(
      'BAN-5-repetida',
      0,
      (() => {
        const n = countLines();
        bankRef('CSV-900');
        return countLines() - n;
      })(),
    );
    check(
      'BAN-2-lector',
      'rechazado',
      attempt(() => read(badDate, '')),
    );
    check(
      'BAN-3-lector',
      'rechazado',
      attempt(() => read('Fecha;Concepto;Monto\n2026-10-01;SPEI;500\n2026-10-03;Pago', '')),
    );
    check(
      'BAN-1-conflicto',
      'rechazado',
      attempt(() => csv(typeBank.replace('300.00,A', '-300.00,A'))),
    );
    check('SAT-1-sin-estado', 3, (await satCase('<VerificaSolicitudDescargaResult CodEstatus="5000"/>'))[2]);
    check(
      'SAT-2-sin-paquetes',
      3,
      (
        await satCase(
          '<VerificaSolicitudDescargaResult EstadoSolicitud="5" CodigoEstadoSolicitud="5004" NumeroCFDIs="1"/>',
        )
      )[2],
    );
    check('NC-2-orden', -10, diot(params(received(natural.toReversed()), 2, ['N2']))[0]?.totalPagado);
    check('NC-2-periodo-anterior', -10, diot(params(received([...base, n1, n2]), 2, ['N2']))[0]?.totalPagado);
    check(
      'AF-2-reversion',
      'aceptado',
      attempt(() => del(disposal.id)),
    );
    check('AF-2-activo', null, state(af)?.baja_poliza_id);
    check(
      'AF-2-eliminar-revertido',
      'aceptado',
      attempt(() => removeAsset(af)),
    );
    const { supabaseInventory } = await import('../src/lib/supabase/supabase-inventory');
    const { executeSupabaseFixedAssetUpdate } = await import('../src/lib/supabase/supabase-asset-modification');
    const { assetRemoval } = await import('../src/lib/supabase/supabase-asset-removal');
    const message = async (action) => {
      try {
        await action();
        return '';
      } catch (error) {
        return error.message;
      }
    };
    const assetStub = createClient('http://127.0.0.1:9', 'mock', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input));
          if (init.method !== 'GET') throw Error('Escritura inesperada');
          if (url.pathname.endsWith('/fixed_assets')) {
            const retired = url.searchParams.get('id') === 'eq.baja';
            return Response.json([
              {
                company_id: co.id,
                fecha_adquisicion: '2025-11-01',
                meses_depreciados_previos: 6,
                baja_poliza_id: retired ? 'p' : null,
              },
            ]);
          }
          if (url.pathname.endsWith('/period_locks')) {
            return Response.json([
              {
                is_locked:
                  url.searchParams.get('ejercicio') === 'eq.2025' && url.searchParams.get('periodo') === 'eq.11',
              },
            ]);
          }
          return Response.json([]);
        },
      },
    });
    client.from = assetStub.from.bind(assetStub);
    try {
      check(
        'INV-2-supabase',
        true,
        (await message(() => supabaseInventory.saveInventoryPeriod(co.id, excess))).includes('excede'),
      );
      check(
        'AF-1-supabase',
        true,
        (await message(() => executeSupabaseFixedAssetUpdate('baja', { precioVenta: 7000 }))).includes(
          'póliza de baja',
        ),
      );
      check(
        'AF-2-supabase',
        true,
        (await message(() => assetRemoval.deleteFixedAsset('baja'))).includes('póliza de baja'),
      );
      check(
        'AF-3-supabase',
        true,
        (await message(() => executeSupabaseFixedAssetUpdate('historico', { mesesDepreciadosPrevios: 0 }))).includes(
          'CERRADO',
        ),
      );
    } finally {
      client.from = from;
    }
    return results;
  } finally {
    globalThis.fetch = previousFetch;
    db.exec('ROLLBACK TO auditoria_contable; RELEASE auditoria_contable');
  }
}
if (import.meta.main) console.log(JSON.stringify(await runCases(), null, 2));
