import { atajosContabilidad } from './atajosContabilidad';

export interface ShortcutItem {
  id: string;
  category: 'global' | 'cuentas' | 'polizas' | 'cfdi';
  categoryLabel: string;
  keys: string[];
  action: string;
  description: string;
  scope: string;
  targetRoute?: string;
}

export const SHORTCUT_DATABASE: ShortcutItem[] = [
  // 1. Globales
  {
    id: 'g-cmd',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Ctrl', 'K'],
    action: 'Paleta de Comandos y Buscador Universal',
    description: 'Abre el buscador universal para saltar a cuentas, pólizas, empresas o acciones rápidas.',
    scope: 'Toda la aplicación'
  },
  {
    id: 'g-empresa',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Ctrl', 'E'],
    action: 'Cambio Rápido de Empresa (Multi-RFC)',
    description: 'Abre el conmutador seguro para alternar de entidad fiscal con confirmación obligatoria.',
    scope: 'Toda la aplicación'
  },
  {
    id: 'g-shortcuts',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['F1'],
    action: 'Centro de Atajos de Teclado',
    description: 'Despliega esta guía interactiva con todos los atajos de teclado contables.',
    scope: 'Toda la aplicación'
  },
  {
    id: 'g-shortcuts-alt',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['?'],
    action: 'Centro de Atajos de Teclado (Alternativo)',
    description: 'Invocable pulsando el signo de interrogación cuando no estés editando un campo de texto.',
    scope: 'Toda la aplicación'
  },
  {
    id: 'g-sidebar',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Ctrl', 'B'],
    action: 'Colapsar / Expandir Menú Lateral',
    description: 'Alterna entre el menú lateral compacto para maximizar el área de trabajo contable.',
    scope: 'Toda la aplicación'
  },
  {
    id: 'g-nav-modules',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Alt', '1..8'],
    action: 'Navegación Rápida a Módulos',
    description:
      'Alt+1 Tablero, Alt+2 ADD, Alt+3 Pólizas, Alt+4 Cuentas, Alt+5 Bancos, Alt+6 Reportes, Alt+7 Ajustes, Alt+8 Monitor Despacho.',
    scope: 'Navegación Contable'
  },
  {
    id: 'g-prev-period',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Alt', '['],
    action: 'Periodo Contable Anterior',
    description: 'Retrocede un mes contable (también con Alt+RePág cuando no estás editando un campo).',
    scope: 'Periodo SAT'
  },
  {
    id: 'g-next-period',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Alt', ']'],
    action: 'Periodo Contable Siguiente',
    description: 'Avanza al siguiente periodo contable hasta el Cierre Anual P13 (también con Alt+AvPág).',
    scope: 'Periodo SAT'
  },
  {
    id: 'g-toasts',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Alt', 'T'],
    action: 'Enfocar Notificaciones del Sistema',
    description: 'Mueve el foco de teclado al área de avisos y notificaciones activas.',
    scope: 'Toda la aplicación'
  },
  {
    id: 'g-esc',
    category: 'global',
    categoryLabel: 'Globales del Sistema',
    keys: ['Esc'],
    action: 'Cerrar Diálogos y Modales',
    description: 'Cancela y cierra el modal o diálogo activo devolviendo el foco a la vista.',
    scope: 'Modales'
  },

  // 2. Catálogo de Cuentas
  {
    id: 'c-navigate',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['↑', '↓'],
    action: 'Navegar Árbol de Cuentas',
    description: 'Desplazamiento vertical entre los renglones del catálogo contable en pantalla.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },
  {
    id: 'c-edit',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['F2'],
    action: 'Editar Cuenta Seleccionada',
    description: 'Abre la edición de nombre, agrupador SAT, rubro y naturaleza de la cuenta.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },
  {
    id: 'c-edit-enter',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['Enter'],
    action: 'Abrir Detalle / Edición',
    description: 'Accede a la ficha técnica o edición de la cuenta en foco.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },
  {
    id: 'c-subaccount',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['Ctrl', 'D'],
    action: 'Crear Subcuenta Inmediata',
    description: 'Sugiere automáticamente el siguiente código consecutivo hijo respetando la jerarquía.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },
  {
    id: 'c-insert',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['Insert'],
    action: 'Alta de Cuenta / Subcuenta',
    description: 'Abre el formulario para registrar una nueva cuenta contable según el nivel actual.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },
  {
    id: 'c-expand',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['+'],
    action: 'Expandir Todo el Árbol',
    description: 'Despliega todas las ramas y subcuentas del catálogo de cuentas Anexo 24.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },
  {
    id: 'c-collapse',
    category: 'cuentas',
    categoryLabel: 'Catálogo de Cuentas',
    keys: ['-'],
    action: 'Contraer Todo el Árbol',
    description: 'Oculta las subcuentas mostrando únicamente las cuentas acumuladoras de nivel 1.',
    scope: 'Catálogo de Cuentas',
    targetRoute: '/cuentas'
  },

  ...atajosContabilidad
];
