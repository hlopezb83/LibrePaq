// Generado con bun scripts/ci/mcp-engine.mjs --write. Editar los motores compartidos.
// src/shared/sat-agrupadores-balance.ts
var agrupadoresBalance = [
  { code: "101", name: "Caja", type: "ACTIVO", nature: "DEUDORA" },
  { code: "101.01", name: "Caja y efectivo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "102", name: "Bancos", type: "ACTIVO", nature: "DEUDORA" },
  { code: "102.01", name: "Bancos nacionales", type: "ACTIVO", nature: "DEUDORA" },
  { code: "102.02", name: "Bancos extranjeros", type: "ACTIVO", nature: "DEUDORA" },
  { code: "103", name: "Inversiones", type: "ACTIVO", nature: "DEUDORA" },
  { code: "103.01", name: "Inversiones temporales", type: "ACTIVO", nature: "DEUDORA" },
  { code: "105", name: "Clientes", type: "ACTIVO", nature: "DEUDORA" },
  { code: "105.01", name: "Clientes nacionales", type: "ACTIVO", nature: "DEUDORA" },
  { code: "105.02", name: "Clientes extranjeros", type: "ACTIVO", nature: "DEUDORA" },
  { code: "106", name: "Cuentas y documentos por cobrar a corto plazo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "106.01", name: "Cuentas y documentos por cobrar a corto plazo nacional", type: "ACTIVO", nature: "DEUDORA" },
  { code: "107", name: "Deudores diversos", type: "ACTIVO", nature: "DEUDORA" },
  { code: "107.01", name: "Funcionarios y empleados", type: "ACTIVO", nature: "DEUDORA" },
  { code: "107.02", name: "Socios y accionistas", type: "ACTIVO", nature: "DEUDORA" },
  { code: "107.05", name: "Otros deudores diversos", type: "ACTIVO", nature: "DEUDORA" },
  { code: "108", name: "Estimación de cuentas incobrables", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "109", name: "Pagos anticipados", type: "ACTIVO", nature: "DEUDORA" },
  { code: "109.01", name: "Seguros y fianzas pagados por anticipado nacional", type: "ACTIVO", nature: "DEUDORA" },
  { code: "110", name: "Subsidio al empleo por aplicar", type: "ACTIVO", nature: "DEUDORA" },
  { code: "110.01", name: "Subsidio al empleo por aplicar", type: "ACTIVO", nature: "DEUDORA" },
  { code: "113", name: "Impuestos a favor", type: "ACTIVO", nature: "DEUDORA" },
  { code: "113.01", name: "IVA a favor", type: "ACTIVO", nature: "DEUDORA" },
  { code: "113.02", name: "ISR a favor", type: "ACTIVO", nature: "DEUDORA" },
  { code: "113.03", name: "IETU / Otros impuestos a favor", type: "ACTIVO", nature: "DEUDORA" },
  { code: "113.06", name: "Subsidio al empleo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "115", name: "Inventario", type: "ACTIVO", nature: "DEUDORA" },
  { code: "115.01", name: "Inventario / Almacén general", type: "ACTIVO", nature: "DEUDORA" },
  { code: "115.02", name: "Materia prima y materiales", type: "ACTIVO", nature: "DEUDORA" },
  { code: "115.03", name: "Producción en proceso", type: "ACTIVO", nature: "DEUDORA" },
  { code: "115.04", name: "Productos terminados", type: "ACTIVO", nature: "DEUDORA" },
  { code: "118", name: "Impuestos acreditables pagados", type: "ACTIVO", nature: "DEUDORA" },
  { code: "118.01", name: "IVA acreditable pagado", type: "ACTIVO", nature: "DEUDORA" },
  { code: "118.02", name: "IVA acreditable de importación pagado", type: "ACTIVO", nature: "DEUDORA" },
  { code: "118.03", name: "IEPS acreditable pagado", type: "ACTIVO", nature: "DEUDORA" },
  { code: "119", name: "Impuestos acreditables por pagar", type: "ACTIVO", nature: "DEUDORA" },
  { code: "119.01", name: "IVA pendiente de pago", type: "ACTIVO", nature: "DEUDORA" },
  { code: "119.03", name: "IEPS pendiente de pago", type: "ACTIVO", nature: "DEUDORA" },
  { code: "120", name: "Anticipo a proveedores", type: "ACTIVO", nature: "DEUDORA" },
  { code: "120.01", name: "Anticipo a proveedores nacional", type: "ACTIVO", nature: "DEUDORA" },
  { code: "120.02", name: "Anticipo a proveedores extranjero", type: "ACTIVO", nature: "DEUDORA" },
  { code: "121", name: "Otros activos a corto plazo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "151", name: "Terrenos", type: "ACTIVO", nature: "DEUDORA" },
  { code: "151.01", name: "Terrenos", type: "ACTIVO", nature: "DEUDORA" },
  { code: "152", name: "Edificios", type: "ACTIVO", nature: "DEUDORA" },
  { code: "152.01", name: "Edificios", type: "ACTIVO", nature: "DEUDORA" },
  { code: "153", name: "Maquinaria y equipo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "153.01", name: "Maquinaria y equipo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "154", name: "Automóviles, autobuses, camiones de carga, tractocamiones", type: "ACTIVO", nature: "DEUDORA" },
  { code: "154.01", name: "Equipo de transporte", type: "ACTIVO", nature: "DEUDORA" },
  { code: "155", name: "Mobiliario y equipo de oficina", type: "ACTIVO", nature: "DEUDORA" },
  { code: "155.01", name: "Mobiliario y equipo de oficina", type: "ACTIVO", nature: "DEUDORA" },
  { code: "156", name: "Equipo de cómputo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "156.01", name: "Equipo de cómputo", type: "ACTIVO", nature: "DEUDORA" },
  { code: "157", name: "Equipo de comunicación", type: "ACTIVO", nature: "DEUDORA" },
  { code: "171", name: "Depreciación acumulada de activos fijos", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "171.01", name: "Depreciación acumulada de edificios", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "171.02", name: "Depreciación acumulada de maquinaria y equipo", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "171.03", name: "Depreciación acumulada de equipo de transporte", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "171.04", name: "Depreciación acumulada de mobiliario y equipo", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "171.05", name: "Depreciación acumulada de equipo de cómputo", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "173", name: "Gastos diferidos", type: "ACTIVO", nature: "DEUDORA" },
  { code: "173.01", name: "Gastos de instalación y organización", type: "ACTIVO", nature: "DEUDORA" },
  { code: "183", name: "Amortización acumulada de activos diferidos", type: "ACTIVO", nature: "ACREEDORA" },
  { code: "184", name: "Depósitos en garantía", type: "ACTIVO", nature: "DEUDORA" },
  { code: "201", name: "Proveedores", type: "PASIVO", nature: "ACREEDORA" },
  { code: "201.01", name: "Proveedores nacionales", type: "PASIVO", nature: "ACREEDORA" },
  { code: "201.02", name: "Proveedores extranjeros", type: "PASIVO", nature: "ACREEDORA" },
  { code: "202", name: "Cuentas por pagar a corto plazo", type: "PASIVO", nature: "ACREEDORA" },
  { code: "205", name: "Acreedores diversos a corto plazo", type: "PASIVO", nature: "ACREEDORA" },
  { code: "205.01", name: "Socios, accionistas o representante legal", type: "PASIVO", nature: "ACREEDORA" },
  { code: "205.02", name: "Acreedores diversos a corto plazo nacional", type: "PASIVO", nature: "ACREEDORA" },
  { code: "206", name: "Anticipo de clientes", type: "PASIVO", nature: "ACREEDORA" },
  { code: "206.01", name: "Anticipo de clientes nacional", type: "PASIVO", nature: "ACREEDORA" },
  { code: "208", name: "Impuestos trasladados cobrados", type: "PASIVO", nature: "ACREEDORA" },
  { code: "208.01", name: "IVA trasladado cobrado", type: "PASIVO", nature: "ACREEDORA" },
  { code: "208.02", name: "IEPS trasladado cobrado", type: "PASIVO", nature: "ACREEDORA" },
  { code: "209", name: "Impuestos trasladados no cobrados", type: "PASIVO", nature: "ACREEDORA" },
  { code: "209.01", name: "IVA trasladado no cobrado", type: "PASIVO", nature: "ACREEDORA" },
  { code: "209.02", name: "IEPS trasladado no cobrado", type: "PASIVO", nature: "ACREEDORA" },
  { code: "210", name: "Provisión de sueldos y salarios por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "210.01", name: "Provisión de sueldos y salarios por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "210.02", name: "Provisión de vacaciones por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "210.03", name: "Provisión de aguinaldo por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "211", name: "Provisión de contribuciones de seguridad social por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "211.01", name: "Provisión de IMSS patronal por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "211.02", name: "Provisión de SAR / RCV por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "211.03", name: "Provisión de INFONAVIT por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "213", name: "Impuestos y derechos por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "213.01", name: "IVA por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "213.02", name: "IEPS por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "213.03", name: "ISR por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "213.04", name: "Impuesto estatal sobre nóminas por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "213.07", name: "Otros impuestos y derechos por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "215", name: "PTU por pagar", type: "PASIVO", nature: "ACREEDORA" },
  { code: "215.01", name: "PTU por pagar del ejercicio", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216", name: "Impuestos retenidos", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.01", name: "Impuestos retenidos de ISR por sueldos y salarios", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.02", name: "Impuestos retenidos de ISR por asimilados a salarios", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.03", name: "Impuestos retenidos de ISR por arrendamiento", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.04", name: "Impuestos retenidos de ISR por servicios profesionales", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.09", name: "Otros impuestos retenidos (incl. ISR RESICO)", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.10", name: "Impuestos retenidos de IVA", type: "PASIVO", nature: "ACREEDORA" },
  { code: "216.11", name: "Retenciones de IMSS a los trabajadores", type: "PASIVO", nature: "ACREEDORA" },
  { code: "251", name: "Acreedores diversos a largo plazo", type: "PASIVO", nature: "ACREEDORA" },
  { code: "252", name: "Cuentas y créditos por pagar a largo plazo", type: "PASIVO", nature: "ACREEDORA" },
  { code: "252.01", name: "Cuentas por pagar a largo plazo nacional", type: "PASIVO", nature: "ACREEDORA" },
  { code: "301", name: "Capital social", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "301.01", name: "Capital fijo", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "301.02", name: "Capital variable", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "302", name: "Aportaciones para futuros aumentos de capital", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "303", name: "Reserva legal", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "303.01", name: "Reserva legal", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "304", name: "Resultado de ejercicios anteriores", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "304.01", name: "Utilidad de ejercicios anteriores", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "304.02", name: "Pérdida de ejercicios anteriores", type: "CAPITAL", nature: "DEUDORA" },
  { code: "305", name: "Resultado del ejercicio", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "305.01", name: "Utilidad del ejercicio", type: "CAPITAL", nature: "ACREEDORA" },
  { code: "305.02", name: "Pérdida del ejercicio", type: "CAPITAL", nature: "DEUDORA" }
];

// src/shared/sat-group-codes-catalog.ts
var SAT_GROUP_CODES = [
  ...agrupadoresBalance,
  { code: "401", name: "Ingresos propios", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "401.01", name: "Ventas y/o servicios gravados a la tasa general", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "401.02", name: "Ventas y/o servicios gravados a la tasa general de contado", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "401.03", name: "Ventas y/o servicios gravados a la tasa general a crédito", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "401.04", name: "Ventas y/o servicios gravados al 0%", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "401.07", name: "Ventas y/o servicios exentos", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "401.10", name: "Ventas y/o servicios de exportación al 0%", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "402", name: "Devoluciones, descuentos o bonificaciones sobre ingresos", type: "INGRESOS", nature: "DEUDORA" },
  { code: "402.01", name: "Devoluciones, descuentos o bonificaciones sobre ventas y/o servicios a tasa general", type: "INGRESOS", nature: "DEUDORA" },
  { code: "402.02", name: "Devoluciones, descuentos o bonificaciones sobre ventas al 0%", type: "INGRESOS", nature: "DEUDORA" },
  { code: "403", name: "Otros ingresos", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "501", name: "Costo de venta y/o servicio", type: "COSTOS", nature: "DEUDORA" },
  { code: "501.01", name: "Costo de venta", type: "COSTOS", nature: "DEUDORA" },
  { code: "501.02", name: "Servicios y/o mano de obra directa", type: "COSTOS", nature: "DEUDORA" },
  { code: "501.03", name: "Materia prima directa utilizada", type: "COSTOS", nature: "DEUDORA" },
  { code: "502", name: "Compras", type: "COSTOS", nature: "DEUDORA" },
  { code: "502.01", name: "Compras nacionales", type: "COSTOS", nature: "DEUDORA" },
  { code: "503", name: "Devoluciones, descuentos o bonificaciones sobre compras", type: "COSTOS", nature: "ACREEDORA" },
  { code: "601", name: "Gastos generales", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.01", name: "Sueldos y salarios", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.06", name: "Vacaciones", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.07", name: "Prima vacacional", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.12", name: "Aguinaldo", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.15", name: "Despensa y previsión social", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.26", name: "Cuotas al IMSS patronal", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.27", name: "Aportaciones al INFONAVIT", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.28", name: "Aportaciones al SAR / RCV", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.29", name: "Impuesto estatal sobre nóminas", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.32", name: "Servicios administrativos y honorarios", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.45", name: "Arrendamiento a personas morales residentes nacionales", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.46", name: "Arrendamiento a personas físicas residentes nacionales", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.48", name: "Combustibles y lubricantes", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.49", name: "Viáticos y gastos de viaje", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.50", name: "Teléfono, internet y telecomunicaciones", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.51", name: "Agua", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.52", name: "Energía eléctrica", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.55", name: "Papelería y artículos de oficina", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.56", name: "Mantenimiento y conservación", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.57", name: "Seguros y fianzas", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.60", name: "Cuotas y suscripciones", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.61", name: "Propaganda y publicidad", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.65", name: "Fletes y acarreos", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.74", name: "Gastos no deducibles (Art. 28 LISR)", type: "GASTOS", nature: "DEUDORA" },
  { code: "601.84", name: "Otros gastos generales", type: "GASTOS", nature: "DEUDORA" },
  { code: "602", name: "Gastos de venta", type: "GASTOS", nature: "DEUDORA" },
  { code: "602.01", name: "Sueldos y salarios de venta", type: "GASTOS", nature: "DEUDORA" },
  { code: "602.84", name: "Otros gastos de venta", type: "GASTOS", nature: "DEUDORA" },
  { code: "603", name: "Gastos de administración", type: "GASTOS", nature: "DEUDORA" },
  { code: "603.01", name: "Sueldos y salarios de administración", type: "GASTOS", nature: "DEUDORA" },
  { code: "603.84", name: "Otros gastos de administración", type: "GASTOS", nature: "DEUDORA" },
  { code: "611", name: "Impuesto Sobre la Renta", type: "GASTOS", nature: "DEUDORA" },
  { code: "611.01", name: "Impuesto Sobre la Renta del ejercicio", type: "GASTOS", nature: "DEUDORA" },
  { code: "613", name: "Depreciación contable", type: "GASTOS", nature: "DEUDORA" },
  { code: "613.01", name: "Depreciación contable de activos fijos", type: "GASTOS", nature: "DEUDORA" },
  { code: "613.03", name: "Depreciación de equipo de transporte", type: "GASTOS", nature: "DEUDORA" },
  { code: "613.04", name: "Depreciación de mobiliario y equipo de oficina", type: "GASTOS", nature: "DEUDORA" },
  { code: "613.05", name: "Depreciación de equipo de cómputo", type: "GASTOS", nature: "DEUDORA" },
  { code: "701", name: "Gastos financieros", type: "GASTOS", nature: "DEUDORA" },
  { code: "701.01", name: "Pérdida cambiaria", type: "GASTOS", nature: "DEUDORA" },
  { code: "701.04", name: "Intereses a cargo bancarios nacional", type: "GASTOS", nature: "DEUDORA" },
  { code: "701.10", name: "Comisiones bancarias", type: "GASTOS", nature: "DEUDORA" },
  { code: "702", name: "Productos financieros", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "702.01", name: "Utilidad cambiaria", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "702.04", name: "Intereses a favor bancarios nacional", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "702.10", name: "Otros productos financieros", type: "INGRESOS", nature: "ACREEDORA" },
  { code: "801", name: "UFIN del ejercicio (Cuenta de orden)", type: "ORDEN", nature: "DEUDORA" },
  { code: "801.01", name: "UFIN del ejercicio", type: "ORDEN", nature: "DEUDORA" },
  { code: "802", name: "CUFIN del ejercicio (Cuenta de orden)", type: "ORDEN", nature: "DEUDORA" },
  { code: "802.01", name: "CUFIN", type: "ORDEN", nature: "DEUDORA" },
  { code: "803", name: "CUCA del ejercicio (Cuenta de orden)", type: "ORDEN", nature: "DEUDORA" },
  { code: "803.01", name: "CUCA", type: "ORDEN", nature: "DEUDORA" },
  { code: "899", name: "Otras cuentas de orden", type: "ORDEN", nature: "DEUDORA" }
];

// src/shared/sat-cuentas-operativas.ts
var cuentasOperativas = {
  BANCO_PRINCIPAL: {
    code: "102-01-001",
    aliases: ["102-01-002"],
    satGroupCode: "102.01",
    fallbackType: "ACTIVO"
  },
  BANCO_SECUNDARIO: {
    code: "102-01-002",
    aliases: ["102-01-001"],
    satGroupCode: "102.01",
    fallbackType: "ACTIVO"
  },
  CLIENTES_NACIONALES: {
    code: "105-01-099",
    aliases: ["105-01-001", "105-01-002"],
    satGroupCode: "105.01",
    fallbackType: "ACTIVO"
  },
  ISR_ACREDITABLE_RETENIDO: {
    code: "113-02-001",
    aliases: [],
    satGroupCode: "113.02",
    fallbackType: "ACTIVO"
  },
  ISR_RETENIDO_PENDIENTE_COBRO: { code: "113-02-003", aliases: ["113-02-001"], satGroupCode: "113.02", fallbackType: "ACTIVO", noGenericAssetFallback: true },
  SUBSIDIO_EMPLEO_POR_APLICAR: {
    code: "110-01-001",
    aliases: ["113-02-001"],
    satGroupCode: "110.01",
    fallbackType: "ACTIVO",
    noGenericAssetFallback: true
  },
  IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES: {
    code: "113-03-001",
    aliases: ["113-02-001"],
    satGroupCode: "113.03",
    fallbackType: "ACTIVO",
    noGenericAssetFallback: true
  },
  IVA_ACREDITABLE_PAGADO: {
    code: "118-01-001",
    aliases: [],
    satGroupCode: "118.01",
    fallbackType: "ACTIVO"
  },
  IVA_PENDIENTE_PAGO: {
    code: "119-01-001",
    aliases: [],
    satGroupCode: "119.01",
    fallbackType: "ACTIVO"
  },
  IVA_RETENIDO_PENDIENTE_ENTERO: { code: "119-01-002", aliases: [], satGroupCode: "119.01", fallbackType: "ACTIVO" },
  PROVEEDORES_NACIONALES: {
    code: "201-01-099",
    aliases: ["201-01-001", "201-01-002"],
    satGroupCode: "201.01",
    fallbackType: "PASIVO"
  },
  SUELDOS_POR_PAGAR: {
    code: "210-01-001",
    aliases: ["216-01-001", "201-01-099", "201-01-001"],
    satGroupCode: "210.01",
    fallbackType: "PASIVO"
  },
  IVA_TRASLADADO_COBRADO: {
    code: "208-01-001",
    aliases: [],
    satGroupCode: "208.01",
    fallbackType: "PASIVO"
  },
  IVA_TRASLADADO_NO_COBRADO: {
    code: "209-01-001",
    aliases: [],
    satGroupCode: "209.01",
    fallbackType: "PASIVO"
  },
  IEPS_TRASLADADO_COBRADO: {
    code: "208-02-001",
    aliases: ["208-01-001"],
    satGroupCode: "208.02",
    fallbackType: "PASIVO"
  },
  IEPS_TRASLADADO_NO_COBRADO: {
    code: "209-02-001",
    aliases: ["209-01-001"],
    satGroupCode: "209.02",
    fallbackType: "PASIVO"
  },
  IEPS_ACREDITABLE_PAGADO: {
    code: "118-03-001",
    aliases: ["118-01-001"],
    satGroupCode: "118.03",
    fallbackType: "ACTIVO"
  },
  IEPS_PENDIENTE_PAGO: {
    code: "119-03-001",
    aliases: ["119-01-001"],
    satGroupCode: "119.03",
    fallbackType: "ACTIVO"
  },
  ISR_RETENIDO_POR_PAGAR: {
    code: "216-01-001",
    aliases: [],
    satGroupCode: "216.01",
    fallbackType: "PASIVO"
  },
  ISR_RETENIDO_SALARIOS: {
    code: "216-01-001",
    aliases: [],
    satGroupCode: "216.01",
    fallbackType: "PASIVO"
  },
  ISR_RETENIDO_ASIMILADOS: {
    code: "216-01-006",
    aliases: [],
    satGroupCode: "216.02",
    fallbackType: "PASIVO"
  },
  ISR_RETENIDO_HONORARIOS: {
    code: "216-01-004",
    aliases: [],
    satGroupCode: "216.04",
    fallbackType: "PASIVO"
  },
  IVA_RETENIDO_POR_PAGAR: {
    code: "216-01-002",
    aliases: [],
    satGroupCode: "216.10",
    fallbackType: "PASIVO"
  }
};

// src/shared/sat-constants.ts
var SAFETY_BOUNDS = {
  MAX_XML_CONCEPTOS: 1000,
  MAX_XML_TAGS: 2500,
  MAX_XML_BYTES: 5 * 1024 * 1024,
  MAX_ZIP_UNCOMPRESSED_BYTES: 50 * 1024 * 1024,
  MAX_CSV_ROWS: 5000,
  MAX_CSV_LINE_LENGTH: 8192,
  MAX_BATCH_CFDI: 250,
  MAX_ACCOUNT_LEVEL: 5,
  MAX_POLIZA_MOVEMENTS: 500
};
var FISCAL_ACCOUNT_ROLES = {
  ...cuentasOperativas,
  RESULTADO_DEL_EJERCICIO: {
    code: "305-01-001",
    aliases: ["301-02-001"],
    satGroupCode: "305.01",
    fallbackType: "CAPITAL"
  },
  INGRESOS_TASA_16: {
    code: "401-01-001",
    aliases: ["401-01-002"],
    satGroupCode: "401.01",
    fallbackType: "INGRESOS"
  },
  DEVOLUCIONES_DESCUENTOS: {
    code: "402-01-001",
    aliases: ["401-01-001", "401-01-002"],
    satGroupCode: "402.01",
    fallbackType: "INGRESOS"
  },
  COSTO_CLOUD_SERVIDORES: {
    code: "501-01-001",
    aliases: ["601-01-004"],
    satGroupCode: "501.02",
    fallbackType: "COSTOS"
  },
  SUELDOS_Y_SALARIOS: {
    code: "601-01-001",
    aliases: [],
    satGroupCode: "601.01",
    fallbackType: "GASTOS"
  },
  ARRENDAMIENTO: {
    code: "601-01-002",
    aliases: [],
    satGroupCode: "601.45",
    fallbackType: "GASTOS"
  },
  HONORARIOS_SERVICIOS: {
    code: "601-01-003",
    aliases: [],
    satGroupCode: "601.32",
    fallbackType: "GASTOS"
  },
  TELECOMUNICACIONES: {
    code: "601-01-004",
    aliases: ["601-01-003"],
    satGroupCode: "601.50",
    fallbackType: "GASTOS"
  },
  COMISIONES_BANCARIAS: {
    code: "601-01-005",
    aliases: ["601-01-003"],
    satGroupCode: "701.10",
    fallbackType: "GASTOS"
  },
  DEPRECIACION_ACUMULADA: {
    code: "171-01-001",
    aliases: ["156-01-001"],
    satGroupCode: "171",
    fallbackType: "ACTIVO"
  },
  GASTO_DEPRECIACION: {
    code: "601-01-006",
    aliases: ["601-01-003", "601-01-002"],
    satGroupCode: "601.84",
    fallbackType: "GASTOS"
  },
  GASTO_IMPUESTO_UTILIDAD: {
    code: "801-01-001",
    aliases: ["601-01-099", "601-01-003"],
    satGroupCode: "611.01",
    fallbackType: "GASTOS"
  },
  GASTO_NO_DEDUCIBLE: {
    code: "801-01-002",
    aliases: ["801-01-001"],
    satGroupCode: "601.74",
    fallbackType: "GASTOS"
  },
  IVA_A_FAVOR: {
    code: "113-01-001",
    aliases: ["118-01-001"],
    satGroupCode: "113.01",
    fallbackType: "ACTIVO"
  },
  IVA_ACREDITABLE_RETENIDO: {
    code: "113-01-002",
    aliases: [],
    satGroupCode: "113.01",
    fallbackType: "ACTIVO"
  },
  IVA_RETENIDO_PENDIENTE_COBRO: { code: "113-01-003", aliases: ["113-01-002"], satGroupCode: "113.01", fallbackType: "ACTIVO", noGenericAssetFallback: true },
  OTRAS_CUENTAS_POR_PAGAR: {
    code: "211-01-001",
    aliases: ["201-01-099", "201-01-001"],
    satGroupCode: "211.01",
    fallbackType: "PASIVO"
  },
  CUOTAS_PATRONALES_SUA_POR_PAGAR: {
    code: "211-01-002",
    aliases: ["211-01-001"],
    satGroupCode: "211.01",
    fallbackType: "PASIVO"
  },
  PROVISION_ISR_POR_PAGAR: {
    code: "213-01-002",
    aliases: ["201-01-099"],
    satGroupCode: "213.03",
    fallbackType: "PASIVO"
  },
  PROVISION_IVA_POR_PAGAR: {
    code: "213-01-001",
    aliases: ["208-01-001"],
    satGroupCode: "213.01",
    fallbackType: "PASIVO"
  },
  UTILIDAD_CAMBIARIA: {
    code: "702-01-001",
    aliases: ["401-01-001", "401-01-002"],
    satGroupCode: "702.01",
    fallbackType: "INGRESOS"
  },
  PERDIDA_CAMBIARIA: {
    code: "701-01-001",
    aliases: ["601-01-005", "601-01-003"],
    satGroupCode: "701.01",
    fallbackType: "GASTOS"
  }
};

// src/shared/engine/invariants-and-math.ts
class AccountingInvariantError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "AccountingInvariantError";
    this.code = code;
  }
}
function assertAccountingInvariant(condition, code, message) {
  if (!condition) {
    throw new AccountingInvariantError(code, message);
  }
}
function toCents(amount) {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num) || num === 0)
    return 0;
  if (Number.isInteger(num * 100))
    return num * 100;
  const [digits, exponent = "0"] = String(Math.abs(num)).split("e");
  return Math.sign(num) * Math.round(Number(digits + "e" + (Number(exponent) + 2)));
}
function fromCents(cents) {
  return Number((Math.round(cents) / 100).toFixed(2));
}
function sumCents(values) {
  let total = 0;
  for (let i = 0;i < values.length; i += 1) {
    total += toCents(values[i]);
  }
  return total;
}
var NEGATIVE_INITIAL_BALANCE_ALLOWED_TYPES = new Set([
  "CAPITAL",
  "INGRESOS",
  "COSTOS",
  "GASTOS"
]);

// src/shared/engine/closing-movements.ts
var closingMovementsRegistry = new WeakMap;
function registerClosingMovementsForTrialBalance(trialBalance, closingMap) {
  if (closingMap.size > 0) {
    closingMovementsRegistry.set(trialBalance, closingMap);
  }
}
function getRegisteredClosingMovements(trialBalance) {
  return closingMovementsRegistry.get(trialBalance);
}
function serializeClosingMovements(closingMap) {
  if (!closingMap || closingMap.size === 0)
    return;
  const out = {};
  for (const [accountId, cm] of closingMap) {
    out[accountId] = { cargoCents: cm.cargoCents, abonoCents: cm.abonoCents };
  }
  return out;
}
function backOutClosingMovementsFromAccounts(accounts, closingMap) {
  const parentCodes = new Set(accounts.map((a) => a.parentCode).filter((p) => Boolean(p)));
  const hasAffectable = accounts.some((a) => a.isAffectable);
  const isLeaf = (a) => hasAffectable ? a.isAffectable : !parentCodes.has(a.code);
  const byCode = new Map;
  for (const a of accounts) {
    if (isLeaf(a)) {
      const cm = closingMap.get(a.id);
      const chgCents = toCents(a.periodCharges) - (cm?.cargoCents ?? 0);
      const credCents = toCents(a.periodCredits) - (cm?.abonoCents ?? 0);
      const initCents = toCents(a.initialBalanceComputed);
      const finalCents = a.nature === "DEUDORA" ? initCents + chgCents - credCents : initCents + credCents - chgCents;
      byCode.set(a.code, {
        ...a,
        periodCharges: fromCents(chgCents),
        periodCredits: fromCents(credCents),
        finalBalance: fromCents(finalCents)
      });
    } else {
      byCode.set(a.code, { ...a });
    }
  }
  const childrenByParent = new Map;
  for (const node of byCode.values()) {
    if (!node.parentCode)
      continue;
    const list = childrenByParent.get(node.parentCode) ?? [];
    list.push(node);
    childrenByParent.set(node.parentCode, list);
  }
  const parentsDesc = [...byCode.values()].filter((a) => !isLeaf(a) && (childrenByParent.get(a.code)?.length ?? 0) > 0).sort((a, b) => b.level - a.level);
  for (const parent of parentsDesc) {
    const children = childrenByParent.get(parent.code) ?? [];
    let initC = 0;
    let chgC = 0;
    let credC = 0;
    let finC = 0;
    for (const child of children) {
      if (child.type === "ORDEN" && parent.type !== "ORDEN")
        continue;
      const sign = parent.nature === child.nature ? 1 : -1;
      initC += sign * toCents(child.initialBalanceComputed);
      chgC += toCents(child.periodCharges);
      credC += toCents(child.periodCredits);
      finC += sign * toCents(child.finalBalance);
    }
    parent.initialBalanceComputed = fromCents(initC);
    parent.periodCharges = fromCents(chgC);
    parent.periodCredits = fromCents(credC);
    parent.finalBalance = fromCents(finC);
  }
  return accounts.map((a) => byCode.get(a.code) ?? a);
}

// src/shared/engine/financial-reports-rollup.ts
function computeTrialBalanceTotals(computedAccounts) {
  const accountCodes = new Set(computedAccounts.map((a) => a.code));
  const tbRoots = computedAccounts.filter((a) => a.level === 1 || !a.parentCode || !accountCodes.has(a.parentCode));
  let totalChgCents = 0;
  let totalCredCents = 0;
  let initDeudorCents = 0;
  let initAcreedorCents = 0;
  let finalDeudorCents = 0;
  let finalAcreedorCents = 0;
  for (const a of tbRoots) {
    totalChgCents += toCents(a.periodCharges);
    totalCredCents += toCents(a.periodCredits);
    if (a.nature === "DEUDORA") {
      initDeudorCents += toCents(a.initialBalanceComputed);
      finalDeudorCents += toCents(a.finalBalance);
    } else {
      initAcreedorCents += toCents(a.initialBalanceComputed);
      finalAcreedorCents += toCents(a.finalBalance);
    }
  }
  return {
    initialDeudor: fromCents(initDeudorCents),
    initialAcreedor: fromCents(initAcreedorCents),
    totalCargos: fromCents(totalChgCents),
    totalAbonos: fromCents(totalCredCents),
    finalDeudor: fromCents(finalDeudorCents),
    finalAcreedor: fromCents(finalAcreedorCents)
  };
}
function isClosingTargetCapitalAccount(acc, closingMap) {
  if (acc.type !== "CAPITAL")
    return false;
  if (closingMap?.has(acc.id))
    return true;
  if (isResultOfExerciseAccount(acc))
    return true;
  const lower = acc.name.toLowerCase();
  return (acc.code.startsWith("302") || acc.satGroupCode.startsWith("302")) && (lower.includes("resultado") || lower.includes("utilidad"));
}
function sumClosingCapitalCents(accounts, leafIds, closingMap) {
  return accounts.filter((a) => leafIds.has(a.id) && isClosingTargetCapitalAccount(a, closingMap)).reduce((s, a) => s + (a.nature === "ACREEDORA" ? 1 : -1) * toCents(a.finalBalance), 0);
}
function isResultOfExerciseAccount(acc) {
  return acc.type === "CAPITAL" && (acc.code.startsWith("305") || acc.satGroupCode.startsWith("305"));
}
function rollUpTrialBalanceAccounts(accounts, priorChargesMap, priorCreditsMap, currentChargesMap, currentCreditsMap, options) {
  const byCode = new Map;
  const zeroResults = Boolean(options?.zeroResultInitialBalances);
  for (const acc of accounts) {
    const priorChg = priorChargesMap.get(acc.id) || 0;
    const priorCred = priorCreditsMap.get(acc.id) || 0;
    const chg = currentChargesMap.get(acc.id) || 0;
    const cred = currentCreditsMap.get(acc.id) || 0;
    const isPersistentAcc = acc.type === "ACTIVO" || acc.type === "PASIVO" || acc.type === "ORDEN" || acc.type === "CAPITAL";
    const allowOpening = !options?.zeroAllInitialBalances && (!zeroResults || isPersistentAcc);
    const openingCents = acc.isAffectable && allowOpening ? toCents(acc.initialBalance) : 0;
    const initCents = acc.isAffectable ? acc.nature === "DEUDORA" ? openingCents + priorChg - priorCred : openingCents + priorCred - priorChg : 0;
    const finalCents = acc.nature === "DEUDORA" ? initCents + chg - cred : initCents + cred - chg;
    byCode.set(acc.code, {
      ...acc,
      initialBalanceComputed: fromCents(initCents),
      periodCharges: fromCents(chg),
      periodCredits: fromCents(cred),
      finalBalance: fromCents(finalCents)
    });
  }
  const sortedDesc = [...byCode.values()].sort((a, b) => b.level - a.level);
  for (const node of sortedDesc) {
    if (!node.parentCode)
      continue;
    const parent = byCode.get(node.parentCode);
    if (!parent)
      continue;
    if (node.type === "ORDEN" && parent.type !== "ORDEN")
      continue;
    const sign = parent.nature === node.nature ? 1 : -1;
    const parentInit = toCents(parent.initialBalanceComputed) + sign * toCents(node.initialBalanceComputed);
    const parentChg = toCents(parent.periodCharges) + toCents(node.periodCharges);
    const parentCred = toCents(parent.periodCredits) + toCents(node.periodCredits);
    const parentFinal = parent.nature === "DEUDORA" ? parentInit + parentChg - parentCred : parentInit + parentCred - parentChg;
    parent.initialBalanceComputed = fromCents(parentInit);
    parent.periodCharges = fromCents(parentChg);
    parent.periodCredits = fromCents(parentCred);
    parent.finalBalance = fromCents(parentFinal);
  }
  return accounts.map((a) => byCode.get(a.code) ?? {
    ...a,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  });
}

// src/shared/date-utils.ts
function parseCalendarDate(dateStr, fallbackYear = 2026, fallbackMonth = 10) {
  const clean = (dateStr ?? "").trim();
  const match = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(clean);
  if (match) {
    const rawYear = Number.parseInt(match[1] ?? "", 10);
    const rawMonth = Number.parseInt(match[2] ?? "", 10);
    const rawDay = match[3] ? Number.parseInt(match[3], 10) : 1;
    const year = rawYear >= 1990 && rawYear <= 2100 ? rawYear : fallbackYear;
    const month = rawMonth >= 1 && rawMonth <= 12 ? rawMonth : fallbackMonth;
    const maxDay = new Date(year, month, 0).getDate();
    const day = Math.max(1, Math.min(maxDay, Number.isFinite(rawDay) ? rawDay : 1));
    return {
      year,
      month,
      day,
      isoDate: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    };
  }
  const safeYear = fallbackYear >= 1990 && fallbackYear <= 2100 ? fallbackYear : 2026;
  const safeMonth = fallbackMonth >= 1 && fallbackMonth <= 12 ? fallbackMonth : 10;
  return {
    year: safeYear,
    month: safeMonth,
    day: 1,
    isoDate: `${safeYear}-${String(safeMonth).padStart(2, "0")}-01`
  };
}
var MEXICO_TIMEZONE = "America/Mexico_City";
var MEXICO_PARTS_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: MEXICO_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
function getMexicoDateParts(date = new Date) {
  const parts = MEXICO_PARTS_FORMATTER.formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute")
  };
}
function getTodayLocalIso(now = new Date) {
  const { year, month, day } = getMexicoDateParts(now);
  return `${year}-${month}-${day}`;
}

// src/shared/bank-registry.ts
var bankGroup = /^102(?:[.-]|$)/;
function isBankAccount(a) {
  return a.bankRegistered === true || bankGroup.test(a.code.trim()) || bankGroup.test(a.satGroupCode?.trim()) || bankGroup.test(a.parentCode?.trim() ?? "");
}
function bankRegistryEnabled(accounts) {
  return accounts.some((a) => a.bankEligibility !== undefined);
}
function bankEligible(a, day) {
  if (a.type !== "ACTIVO" || !a.isAffectable || !isBankAccount(a))
    return false;
  if (a.bankEligibility === undefined && !a.bankChoiceRequired)
    return true;
  if (a.bankEligibility !== undefined && a.bankEligibility !== "verified" || /^102[.-]01[.-]00[12]$/.test(a.code.trim()))
    return false;
  if (day === undefined)
    return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && parseCalendarDate(day).isoDate === day && (!a.bankValidFrom || day >= a.bankValidFrom) && (!a.bankValidTo || day <= a.bankValidTo);
}

// src/shared/engine/add-posting-bank-choice.ts
function bankChoiceRequired(accounts) {
  return bankRegistryEnabled(accounts) || accounts.some((account) => account.bankChoiceRequired);
}
function selectableBank(account, day) {
  const local = account.bankChoiceRequired && account.bankEligibility === undefined;
  return (account.bankEligibility === "verified" || local) && !/^102[.-]01[.-]00[12]$/.test(account.code.trim()) && bankEligible(account, day);
}

// src/shared/engine/auto-poliza-account-matching.ts
var STRICT_FISCAL_MAJOR_GROUPS = new Set([
  "101",
  "102",
  "105",
  "107",
  "110",
  "113",
  "118",
  "119",
  "201",
  "205",
  "208",
  "209",
  "211",
  "213",
  "216",
  "701",
  "702"
]);
var IVA_HINT = { include: /\biva\b|valor agregado/i, exclude: /\bisr\b|\bieps\b|cedular|local/i };
var IEPS_HINT = { include: /\bieps\b|especial sobre produc/i, exclude: /\bisr\b/i };
var ISR_HINT = { include: /\bisr\b|renta|sueldo|salari|honorar|asimil|arrend/i, exclude: /\biva\b|\bieps\b/i };
var CAMBIARIA_HINT = { include: /cambiari|fluctuaci|tipo de cambio/i };
var ROLE_NAME_HINTS = {
  BANCO_PRINCIPAL: { include: /banc|cheques|inversi/i, exclude: /caja/i },
  BANCO_SECUNDARIO: { include: /banc|cheques|inversi/i, exclude: /caja/i },
  CLIENTES_NACIONALES: { include: /client/i },
  PROVEEDORES_NACIONALES: { include: /proveed/i },
  ISR_ACREDITABLE_RETENIDO: ISR_HINT,
  ISR_RETENIDO_PENDIENTE_COBRO: ISR_HINT,
  SUBSIDIO_EMPLEO_POR_APLICAR: { include: /subsidio/i },
  IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES: { include: /local|estatal|cedular/i, exclude: /\biva\b|\bisr\b/i },
  IVA_ACREDITABLE_PAGADO: IVA_HINT,
  IVA_PENDIENTE_PAGO: IVA_HINT,
  IVA_RETENIDO_PENDIENTE_ENTERO: IVA_HINT,
  IVA_TRASLADADO_COBRADO: IVA_HINT,
  IVA_TRASLADADO_NO_COBRADO: IVA_HINT,
  IEPS_TRASLADADO_COBRADO: IEPS_HINT,
  IEPS_TRASLADADO_NO_COBRADO: IEPS_HINT,
  IEPS_ACREDITABLE_PAGADO: IEPS_HINT,
  IEPS_PENDIENTE_PAGO: IEPS_HINT,
  ISR_RETENIDO_POR_PAGAR: ISR_HINT,
  ISR_RETENIDO_SALARIOS: ISR_HINT,
  ISR_RETENIDO_ASIMILADOS: ISR_HINT,
  ISR_RETENIDO_HONORARIOS: ISR_HINT,
  IVA_RETENIDO_POR_PAGAR: IVA_HINT,
  IVA_A_FAVOR: IVA_HINT,
  IVA_ACREDITABLE_RETENIDO: IVA_HINT,
  IVA_RETENIDO_PENDIENTE_COBRO: IVA_HINT,
  OTRAS_CUENTAS_POR_PAGAR: { include: /imss|infonavit|seguridad social|cuotas|retenciones|acreedor/i },
  CUOTAS_PATRONALES_SUA_POR_PAGAR: { include: /imss|infonavit|seguridad social|cuotas|sar|sua/i },
  PROVISION_ISR_POR_PAGAR: ISR_HINT,
  PROVISION_IVA_POR_PAGAR: IVA_HINT,
  COMISIONES_BANCARIAS: { include: /comisi/i },
  UTILIDAD_CAMBIARIA: CAMBIARIA_HINT,
  PERDIDA_CAMBIARIA: CAMBIARIA_HINT
};
function satMajorOf(satGroupCode) {
  return (satGroupCode || "").trim().slice(0, 3);
}
function firstCodeSegment(code) {
  return (code || "").trim().split(/[-.\s]/)[0] ?? "";
}
function matchesSatMajor(a, major) {
  const sat = (a.satGroupCode || "").trim();
  return sat === major || sat.startsWith(`${major}.`);
}
function matchesCodeMask(a, major) {
  const sat = (a.satGroupCode || "").trim();
  if (sat && satMajorOf(sat) !== major)
    return false;
  const seg = firstCodeSegment(a.code);
  return seg === major || seg === `${major}0`;
}
function findAccountByRoleMajor(accounts, roleKey, roleSatGroupCode) {
  const major = satMajorOf(roleSatGroupCode);
  if (major.length !== 3)
    return;
  const hint = ROLE_NAME_HINTS[roleKey];
  const notExcluded = (a) => !(hint?.exclude && hint.exclude.test(a.name || ""));
  const included = (a) => Boolean(hint?.include && hint.include.test(a.name || ""));
  const bySat = accounts.filter((a) => a.isAffectable && matchesSatMajor(a, major) && notExcluded(a));
  const satPreferred = bySat.find(included);
  if (satPreferred)
    return satPreferred;
  const byMask = accounts.filter((a) => a.isAffectable && matchesCodeMask(a, major) && notExcluded(a));
  const maskPreferred = byMask.find(included);
  if (maskPreferred)
    return maskPreferred;
  if (bySat.length > 0)
    return bySat[0];
  if (!hint?.include && byMask.length > 0)
    return byMask[0];
  return;
}

// src/shared/engine/auto-poliza-account-resolver.ts
function resolveFiscalAccount(accounts, roleKey, explicitIdOrCode) {
  assertAccountingInvariant(accounts.length > 0, "EMPTY_CATALOG", "El catálogo de cuentas está vacío para la empresa activa.");
  if (roleKey === "IVA_RETENIDO_PENDIENTE_ENTERO" || roleKey === "IVA_RETENIDO_POR_PAGAR" || roleKey === "IVA_PENDIENTE_PAGO") {
    const spec = FISCAL_ACCOUNT_ROLES[roleKey];
    const dedicated = accounts.find((a) => a.code === spec.code && a.isAffectable && a.type === spec.fallbackType && a.satGroupCode === spec.satGroupCode && /iva/i.test(a.name) && (roleKey === "IVA_PENDIENTE_PAGO" ? !/reten/i.test(a.name) : /reten/i.test(a.name)) && (roleKey !== "IVA_RETENIDO_POR_PAGAR" || !/ppd|pendiente de pago/i.test(a.name)));
    if (!dedicated)
      throw new Error("Revise o dé de alta la cuenta exclusiva " + spec.code + " con agrupador " + spec.satGroupCode + " antes de contabilizar.");
    return dedicated;
  }
  const bankRole = roleKey === "BANCO_PRINCIPAL" || roleKey === "BANCO_SECUNDARIO";
  if (explicitIdOrCode) {
    const explicit = accounts.find((a) => a.id === explicitIdOrCode || a.code === explicitIdOrCode);
    if (explicit && isBankAccount(explicit) && bankChoiceRequired(accounts) && (!bankRole || !selectableBank(explicit))) {
      throw Error("Revisa el auxiliar bancario y su uso en la póliza.");
    }
    if (explicit && explicit.isAffectable)
      return explicit;
  }
  if (bankRole && bankChoiceRequired(accounts))
    throw Error("Selecciona explícitamente el banco de la operación.");
  const role = FISCAL_ACCOUNT_ROLES[roleKey];
  const byExactCode = accounts.find((a) => a.code === role.code && a.isAffectable);
  if (byExactCode)
    return byExactCode;
  for (const aliasCode of role.aliases) {
    const byAlias = accounts.find((a) => a.code === aliasCode && a.isAffectable);
    if (byAlias)
      return byAlias;
  }
  const bySatCode = accounts.find((a) => a.isAffectable && a.satGroupCode === role.satGroupCode);
  if (bySatCode)
    return bySatCode;
  const byMajor = findAccountByRoleMajor(accounts, roleKey, role.satGroupCode);
  if (byMajor)
    return byMajor;
  const blockGenericFallback = "noGenericAssetFallback" in role && Boolean(role.noGenericAssetFallback) || role.satGroupCode.startsWith("110") || role.satGroupCode.startsWith("113");
  if (blockGenericFallback) {
    const fallback113 = accounts.find((a) => a.isAffectable && a.code === "113-02-001");
    if (fallback113)
      return fallback113;
    assertAccountingInvariant(false, "ACCOUNT_NOT_FOUND", `No se encontró cuenta contable específica (${role.code} ni 113-02-001) para el rol ${roleKey}. Crea o habilita la cuenta antes de contabilizar.`);
  }
  assertAccountingInvariant(!STRICT_FISCAL_MAJOR_GROUPS.has(satMajorOf(role.satGroupCode)), "ACCOUNT_NOT_FOUND", `No se encontró cuenta contable específica (${role.code}, agrupador ${role.satGroupCode}) para el rol ${roleKey}. Crea o habilita la cuenta en el catálogo antes de contabilizar.`);
  const byFallbackType = accounts.find((a) => a.isAffectable && a.type === role.fallbackType);
  if (byFallbackType)
    return byFallbackType;
  const firstAffectable = accounts.find((a) => a.isAffectable) ?? accounts[0];
  assertAccountingInvariant(firstAffectable !== undefined, "ACCOUNT_NOT_FOUND", `No se encontró cuenta contable para el rol ${roleKey} (${role.code}).`);
  return firstAffectable;
}

// src/shared/engine/auto-poliza-helpers.ts
var CREDIT_NOTE_NON_CASH_FORMAS = new Set(["15", "17", "30", "99"]);
// src/shared/cfdi-xml-nodes.ts
var UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
var ISOLATED_BRANCHES = new Set(["Addenda"]);
// src/shared/engine/auto-poliza-nomina-splits.ts
var ISR_REINTEGRO_TIPOS = new Set(["001", "004", "005"]);
var DED_211_TIPOS = new Set(["009", "010"]);

// src/shared/engine/auto-poliza-nomina.ts
var ASIMILADOS_TIPO_REGIMEN = new Set(["05", "06", "07", "08", "09", "10", "11"]);
// src/shared/engine/financial-reports-postclose.ts
function getLeafIds(accounts) {
  const parentCodes = new Set(accounts.map((a) => a.parentCode).filter((p) => Boolean(p)));
  const hasAffectable = accounts.some((a) => a.isAffectable);
  const leafIds = new Set;
  for (const a of accounts) {
    if (parentCodes.has(a.code))
      continue;
    if (!hasAffectable || a.isAffectable) {
      leafIds.add(a.id);
    }
  }
  return leafIds;
}
function normalizePostCloseP13Accounts(accounts, periodo, closingMovementsByAccountId) {
  if (periodo !== 13)
    return { isPreCloseP13: false, accounts: [...accounts] };
  const effectiveClosing = closingMovementsByAccountId ?? getRegisteredClosingMovements(accounts);
  if (effectiveClosing && effectiveClosing.size > 0) {
    const hasMatchingNonZero = accounts.some((a) => {
      const cm = effectiveClosing.get(a.id);
      return Boolean(cm && (cm.cargoCents !== 0 || cm.abonoCents !== 0));
    });
    if (hasMatchingNonZero) {
      return {
        isPreCloseP13: true,
        accounts: backOutClosingMovementsFromAccounts(accounts, effectiveClosing)
      };
    }
  }
  const pnl = accounts.filter((a) => (a.type === "INGRESOS" || a.type === "COSTOS" || a.type === "GASTOS") && (a.isAffectable || a.level >= 2));
  if (pnl.length === 0)
    return { isPreCloseP13: false, accounts: [...accounts] };
  const allClosed = pnl.every((a) => toCents(a.finalBalance) === 0);
  const hadActivity = pnl.some((a) => toCents(a.initialBalanceComputed) !== 0 || toCents(a.periodCharges) > 0 || toCents(a.periodCredits) > 0);
  if (!allClosed || !hadActivity)
    return { isPreCloseP13: false, accounts: [...accounts] };
  const leafIds = getLeafIds(accounts);
  const adjusted = accounts.map((a) => {
    if (a.type === "INGRESOS" || a.type === "COSTOS" || a.type === "GASTOS") {
      const initCents = toCents(a.initialBalanceComputed);
      const chgCents = toCents(a.periodCharges);
      const credCents = toCents(a.periodCredits);
      if (a.nature === "ACREEDORA") {
        const normalSign = initCents >= 0;
        const preCloseCents = normalSign ? initCents + credCents : initCents;
        return {
          ...a,
          periodCharges: normalSign ? 0 : fromCents(chgCents),
          periodCredits: normalSign ? fromCents(credCents) : 0,
          finalBalance: fromCents(preCloseCents)
        };
      }
      const normalSign = initCents >= 0;
      const preCloseCents = normalSign ? initCents + chgCents : initCents;
      return {
        ...a,
        periodCharges: normalSign ? fromCents(chgCents) : 0,
        periodCredits: normalSign ? 0 : fromCents(credCents),
        finalBalance: fromCents(preCloseCents)
      };
    }
    if (isClosingTargetCapitalAccount(a)) {
      return { ...a, finalBalance: a.initialBalanceComputed };
    }
    return a;
  });
  const byCode = new Map(adjusted.map((a) => [a.code, { ...a }]));
  const pnlParents = [...byCode.values()].filter((a) => (a.type === "INGRESOS" || a.type === "COSTOS" || a.type === "GASTOS") && !leafIds.has(a.id)).sort((a, b) => b.level - a.level);
  for (const parent of pnlParents) {
    const children = [...byCode.values()].filter((c) => c.parentCode === parent.code);
    if (children.length === 0)
      continue;
    let initC = 0;
    let chgC = 0;
    let credC = 0;
    let finC = 0;
    for (const child of children) {
      const sign = parent.nature === child.nature ? 1 : -1;
      initC += sign * toCents(child.initialBalanceComputed);
      chgC += toCents(child.periodCharges);
      credC += toCents(child.periodCredits);
      finC += sign * toCents(child.finalBalance);
    }
    parent.initialBalanceComputed = fromCents(initC);
    parent.periodCharges = fromCents(chgC);
    parent.periodCredits = fromCents(credC);
    parent.finalBalance = fromCents(finC);
    byCode.set(parent.code, parent);
  }
  return {
    isPreCloseP13: true,
    accounts: adjusted.map((a) => byCode.get(a.code) ?? a)
  };
}
// src/shared/engine/financial-reports-classification.ts
function getCodePrefixNumber(acc) {
  const satMatch = (acc.satGroupCode || "").trim().match(/^(\d{3})/);
  if (satMatch?.[1])
    return Number(satMatch[1]);
  const codeMatch = (acc.code || "").trim().match(/^(\d{3})/);
  return codeMatch?.[1] ? Number(codeMatch[1]) : 0;
}
function isNonDeductible801Account(acc) {
  return acc.code === "801-01-002" || acc.satGroupCode === "601.74" || acc.satGroupCode.startsWith("601.74");
}
function isIsrExpenseAccount(acc) {
  if (acc.type === "ORDEN")
    return false;
  if (isNonDeductible801Account(acc))
    return false;
  if (acc.satGroupCode.startsWith("611"))
    return true;
  if (acc.code.startsWith("801-01-001"))
    return true;
  return acc.code.startsWith("8") && !acc.satGroupCode.startsWith("601");
}
function classifyPnlBucket(acc) {
  if (isIsrExpenseAccount(acc))
    return "ISR";
  if (acc.code.startsWith("702") || acc.satGroupCode.startsWith("702"))
    return "RIF_PRODUCTOS";
  if (acc.code.startsWith("701") || acc.satGroupCode.startsWith("701"))
    return "RIF_GASTOS";
  if (acc.type === "INGRESOS")
    return "INGRESOS";
  if (acc.type === "COSTOS")
    return "COSTOS";
  return "GASTOS";
}
// src/shared/engine/financial-reports-helpers.ts
function resolveAccumulatedEarningsAccount(accounts) {
  const byExact = accounts.find((a) => a.code === "301-02-001" && a.isAffectable);
  if (byExact)
    return byExact;
  const bySatExact = accounts.find((a) => a.satGroupCode === "304.01" && a.isAffectable);
  if (bySatExact)
    return bySatExact;
  const bySatPrefix = accounts.find((a) => a.satGroupCode.startsWith("304") && a.isAffectable);
  if (bySatPrefix)
    return bySatPrefix;
  const otherCap = accounts.find((a) => a.type === "CAPITAL" && a.isAffectable && !isResultOfExerciseAccount(a));
  if (otherCap)
    return otherCap;
  return resolveFiscalAccount(accounts, "RESULTADO_DEL_EJERCICIO");
}
function sumRootByTypeCents(accounts, targetType, expectedNature) {
  const sameTypeCodes = new Set(accounts.filter((a) => a.type === targetType).map((a) => a.code));
  const roots = accounts.filter((a) => a.type === targetType && (!a.parentCode || !sameTypeCodes.has(a.parentCode)));
  return roots.reduce((sum, a) => {
    const sign = a.nature === expectedNature ? 1 : -1;
    return sum + sign * toCents(a.finalBalance);
  }, 0);
}
function isCapitalGanadoAccount(acc) {
  const lower = acc.name.toLowerCase();
  const sat = (acc.satGroupCode || "").trim();
  return acc.code.startsWith("301-02") && sat.startsWith("304") || sat.startsWith("304") || acc.code.startsWith("303") || sat.startsWith("303") || acc.code.startsWith("304") || acc.code.startsWith("305") || sat.startsWith("305") || lower.includes("resultado") || lower.includes("utilidades acumuladas") || lower.includes("reserva");
}
function buildScopedBucketRows(accounts, bucket, leafIds) {
  const matchingLeaves = accounts.filter((a) => (a.type === "INGRESOS" || a.type === "COSTOS" || a.type === "GASTOS") && leafIds.has(a.id) && classifyPnlBucket(a) === bucket);
  if (matchingLeaves.length === 0)
    return [];
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const hasAncestor = (leaf, targetCode) => {
    let currParent = leaf.parentCode;
    for (let step = 0;step < 16 && currParent; step += 1) {
      if (currParent === targetCode)
        return true;
      currParent = byCode.get(currParent)?.parentCode ?? null;
    }
    return false;
  };
  const hasLevel2Ancestor = (leaf) => {
    let currParent = leaf.parentCode;
    for (let step = 0;step < 16 && currParent; step += 1) {
      const pNode = byCode.get(currParent);
      if (!pNode)
        break;
      if (pNode.level === 2)
        return true;
      currParent = pNode.parentCode ?? null;
    }
    return false;
  };
  const rows = [];
  for (const acc of accounts) {
    if (acc.type !== "INGRESOS" && acc.type !== "COSTOS" && acc.type !== "GASTOS")
      continue;
    if (acc.level < 2)
      continue;
    if (leafIds.has(acc.id)) {
      if (classifyPnlBucket(acc) === bucket)
        rows.push(acc);
      continue;
    }
    if (acc.level === 2) {
      const descendants = matchingLeaves.filter((l) => hasAncestor(l, acc.code) || !hasLevel2Ancestor(l) && l.code.startsWith(acc.code.slice(0, 4)));
      if (descendants.length === 0)
        continue;
      let initC = 0;
      let chgC = 0;
      let credC = 0;
      let finC = 0;
      for (const l of descendants) {
        const sign = acc.nature === l.nature ? 1 : -1;
        initC += sign * toCents(l.initialBalanceComputed);
        chgC += toCents(l.periodCharges);
        credC += toCents(l.periodCredits);
        finC += sign * toCents(l.finalBalance);
      }
      const hasAnyActivity = initC !== 0 || chgC !== 0 || credC !== 0 || finC !== 0 || classifyPnlBucket(acc) === bucket;
      if (!hasAnyActivity)
        continue;
      rows.push({
        ...acc,
        initialBalanceComputed: fromCents(initC),
        periodCharges: fromCents(chgC),
        periodCredits: fromCents(credC),
        finalBalance: fromCents(finC)
      });
    }
  }
  return rows;
}

// src/shared/engine/financial-reports-segments.ts
var INTER_SEGMENT_BRIDGE_ACCOUNT_ID = "__cuenta_puente_inter_segmento__";
var INTER_SEGMENT_BRIDGE_ACCOUNT_NAME = "Cuenta Puente Inter-Segmento";
function buildBridgeAccount() {
  return {
    id: INTER_SEGMENT_BRIDGE_ACCOUNT_ID,
    companyId: "",
    code: "205-99-999",
    name: INTER_SEGMENT_BRIDGE_ACCOUNT_NAME,
    type: "PASIVO",
    nature: "ACREEDORA",
    satGroupCode: "205.99",
    level: 1,
    parentCode: null,
    isAffectable: true,
    currency: "MXN",
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  };
}
function resolvePoliza(row) {
  return Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
}
function scopeMovementsToSegment(accounts, movs, segmentId) {
  if (!segmentId)
    return { accounts, movs };
  const scoped = movs.filter((row) => (row.business_segment_id ?? null) === segmentId);
  const groups = new Map;
  for (const row of scoped) {
    const p = resolvePoliza(row);
    if (!p)
      continue;
    const key = row.poliza_id ?? `period:${p.ejercicio}:${p.periodo}:${p.origin ?? ""}`;
    const entry = groups.get(key) ?? { net: 0, sample: row };
    entry.net += toCents(row.cargo) - toCents(row.abono);
    groups.set(key, entry);
  }
  const bridges = [];
  for (const { net, sample } of groups.values()) {
    if (net === 0)
      continue;
    bridges.push({
      account_id: INTER_SEGMENT_BRIDGE_ACCOUNT_ID,
      cargo: net < 0 ? fromCents(-net) : 0,
      abono: net > 0 ? fromCents(net) : 0,
      business_segment_id: segmentId,
      poliza_id: sample.poliza_id,
      polizas: resolvePoliza(sample) ?? null
    });
  }
  if (bridges.length === 0)
    return { accounts, movs: scoped };
  const hasBridge = accounts.some((a) => a.id === INTER_SEGMENT_BRIDGE_ACCOUNT_ID);
  return {
    accounts: hasBridge ? accounts : [...accounts, buildBridgeAccount()],
    movs: [...scoped, ...bridges]
  };
}

// src/shared/engine/financial-statements-from-balance.ts
function buildFinancialStatementsFromTrialBalance(company, computedAccounts, ejercicio, periodo, options) {
  const totals = computeTrialBalanceTotals(computedAccounts);
  const closingMap = options?.closingMovementsByAccountId ?? getRegisteredClosingMovements(computedAccounts);
  const { isPreCloseP13, accounts: erSourceAccounts } = normalizePostCloseP13Accounts(computedAccounts, periodo, closingMap);
  const erLeafIds = getLeafIds(erSourceAccounts);
  const sumBucketCents = (bucket, expectedNature) => {
    let ytd = 0;
    let period = 0;
    for (const a of erSourceAccounts) {
      if (a.type !== "INGRESOS" && a.type !== "COSTOS" && a.type !== "GASTOS")
        continue;
      if (!erLeafIds.has(a.id))
        continue;
      if (classifyPnlBucket(a) !== bucket)
        continue;
      const sign = a.nature === expectedNature ? 1 : -1;
      ytd += sign * toCents(a.finalBalance);
      period += expectedNature === "ACREEDORA" ? toCents(a.periodCredits) - toCents(a.periodCharges) : toCents(a.periodCharges) - toCents(a.periodCredits);
    }
    return { ytd, period };
  };
  const ing = sumBucketCents("INGRESOS", "ACREEDORA");
  const cos = sumBucketCents("COSTOS", "DEUDORA");
  const gas = sumBucketCents("GASTOS", "DEUDORA");
  const rifProd = sumBucketCents("RIF_PRODUCTOS", "ACREEDORA");
  const rifGas = sumBucketCents("RIF_GASTOS", "DEUDORA");
  const isr = sumBucketCents("ISR", "DEUDORA");
  const utilidadBrutaCents = ing.ytd - cos.ytd;
  const utilidadOperativaCents = utilidadBrutaCents - gas.ytd;
  const rifNetoCents = rifProd.ytd - rifGas.ytd;
  const uaiCents = utilidadOperativaCents + rifNetoCents;
  const utilidadNetaCents = uaiCents - isr.ytd;
  const pUtilidadBrutaCents = ing.period - cos.period;
  const pUtilidadOperativaCents = pUtilidadBrutaCents - gas.period;
  const pRifNetoCents = rifProd.period - rifGas.period;
  const pUaiCents = pUtilidadOperativaCents + pRifNetoCents;
  const pUtilidadNetaCents = pUaiCents - isr.period;
  const bsLeafIds = getLeafIds(computedAccounts);
  const isVisibleBsRow = (a, targetType) => a.type === targetType && (a.level >= 2 || !a.parentCode && a.isAffectable);
  const erAccById = new Map(erSourceAccounts.map((a) => [a.id, a]));
  const resolveCapitalRow = (a) => {
    if (!isClosingTargetCapitalAccount(a, closingMap))
      return a;
    const effective = isPreCloseP13 ? erAccById.get(a.id) ?? a : a;
    return toCents(effective.finalBalance) !== 0 ? effective : null;
  };
  const activosAccs = computedAccounts.filter((a) => isVisibleBsRow(a, "ACTIVO"));
  const pasivosAccs = computedAccounts.filter((a) => isVisibleBsRow(a, "PASIVO"));
  const capitalAccs = computedAccounts.filter((a) => isVisibleBsRow(a, "CAPITAL")).map(resolveCapitalRow).filter((a) => a !== null);
  const totalActivoCents = sumRootByTypeCents(computedAccounts, "ACTIVO", "DEUDORA");
  const totalPasivoCents = sumRootByTypeCents(computedAccounts, "PASIVO", "ACREEDORA");
  const totalCapitalAllCents = sumRootByTypeCents(computedAccounts, "CAPITAL", "ACREEDORA");
  const postCloseCapitalCents = sumClosingCapitalCents(computedAccounts, bsLeafIds, closingMap);
  const preCloseCapitalCents = sumClosingCapitalCents(erSourceAccounts, erLeafIds, closingMap);
  const closingDeltaCapitalCents = isPreCloseP13 ? postCloseCapitalCents - preCloseCapitalCents : 0;
  const totalCapitalBaseCents = totalCapitalAllCents - closingDeltaCapitalCents;
  const totalPasivoMasCapitalCents = totalPasivoCents + totalCapitalBaseCents + utilidadNetaCents;
  const activoCirculante = activosAccs.filter((a) => getCodePrefixNumber(a) < 150);
  const activoNoCirculante = activosAccs.filter((a) => getCodePrefixNumber(a) >= 150);
  const totalActivoCircCents = computedAccounts.filter((a) => a.type === "ACTIVO" && bsLeafIds.has(a.id) && getCodePrefixNumber(a) < 150).reduce((s, a) => s + (a.nature === "DEUDORA" ? 1 : -1) * toCents(a.finalBalance), 0);
  const totalActivoNoCircCents = totalActivoCents - totalActivoCircCents;
  const pasivoCortoPlazo = pasivosAccs.filter((a) => getCodePrefixNumber(a) < 250);
  const pasivoLargoPlazo = pasivosAccs.filter((a) => getCodePrefixNumber(a) >= 250);
  const totalPasivoCpCents = computedAccounts.filter((a) => a.type === "PASIVO" && bsLeafIds.has(a.id) && getCodePrefixNumber(a) < 250).reduce((s, a) => s + (a.nature === "ACREEDORA" ? 1 : -1) * toCents(a.finalBalance), 0);
  const totalPasivoLpCents = totalPasivoCents - totalPasivoCpCents;
  const capitalLeafs = computedAccounts.filter((a) => a.type === "CAPITAL" && bsLeafIds.has(a.id)).map(resolveCapitalRow).filter((a) => a !== null);
  const capitalContribuido = capitalLeafs.filter((a) => !isCapitalGanadoAccount(a));
  const capitalGanado = capitalLeafs.filter((a) => isCapitalGanadoAccount(a));
  const totalCapContribCents = capitalContribuido.reduce((s, a) => s + (a.nature === "ACREEDORA" ? 1 : -1) * toCents(a.finalBalance), 0);
  const totalCapGanadoCents = totalCapitalBaseCents - totalCapContribCents + utilidadNetaCents;
  const totalActivo = fromCents(totalActivoCents);
  const totalPasivo = fromCents(totalPasivoCents);
  const totalCapitalBase = fromCents(totalCapitalBaseCents);
  const utilidadNeta = fromCents(utilidadNetaCents);
  const totalPasivoMasCapital = fromCents(totalPasivoMasCapitalCents);
  return {
    company,
    ejercicio,
    periodo,
    closingMovementsByAccountId: periodo === 13 ? serializeClosingMovements(closingMap) : undefined,
    trialBalance: computedAccounts,
    totals,
    incomeStatement: {
      ingresos: buildScopedBucketRows(erSourceAccounts, "INGRESOS", erLeafIds),
      totalIngresos: fromCents(ing.ytd),
      costos: buildScopedBucketRows(erSourceAccounts, "COSTOS", erLeafIds),
      totalCostos: fromCents(cos.ytd),
      utilidadBruta: fromCents(utilidadBrutaCents),
      gastos: buildScopedBucketRows(erSourceAccounts, "GASTOS", erLeafIds),
      totalGastos: fromCents(gas.ytd),
      utilidadOperativa: fromCents(utilidadOperativaCents),
      rifProductos: buildScopedBucketRows(erSourceAccounts, "RIF_PRODUCTOS", erLeafIds),
      totalRifProductos: fromCents(rifProd.ytd),
      rifGastos: buildScopedBucketRows(erSourceAccounts, "RIF_GASTOS", erLeafIds),
      totalRifGastos: fromCents(rifGas.ytd),
      rifNeto: fromCents(rifNetoCents),
      utilidadAntesImpuestos: fromCents(uaiCents),
      isrEjercicio: buildScopedBucketRows(erSourceAccounts, "ISR", erLeafIds),
      totalIsr: fromCents(isr.ytd),
      utilidadNeta,
      isPreCloseP13,
      periodTotals: {
        totalIngresos: fromCents(ing.period),
        totalCostos: fromCents(cos.period),
        utilidadBruta: fromCents(pUtilidadBrutaCents),
        totalGastos: fromCents(gas.period),
        utilidadOperativa: fromCents(pUtilidadOperativaCents),
        totalRifProductos: fromCents(rifProd.period),
        totalRifGastos: fromCents(rifGas.period),
        rifNeto: fromCents(pRifNetoCents),
        utilidadAntesImpuestos: fromCents(pUaiCents),
        totalIsr: fromCents(isr.period),
        utilidadNeta: fromCents(pUtilidadNetaCents)
      }
    },
    balanceSheet: {
      activos: activosAccs,
      totalActivo,
      pasivos: pasivosAccs,
      totalPasivo,
      capital: capitalAccs,
      totalCapitalBase,
      utilidadEjercicio: utilidadNeta,
      totalPasivoMasCapital,
      isBalanced: Math.abs(totalActivoCents - totalPasivoMasCapitalCents) <= 1,
      nifB6: {
        activoCirculante,
        totalActivoCirculante: fromCents(totalActivoCircCents),
        activoNoCirculante,
        totalActivoNoCirculante: fromCents(totalActivoNoCircCents),
        pasivoCortoPlazo,
        totalPasivoCortoPlazo: fromCents(totalPasivoCpCents),
        pasivoLargoPlazo,
        totalPasivoLargoPlazo: fromCents(totalPasivoLpCents),
        capitalContribuido,
        totalCapitalContribuido: fromCents(totalCapContribCents),
        capitalGanado,
        totalCapitalGanado: fromCents(totalCapGanadoCents)
      }
    }
  };
}
// src/shared/engine/financial-reports.engine.ts
function computeFinancialStatementsData(company, catalogAccounts, movs, ejercicio, periodo, options) {
  const segmentFilter = options?.businessSegmentId?.trim() || null;
  const { accounts, movs: scopedMovs } = scopeMovementsToSegment(catalogAccounts, movs, segmentFilter);
  const isPersistentBalanceAcc = new Map(accounts.map((a) => [
    a.id,
    a.type === "ACTIVO" || a.type === "PASIVO" || a.type === "ORDEN" || a.type === "CAPITAL"
  ]));
  const priorChargesMap = new Map;
  const priorCreditsMap = new Map;
  const currentChargesMap = new Map;
  const currentCreditsMap = new Map;
  const closingMovementsMap = new Map;
  let priorUnclosedCargoCents = 0;
  let priorUnclosedAbonoCents = 0;
  let hasPriorYearMovements = false;
  for (const row of scopedMovs) {
    const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    if (!p)
      continue;
    const accId = row.account_id;
    const cargoCents = toCents(row.cargo);
    const abonoCents = toCents(row.abono);
    if (p.ejercicio < ejercicio) {
      hasPriorYearMovements = true;
      if (isPersistentBalanceAcc.get(accId)) {
        priorChargesMap.set(accId, (priorChargesMap.get(accId) || 0) + cargoCents);
        priorCreditsMap.set(accId, (priorCreditsMap.get(accId) || 0) + abonoCents);
      } else {
        priorUnclosedCargoCents += cargoCents;
        priorUnclosedAbonoCents += abonoCents;
      }
    } else if (p.ejercicio === ejercicio) {
      if (p.periodo < periodo) {
        priorChargesMap.set(accId, (priorChargesMap.get(accId) || 0) + cargoCents);
        priorCreditsMap.set(accId, (priorCreditsMap.get(accId) || 0) + abonoCents);
      } else if (p.periodo === periodo) {
        currentChargesMap.set(accId, (currentChargesMap.get(accId) || 0) + cargoCents);
        currentCreditsMap.set(accId, (currentCreditsMap.get(accId) || 0) + abonoCents);
        if (periodo === 13 && p.origin === "CIERRE_ANUAL") {
          const prev = closingMovementsMap.get(accId) ?? { cargoCents: 0, abonoCents: 0 };
          prev.cargoCents += cargoCents;
          prev.abonoCents += abonoCents;
          closingMovementsMap.set(accId, prev);
        }
      }
    }
  }
  if (hasPriorYearMovements && !segmentFilter) {
    for (const acc of accounts) {
      if (!acc.isAffectable)
        continue;
      if (acc.type !== "INGRESOS" && acc.type !== "COSTOS" && acc.type !== "GASTOS") {
        continue;
      }
      const initCents = toCents(acc.initialBalance);
      if (initCents === 0)
        continue;
      if (acc.nature === "ACREEDORA") {
        priorUnclosedAbonoCents += initCents;
      } else {
        priorUnclosedCargoCents += initCents;
      }
    }
  }
  if (priorUnclosedCargoCents !== 0 || priorUnclosedAbonoCents !== 0) {
    try {
      const accumAcc = resolveAccumulatedEarningsAccount(accounts);
      priorChargesMap.set(accumAcc.id, (priorChargesMap.get(accumAcc.id) || 0) + priorUnclosedCargoCents);
      priorCreditsMap.set(accumAcc.id, (priorCreditsMap.get(accumAcc.id) || 0) + priorUnclosedAbonoCents);
    } catch {}
  }
  const computedAccounts = rollUpTrialBalanceAccounts(accounts, priorChargesMap, priorCreditsMap, currentChargesMap, currentCreditsMap, { zeroResultInitialBalances: hasPriorYearMovements, zeroAllInitialBalances: Boolean(segmentFilter) });
  registerClosingMovementsForTrialBalance(computedAccounts, closingMovementsMap);
  const report = buildFinancialStatementsFromTrialBalance(company, computedAccounts, ejercicio, periodo, closingMovementsMap.size > 0 ? { closingMovementsByAccountId: closingMovementsMap } : undefined);
  return segmentFilter ? { ...report, businessSegmentId: segmentFilter } : report;
}
// src/shared/engine/cxc-cxp-bank-match.ts
var GENERIC_RFCS = new Set(["XAXX010101000", "XEXX010101000"]);
var STOP_WORDS = new Set([
  "SA",
  "DE",
  "CV",
  "SAPI",
  "SRL",
  "SC",
  "AC",
  "SAS",
  "SOCIEDAD",
  "ANONIMA",
  "EMPRESA",
  "SERVICIOS",
  "SERVICIO",
  "COMERCIAL",
  "COMERCIALIZADORA",
  "MEXICO",
  "MEXICANA",
  "MEXICANO",
  "GRUPO",
  "INDUSTRIAL",
  "CONSULTORIA",
  "CONSTRUCTORA",
  "DISTRIBUIDORA",
  "SOLUCIONES",
  "TECNOLOGIA",
  "TECNOLOGIAS",
  "SISTEMAS",
  "CORPORATIVO",
  "CORPORACION",
  "INMOBILIARIA",
  "TRANSPORTES",
  "LOGISTICA",
  "INTERNACIONAL",
  "NACIONAL",
  "ASOCIADOS",
  "CAPITAL",
  "VARIABLE",
  "RESPONSABILIDAD",
  "LIMITADA",
  "CIVIL",
  "PROMOTORA",
  "INVERSION",
  "INVERSIONES",
  "DESARROLLO",
  "PRODUCTOS",
  "VENTAS",
  "COMPRAS",
  "GENERAL",
  "NORTE",
  "CENTRO",
  "BANCO",
  "PAGOS",
  "COBRO"
]);
// src/shared/engine/cxc-cxp-payment-valuation.ts
function resolveCurrencyRate(doc) {
  const cur = (doc.moneda || "MXN").toUpperCase();
  return cur !== "MXN" && doc.tipoCambio > 0 ? doc.tipoCambio : 1;
}
function diffCalendarDays(fromIso, toIso) {
  const a = parseCalendarDate(fromIso);
  const b = parseCalendarDate(toIso);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.max(0, Math.round((utcB - utcA) / 86400000));
}
function resolveDrPaymentInfo(paymentDoc, dr, targetDoc, singleRelatedDoc) {
  const pCurrency = (dr.pagoMoneda || paymentDoc.moneda || "MXN").toUpperCase();
  const hasExplicitPagoTc = pCurrency !== "MXN" && (Boolean(dr.pagoMoneda) && (dr.pagoTipoCambio ?? 0) > 0 || !dr.pagoMoneda && (paymentDoc.moneda || "MXN").toUpperCase() === pCurrency && paymentDoc.tipoCambio > 0);
  const pTc = dr.pagoMoneda ? pCurrency !== "MXN" && (dr.pagoTipoCambio ?? 0) > 0 ? dr.pagoTipoCambio : 1 : resolveCurrencyRate(paymentDoc);
  const drCurrency = (dr.monedaDr || pCurrency).toUpperCase();
  const invCurrency = (targetDoc?.moneda || "MXN").toUpperCase();
  const invTc = targetDoc ? resolveCurrencyRate(targetDoc) : 1;
  const hasInvForeignTc = invCurrency !== "MXN" && invTc > 0;
  let paidMxn;
  if (drCurrency === "MXN") {
    paidMxn = dr.impPagado;
  } else if (drCurrency === pCurrency) {
    const rate = pCurrency !== "MXN" && hasExplicitPagoTc && pTc > 0 ? pTc : invCurrency === drCurrency && hasInvForeignTc ? invTc : pTc;
    paidMxn = dr.impPagado * rate;
  } else if (dr.equivalenciaDr && dr.equivalenciaDr > 0) {
    const paymentRate = pCurrency === invCurrency && !hasExplicitPagoTc ? invTc : pTc;
    paidMxn = dr.impPagado / dr.equivalenciaDr * paymentRate;
  } else if (singleRelatedDoc && paymentDoc.total > 0 && pCurrency === "MXN") {
    paidMxn = paymentDoc.total;
  } else {
    paidMxn = dr.impPagado * invTc;
  }
  let paidOrig;
  if (invCurrency !== "MXN") {
    if (drCurrency === invCurrency) {
      paidOrig = dr.impPagado;
    } else if (pCurrency === invCurrency && dr.equivalenciaDr && dr.equivalenciaDr > 0) {
      paidOrig = dr.impPagado / dr.equivalenciaDr;
    } else {
      paidOrig = invTc > 0 ? paidMxn / invTc : 0;
    }
  }
  const effectiveTc = pCurrency !== "MXN" && hasExplicitPagoTc && pTc > 0 ? pTc : drCurrency === invCurrency && hasInvForeignTc ? invTc : 1;
  const paymentCurrency = pCurrency !== "MXN" && hasExplicitPagoTc && pTc > 0 ? pCurrency : drCurrency === invCurrency && hasInvForeignTc ? invCurrency : "MXN";
  return { paidMxn, paidOrig, effectiveTc, paymentCurrency, drCurrency };
}

// src/shared/engine/cxc-cxp-helpers.ts
function allocateCreditNoteEntries(doc, fechaPago, ppdByUuid, appliedMxnCentsByUuid, pushParcialidad, cancelledInvoiceUuids) {
  const docCur = (doc.moneda || "MXN").toUpperCase();
  const docRate = resolveCurrencyRate(doc);
  const rawDocs = doc.relatedDocs && doc.relatedDocs.length > 0 ? doc.relatedDocs : doc.uuidRelacionado ? doc.uuidRelacionado.split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean).map((u) => ({ idDocumento: u, numParcialidad: 0, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 })) : [];
  if (rawDocs.length === 0)
    return;
  const pushAllocated = (targetUuid, mxnCents, explicitOrig) => {
    if (mxnCents <= 0)
      return;
    const targetDoc = ppdByUuid.get(targetUuid);
    const invCur = (targetDoc?.moneda || "MXN").toUpperCase();
    const invRate = targetDoc ? resolveCurrencyRate(targetDoc) : 1;
    const paidOrig = explicitOrig !== undefined ? explicitOrig : invCur !== "MXN" ? fromCents(Math.round(mxnCents / (docCur === invCur ? docRate : invRate))) : undefined;
    appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + mxnCents);
    pushParcialidad(targetUuid, {
      paymentUuid: doc.uuid,
      fechaPago,
      numParcialidad: 0,
      impPagadoMxn: fromCents(mxnCents),
      impPagadoOrig: paidOrig,
      paymentTc: docRate,
      paymentCurrency: docCur,
      isCreditNote: true
    });
  };
  if (rawDocs.some((dr) => dr.impPagado > 0)) {
    for (const dr of rawDocs) {
      const targetUuid = (dr.idDocumento || "").trim().toUpperCase();
      if (!targetUuid || dr.impPagado <= 0 || cancelledInvoiceUuids?.has(targetUuid))
        continue;
      const targetDoc = ppdByUuid.get(targetUuid);
      const drCur = (dr.monedaDr || docCur).toUpperCase();
      const drRate = drCur === docCur ? docRate : targetDoc ? resolveCurrencyRate(targetDoc) : 1;
      const mxnCents = drCur === "MXN" ? toCents(dr.impPagado) : Math.round(toCents(dr.impPagado) * drRate);
      const invCur = (targetDoc?.moneda || "MXN").toUpperCase();
      pushAllocated(targetUuid, mxnCents, invCur !== "MXN" && drCur === invCur ? dr.impPagado : undefined);
    }
    return;
  }
  const targetUuids = [...new Set(rawDocs.map((r) => (r.idDocumento || "").trim().toUpperCase()).filter((u) => Boolean(u) && !cancelledInvoiceUuids?.has(u)))];
  if (targetUuids.length === 0)
    return;
  const totalCreditMxnCents = Math.max(0, Math.round(toCents(doc.total) * docRate));
  if (totalCreditMxnCents <= 0)
    return;
  if (targetUuids.length === 1) {
    pushAllocated(targetUuids[0], totalCreditMxnCents);
    return;
  }
  const capacities = targetUuids.map((u) => {
    const inv = ppdByUuid.get(u);
    if (!inv)
      return 0;
    const origMxnCents = toCents(inv.total * resolveCurrencyRate(inv));
    return Math.max(0, origMxnCents - (appliedMxnCentsByUuid.get(u) ?? 0));
  });
  const totalCap = capacities.reduce((s, c) => s + c, 0);
  const allocs = new Array(targetUuids.length).fill(0);
  if (totalCap > 0) {
    let assigned = 0;
    for (let i = 0;i < targetUuids.length; i += 1) {
      const share = Math.min(capacities[i], Math.floor(totalCreditMxnCents * capacities[i] / totalCap));
      allocs[i] = share;
      assigned += share;
    }
    let rem = totalCreditMxnCents - assigned;
    for (let i = 0;i < targetUuids.length && rem > 0; i += 1) {
      const room = Math.max(0, capacities[i] - allocs[i]);
      const add = Math.min(rem, room);
      allocs[i] = allocs[i] + add;
      rem -= add;
    }
    if (rem > 0)
      allocs[targetUuids.length - 1] = allocs[targetUuids.length - 1] + rem;
  } else {
    const base = Math.floor(totalCreditMxnCents / targetUuids.length);
    let rem = totalCreditMxnCents - base * targetUuids.length;
    for (let i = 0;i < targetUuids.length; i += 1) {
      allocs[i] = base + (rem > 0 ? 1 : 0);
      if (rem > 0)
        rem -= 1;
    }
  }
  for (let i = 0;i < targetUuids.length; i += 1) {
    pushAllocated(targetUuids[i], allocs[i]);
  }
}

// src/shared/engine/cxc-cxp-cancelled-rep.ts
function collectCancelledInvoiceUuids(cfdis, companyId) {
  const cancelled = new Set;
  for (const doc of cfdis) {
    if (doc.tipoComprobante !== "I" || doc.statusSat !== "CANCELADO")
      continue;
    if (companyId && doc.companyId && doc.companyId !== companyId)
      continue;
    const uuid = (doc.uuid || "").trim().toUpperCase();
    if (uuid)
      cancelled.add(uuid);
  }
  return cancelled;
}
function collectCancelledRepTargets(cfdis, companyId) {
  const targets = new Set;
  for (const doc of cfdis) {
    if (doc.tipoComprobante !== "P" || doc.statusSat !== "CANCELADO")
      continue;
    if (companyId && doc.companyId && doc.companyId !== companyId)
      continue;
    for (const dr of doc.relatedDocs ?? []) {
      const uuid = (dr.idDocumento || "").trim().toUpperCase();
      if (uuid)
        targets.add(uuid);
    }
    const rel = (doc.uuidRelacionado || "").trim().toUpperCase();
    if (rel)
      targets.add(rel);
  }
  return targets;
}

// src/shared/engine/cxc-cxp-applications.ts
function indexPortfolioApplications(companyId, cfdis, asOfDate) {
  const companyCfdis = cfdis.filter((c) => (!companyId || !c.companyId || c.companyId === companyId) && c.statusSat !== "CANCELADO");
  const cancelledRepTargets = collectCancelledRepTargets(cfdis, companyId);
  const cancelledInvoiceUuids = collectCancelledInvoiceUuids(cfdis, companyId);
  const ppdInvoices = companyCfdis.filter((c) => c.tipoComprobante === "I" && c.metodoPago === "PPD" && parseCalendarDate(c.fecha).isoDate <= asOfDate);
  const ppdByUuid = new Map;
  for (const inv of ppdInvoices) {
    if (inv.uuid)
      ppdByUuid.set(inv.uuid.trim().toUpperCase(), inv);
  }
  const parcialidadesByUuid = new Map;
  const appliedMxnCentsByUuid = new Map;
  const pushParcialidad = (targetUuid, entry) => {
    const list = parcialidadesByUuid.get(targetUuid);
    if (list)
      list.push(entry);
    else
      parcialidadesByUuid.set(targetUuid, [entry]);
  };
  for (const doc of companyCfdis) {
    if (doc.tipoComprobante !== "P")
      continue;
    if (doc.relatedDocs && doc.relatedDocs.length > 0) {
      const singleDoc = doc.relatedDocs.length === 1;
      for (const dr of doc.relatedDocs) {
        const drFechaPago = parseCalendarDate(dr.fechaPago ?? doc.fechaPago ?? doc.fecha).isoDate;
        if (drFechaPago > asOfDate)
          continue;
        const targetUuid = (dr.idDocumento || "").trim().toUpperCase();
        if (!targetUuid || cancelledInvoiceUuids.has(targetUuid))
          continue;
        const targetDoc = ppdByUuid.get(targetUuid);
        const info = resolveDrPaymentInfo(doc, dr, targetDoc, singleDoc);
        const paidMxnCents = toCents(info.paidMxn);
        appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + paidMxnCents);
        const isValidZero = dr.impSaldoInsoluto === 0 && (dr.impSaldoAnt <= 0 || dr.impPagado >= dr.impSaldoAnt - 0.01);
        pushParcialidad(targetUuid, {
          paymentUuid: doc.uuid,
          fechaPago: drFechaPago,
          numParcialidad: dr.numParcialidad || 1,
          impPagadoMxn: fromCents(paidMxnCents),
          impPagadoOrig: info.paidOrig !== undefined ? fromCents(toCents(info.paidOrig)) : undefined,
          impSaldoInsolutoDr: dr.impSaldoInsoluto,
          drIsValidZero: isValidZero,
          drCurrency: info.drCurrency,
          paymentTc: info.effectiveTc,
          paymentCurrency: info.paymentCurrency
        });
      }
    } else if (doc.uuidRelacionado) {
      const fechaPago = parseCalendarDate(doc.fechaPago || doc.fecha).isoDate;
      if (fechaPago > asOfDate)
        continue;
      const targetUuids = doc.uuidRelacionado.split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter((u) => u.length > 0 && !cancelledInvoiceUuids.has(u));
      if (targetUuids.length === 0)
        continue;
      const docCur = (doc.moneda || "MXN").toUpperCase();
      const docRate = resolveCurrencyRate(doc);
      const totalPaidMxnCents = toCents(doc.total * docRate);
      const shareCents = Math.floor(totalPaidMxnCents / targetUuids.length);
      let remCents = totalPaidMxnCents - shareCents * targetUuids.length;
      for (const targetUuid of targetUuids) {
        const paidMxnCents = shareCents + (remCents > 0 ? 1 : 0);
        if (remCents > 0)
          remCents -= 1;
        const targetDoc = ppdByUuid.get(targetUuid);
        appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + paidMxnCents);
        const invCur = (targetDoc?.moneda || "MXN").toUpperCase();
        const paidOrig = invCur !== "MXN" ? docCur === invCur ? fromCents(Math.round(paidMxnCents / docRate)) : fromCents(Math.round(paidMxnCents / (targetDoc ? resolveCurrencyRate(targetDoc) : 1))) : undefined;
        pushParcialidad(targetUuid, {
          paymentUuid: doc.uuid,
          fechaPago,
          numParcialidad: 1,
          impPagadoMxn: fromCents(paidMxnCents),
          impPagadoOrig: paidOrig,
          paymentTc: docRate,
          paymentCurrency: docCur
        });
      }
    }
  }
  const notes = companyCfdis.filter((doc) => doc.tipoComprobante === "E").map((doc) => ({ doc, fechaPago: parseCalendarDate(doc.fechaPago || doc.fecha).isoDate })).sort((a, b) => a.fechaPago.localeCompare(b.fechaPago) || a.doc.uuid.localeCompare(b.doc.uuid));
  for (const { doc, fechaPago } of notes) {
    if (fechaPago > asOfDate)
      continue;
    allocateCreditNoteEntries(doc, fechaPago, ppdByUuid, appliedMxnCentsByUuid, pushParcialidad, cancelledInvoiceUuids);
  }
  return { cancelledRepTargets, ppdInvoices, parcialidadesByUuid };
}

// src/shared/engine/cxc-cxp.engine.ts
function classifyBucket(daysPast) {
  if (daysPast <= 30)
    return "0_30";
  if (daysPast <= 60)
    return "31_60";
  if (daysPast <= 90)
    return "61_90";
  return "90_PLUS";
}
function emptyBuckets() {
  return { "0_30": 0, "31_60": 0, "61_90": 0, "90_PLUS": 0 };
}
function computeCxcCxpAging(params) {
  const { companyId, cfdis, asOfIso = getTodayLocalIso() } = params;
  const asOfDate = parseCalendarDate(asOfIso).isoDate;
  const { cancelledRepTargets, ppdInvoices, parcialidadesByUuid } = indexPortfolioApplications(companyId, cfdis, asOfDate);
  const cxcBucketsCents = emptyBuckets();
  const cxpBucketsCents = emptyBuckets();
  const cxcItems = [];
  const cxpItems = [];
  let totalOverAppliedCreditCents = 0;
  for (const inv of ppdInvoices) {
    const uuidUpper = (inv.uuid || "").trim().toUpperCase();
    const invCurrency = (inv.moneda || "MXN").toUpperCase();
    const tc = resolveCurrencyRate(inv);
    const totalOriginalCents = toCents(inv.total * tc);
    const entries = [...parcialidadesByUuid.get(uuidUpper) ?? []].sort((a, b) => {
      const dateCmp = a.fechaPago.localeCompare(b.fechaPago);
      return dateCmp !== 0 ? dateCmp : a.numParcialidad - b.numParcialidad;
    });
    const totalPagadoCents = sumCents(entries.map((e) => e.impPagadoMxn));
    let saldoInsolutoCents;
    let fxDiffCents = 0;
    let fxRealizedCents = 0;
    let fxUnrealizedCents = 0;
    let remainingOrigCents;
    let overAppliedCreditCents = 0;
    const hasCreditNote = entries.some((e) => e.isCreditNote);
    if (invCurrency !== "MXN") {
      const invOrigCents = toCents(inv.total);
      const paidOrigCents = sumCents(entries.map((e) => e.impPagadoOrig ?? 0));
      let remOrig = Math.max(0, invOrigCents - paidOrigCents);
      let minInsolutoOrigCents;
      const hasCancelledRep = cancelledRepTargets.has(uuidUpper);
      let latestPaymentTc = 0;
      for (const e of entries) {
        if (e.paymentCurrency === invCurrency && e.paymentTc && e.paymentTc > 0) {
          latestPaymentTc = e.paymentTc;
        }
        if (!hasCancelledRep && e.drCurrency === invCurrency && e.impSaldoInsolutoDr !== undefined && (e.impSaldoInsolutoDr > 0 || e.drIsValidZero)) {
          const insCents = Math.max(0, toCents(e.impSaldoInsolutoDr));
          minInsolutoOrigCents = minInsolutoOrigCents === undefined ? insCents : Math.min(minInsolutoOrigCents, insCents);
        }
      }
      if (minInsolutoOrigCents !== undefined) {
        remOrig = Math.min(remOrig, minInsolutoOrigCents);
      }
      remainingOrigCents = remOrig;
      const effectiveRate = latestPaymentTc > 0 ? latestPaymentTc : tc;
      saldoInsolutoCents = remOrig <= 0 ? 0 : Math.round(remOrig * effectiveRate);
      if (hasCreditNote) {
        if (paidOrigCents > invOrigCents + 1)
          overAppliedCreditCents = Math.round((paidOrigCents - invOrigCents) * effectiveRate);
        else if (paidOrigCents === 0 && totalPagadoCents > totalOriginalCents + 1)
          overAppliedCreditCents = totalPagadoCents - totalOriginalCents;
      }
      const settledOrigCents = Math.max(0, invOrigCents - remOrig);
      fxRealizedCents = totalPagadoCents - Math.round(settledOrigCents * tc);
      fxUnrealizedCents = saldoInsolutoCents - Math.round(remOrig * tc);
      fxDiffCents = totalPagadoCents + saldoInsolutoCents - totalOriginalCents;
    } else {
      saldoInsolutoCents = Math.max(0, totalOriginalCents - totalPagadoCents);
      if (hasCreditNote && totalPagadoCents > totalOriginalCents + 1) {
        overAppliedCreditCents = totalPagadoCents - totalOriginalCents;
      }
    }
    if (saldoInsolutoCents <= 1 && overAppliedCreditCents <= 1)
      continue;
    if (overAppliedCreditCents > 1)
      totalOverAppliedCreditCents += overAppliedCreditCents;
    const invDate = parseCalendarDate(inv.fecha).isoDate;
    const daysPast = diffCalendarDays(invDate, asOfDate);
    const bucket = classifyBucket(daysPast);
    const serieFolio = inv.serie && inv.folio ? `${inv.serie}-${inv.folio}` : inv.folio || inv.serie || inv.uuid.slice(0, 8);
    const row = {
      cfdiId: inv.id,
      uuid: inv.uuid,
      direction: inv.direction,
      rfc: inv.direction === "EMITIDO" ? inv.receptorRfc : inv.emisorRfc,
      nombre: inv.direction === "EMITIDO" ? inv.receptorNombre : inv.emisorNombre,
      serieFolio,
      fecha: invDate,
      moneda: invCurrency,
      tipoCambio: tc,
      totalOriginalMxn: fromCents(totalOriginalCents),
      totalPagadoMxn: fromCents(totalPagadoCents),
      saldoInsolutoMxn: fromCents(saldoInsolutoCents),
      daysPast,
      bucket,
      parcialidades: entries.map(({ paymentUuid, fechaPago, numParcialidad, impPagadoMxn }) => ({
        paymentUuid,
        fechaPago,
        numParcialidad,
        impPagadoMxn
      })),
      ...overAppliedCreditCents > 1 ? { overAppliedCreditMxn: fromCents(overAppliedCreditCents) } : {},
      ...invCurrency !== "MXN" ? {
        diferenciaCambiariaMxn: fromCents(fxDiffCents),
        diferenciaCambiariaRealizadaMxn: fromCents(fxRealizedCents),
        diferenciaCambiariaNoRealizadaMxn: fromCents(fxUnrealizedCents),
        saldoOriginalRestante: fromCents(remainingOrigCents ?? 0)
      } : {}
    };
    if (inv.direction === "EMITIDO") {
      cxcItems.push(row);
      cxcBucketsCents[bucket] += saldoInsolutoCents;
    } else {
      cxpItems.push(row);
      cxpBucketsCents[bucket] += saldoInsolutoCents;
    }
  }
  cxcItems.sort((a, b) => b.daysPast - a.daysPast);
  cxpItems.sort((a, b) => b.daysPast - a.daysPast);
  const toBucketsMxn = (b) => ({
    "0_30": fromCents(b["0_30"]),
    "31_60": fromCents(b["31_60"]),
    "61_90": fromCents(b["61_90"]),
    "90_PLUS": fromCents(b["90_PLUS"])
  });
  return {
    companyId,
    asOfDate,
    cxcTotal: fromCents(sumCents(cxcItems.map((i) => i.saldoInsolutoMxn))),
    cxpTotal: fromCents(sumCents(cxpItems.map((i) => i.saldoInsolutoMxn))),
    cxcBuckets: toBucketsMxn(cxcBucketsCents),
    cxpBuckets: toBucketsMxn(cxpBucketsCents),
    cxcItems,
    cxpItems,
    ...totalOverAppliedCreditCents > 1 ? { overAppliedCreditMxn: fromCents(totalOverAppliedCreditCents) } : {}
  };
}
export {
  computeCxcCxpAging,
  computeFinancialStatementsData,
  normalizePostCloseP13Accounts
};
