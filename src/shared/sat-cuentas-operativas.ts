export const cuentasOperativas = {
  BANCO_PRINCIPAL: {
    code: '102-01-001',
    aliases: ['102-01-002'],
    satGroupCode: '102.01',
    fallbackType: 'ACTIVO' as const
  },
  BANCO_SECUNDARIO: {
    code: '102-01-002',
    aliases: ['102-01-001'],
    satGroupCode: '102.01',
    fallbackType: 'ACTIVO' as const
  },
  CLIENTES_NACIONALES: {
    code: '105-01-099',
    aliases: ['105-01-001', '105-01-002'],
    satGroupCode: '105.01',
    fallbackType: 'ACTIVO' as const
  },
  ISR_ACREDITABLE_RETENIDO: {
    code: '113-02-001',
    aliases: [],
    satGroupCode: '113.02',
    fallbackType: 'ACTIVO' as const
  },
  ISR_RETENIDO_PENDIENTE_COBRO: { code: '113-02-003', aliases: ['113-02-001'], satGroupCode: '113.02', fallbackType: 'ACTIVO' as const, noGenericAssetFallback: true as const },
  SUBSIDIO_EMPLEO_POR_APLICAR: {
    code: '110-01-001',
    aliases: ['113-02-001'],
    satGroupCode: '110.01',
    fallbackType: 'ACTIVO' as const,
    noGenericAssetFallback: true as const
  },
  IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES: {
    code: '113-03-001',
    aliases: ['113-02-001'],
    satGroupCode: '113.03',
    fallbackType: 'ACTIVO' as const,
    noGenericAssetFallback: true as const
  },
  IVA_ACREDITABLE_PAGADO: {
    code: '118-01-001',
    aliases: [],
    satGroupCode: '118.01',
    fallbackType: 'ACTIVO' as const
  },
  IVA_PENDIENTE_PAGO: {
    code: '119-01-001',
    aliases: [],
    satGroupCode: '119.01',
    fallbackType: 'ACTIVO' as const
  },
  IVA_RETENIDO_PENDIENTE_ENTERO: { code: '119-01-002', aliases: ['119-01-001'], satGroupCode: '119.01', fallbackType: 'ACTIVO' as const },
  PROVEEDORES_NACIONALES: {
    code: '201-01-099',
    aliases: ['201-01-001', '201-01-002'],
    satGroupCode: '201.01',
    fallbackType: 'PASIVO' as const
  },
  SUELDOS_POR_PAGAR: {
    code: '210-01-001',
    aliases: ['216-01-001', '201-01-099', '201-01-001'],
    satGroupCode: '210.01',
    fallbackType: 'PASIVO' as const
  },
  IVA_TRASLADADO_COBRADO: {
    code: '208-01-001',
    aliases: [],
    satGroupCode: '208.01',
    fallbackType: 'PASIVO' as const
  },
  IVA_TRASLADADO_NO_COBRADO: {
    code: '209-01-001',
    aliases: [],
    satGroupCode: '209.01',
    fallbackType: 'PASIVO' as const
  },
  IEPS_TRASLADADO_COBRADO: {
    code: '208-02-001',
    aliases: ['208-01-001'],
    satGroupCode: '208.02',
    fallbackType: 'PASIVO' as const
  },
  IEPS_TRASLADADO_NO_COBRADO: {
    code: '209-02-001',
    aliases: ['209-01-001'],
    satGroupCode: '209.02',
    fallbackType: 'PASIVO' as const
  },
  IEPS_ACREDITABLE_PAGADO: {
    code: '118-03-001',
    aliases: ['118-01-001'],
    satGroupCode: '118.03',
    fallbackType: 'ACTIVO' as const
  },
  IEPS_PENDIENTE_PAGO: {
    code: '119-03-001',
    aliases: ['119-01-001'],
    satGroupCode: '119.03',
    fallbackType: 'ACTIVO' as const
  },
  ISR_RETENIDO_POR_PAGAR: {
    code: '216-01-001',
    aliases: [],
    satGroupCode: '216.01',
    fallbackType: 'PASIVO' as const
  },
  ISR_RETENIDO_SALARIOS: {
    code: '216-01-001',
    aliases: [],
    satGroupCode: '216.01',
    fallbackType: 'PASIVO' as const
  },
  ISR_RETENIDO_ASIMILADOS: {
    code: '216-01-006',
    aliases: [],
    satGroupCode: '216.02',
    fallbackType: 'PASIVO' as const
  },
  ISR_RETENIDO_HONORARIOS: {
    code: '216-01-004',
    aliases: [],
    satGroupCode: '216.04',
    fallbackType: 'PASIVO' as const
  },
  IVA_RETENIDO_POR_PAGAR: {
    code: '216-01-002',
    aliases: [],
    satGroupCode: '216.10',
    fallbackType: 'PASIVO' as const
  },
} as const;
