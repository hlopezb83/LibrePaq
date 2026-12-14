import type { ShortcutItem } from './shortcutDatabase';

export const atajosContabilidad: ShortcutItem[] = [
  // 3. Pólizas Contables
  {
    id: 'p-search',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['/'],
    action: 'Buscar Pólizas por Concepto, Cuenta o UUID',
    description: 'Enfoca al instante el buscador de pólizas del periodo (también con Alt+F).',
    scope: 'Pólizas Contables',
    targetRoute: '/polizas'
  },
  {
    id: 'p-new',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['Alt', 'N'],
    action: 'Capturar Nueva Póliza Contable',
    description: 'Abre el modal de captura de pólizas con asignación automática de folio por tipo.',
    scope: 'Pólizas Contables',
    targetRoute: '/polizas'
  },
  {
    id: 'p-insert-row',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['Insert'],
    action: 'Nueva Póliza / Agregar Renglón',
    description: 'En el listado abre nueva póliza; dentro del editor añade un nuevo renglón de partida.',
    scope: 'Pólizas Contables',
    targetRoute: '/polizas'
  },
  {
    id: 'p-save',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['Ctrl', 'Enter'],
    action: 'Guardar Póliza Cuadrada',
    description: 'Verifica la partida doble y guarda la póliza actualizando saldos en tiempo real.',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },
  {
    id: 'p-calc-iva',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['F4'],
    action: 'Calcular y Desglosar IVA 16%',
    description: 'Calcula automáticamente el 16% de IVA sobre el importe base del renglón en foco.',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },
  {
    id: 'p-duplicate',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['Ctrl', 'D'],
    action: 'Duplicar Póliza Contable',
    description: 'Clona los movimientos de una póliza recurrente asignándole un nuevo folio consecutivo.',
    scope: 'Pólizas Contables',
    targetRoute: '/polizas'
  },
  {
    id: 'p-autobalance',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['='],
    action: 'Auto-cuadrar Partida Doble',
    description: 'Aplica el monto exacto de la diferencia en el Debe o Haber del renglón actual (también con Espacio).',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },
  {
    id: 'p-copy-above',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['"'],
    action: 'Copiar Campo del Renglón Superior',
    description: 'Duplica el concepto o referencia de la partida previa (también con la tecla F3).',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },
  {
    id: 'p-advance',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['Tab'],
    action: 'Avanzar al Siguiente Campo',
    description: 'Flujo ergonómico sin ratón: Cuenta → Referencia → Concepto → Cargo / Abono.',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },
  {
    id: 'p-sat-catalog-f2',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['F2'],
    action: 'Búsqueda Rápida en Catálogo de Cuentas',
    description: 'Abre el selector de cuentas en tiempo real filtrando por código, nombre o código agrupador SAT.',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },
  {
    id: 'p-asientos-tipo',
    category: 'polizas',
    categoryLabel: 'Pólizas Contables',
    keys: ['Alt', '1..3'],
    action: 'Plantillas de Asiento Tipo Preconfigurados',
    description: 'Aplica en 1 tecla: Alt+1 Gasto 16% (Egreso), Alt+2 Venta PPD 16% (Diario), Alt+3 Pago de Impuestos (Egreso).',
    scope: 'Editor de Póliza',
    targetRoute: '/polizas'
  },

  // 4. CFDI y Bóveda Digital (ADD)
  {
    id: 'f-view-pdf',
    category: 'cfdi',
    categoryLabel: 'CFDI y Bóveda (ADD)',
    keys: ['Espacio'],
    action: 'Ver Factura PDF / Representación Gráfica',
    description: 'Abre la vista previa oficial del comprobante CFDI 4.0 con QR y desglose de impuestos.',
    scope: 'Bóveda Digital (ADD)',
    targetRoute: '/add'
  },
  {
    id: 'f-view-enter',
    category: 'cfdi',
    categoryLabel: 'CFDI y Bóveda (ADD)',
    keys: ['Enter'],
    action: 'Abrir Vista Previa / Detalle',
    description: 'Inspecciona los conceptos, sellos digitales y complementos del comprobante.',
    scope: 'Bóveda Digital (ADD)',
    targetRoute: '/add'
  },
  {
    id: 'f-download-xml',
    category: 'cfdi',
    categoryLabel: 'CFDI y Bóveda (ADD)',
    keys: ['D'],
    action: 'Descargar Archivo XML Certificado',
    description: 'Descarga al equipo local el archivo XML original sellado por el SAT.',
    scope: 'Bóveda Digital (ADD)',
    targetRoute: '/add'
  },
  {
    id: 'f-upload-xml',
    category: 'cfdi',
    categoryLabel: 'CFDI y Bóveda (ADD)',
    keys: ['U'],
    action: 'Cargar Archivos XML al ADD',
    description: 'Abre el explorador de archivos para importar facturas de ingresos, gastos o nóminas.',
    scope: 'Bóveda Digital (ADD)',
    targetRoute: '/add'
  },
  {
    id: 'f-autopoliza',
    category: 'cfdi',
    categoryLabel: 'CFDI y Bóveda (ADD)',
    keys: ['C'],
    action: 'Contabilizar CFDI Automáticamente',
    description: 'Convierte el comprobante XML en póliza cuadrada de ingresos, egresos o diario en 1 clic.',
    scope: 'Bóveda Digital (ADD)',
    targetRoute: '/add'
  }
];
