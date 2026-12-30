export const ruleVersion = "1.0";
export const rules = {
  H01: [
    "Contabilidad",
    "Posible efecto duplicado",
    "Cotejar servicios, referencias y retiros.",
    "Identificar un segundo servicio o documentar la corrección revisada.",
  ],
  H02: [
    "Compras",
    "Soporte pendiente",
    "Solicitar el comprobante o la evidencia alternativa.",
    "Vincular el soporte verificado al gasto.",
  ],
  H03: [
    "Fiscal",
    "Cancelación con efecto",
    "Verificar la sustitución y el asiento inverso.",
    "Acreditar el tratamiento contable de la cancelación.",
  ],
  H04: [
    "Cobranza",
    "Posible doble aplicación de REP",
    "Revisar la cadena de sustitución y el cobro.",
    "Confirmar una sola aplicación vigente por parcialidad.",
  ],
  H05: [
    "Tesorería",
    "Cobertura bancaria incompleta",
    "Solicitar el estado vigente y sus días faltantes.",
    "Verificar todos los días, incluso sin actividad.",
  ],
  H06: [
    "Tesorería",
    "Aplicaciones bancarias",
    "Cotejar línea, aplicaciones, reservas y tránsito.",
    "Justificar el remanente o acreditar la aplicación exacta.",
  ],
  H07: [
    "Tesorería y fiscal",
    "Paridad de pago",
    "Verificar moneda, fecha y nodo de pago en el comprobante.",
    "Acreditar una tasa para la misma operación y moneda.",
  ],
  H08: [
    "Contabilidad",
    "Saldo temporal",
    "Identificar el destino de cada partida pendiente.",
    "Justificar las partidas y comprobar el saldo posterior.",
  ],
  H09: [
    "Integración",
    "Recepción pendiente de revisión",
    "Cruzar el evento y su versión con lc_estado_envios.",
    "Confirmar el último acuse y el asiento asociado.",
  ],
  H10: [
    "Contabilidad",
    "Diferencia de corte",
    "Abrir el desglose del rubro en ambos sistemas.",
    "Cotejar cortes vigentes con la misma cobertura.",
  ],
  H11: [
    "Cobranza o pagos",
    "Diferencia de cartera",
    "Revisar parcialidades, notas y partidas por UUID.",
    "Conciliar saldo documental y auxiliar al mismo día.",
  ],
  H12: [
    "Fiscal",
    "Diferencia documental fiscal",
    "Cotejar libros, cálculo, declaración, acuse y pago.",
    "Acreditar cada etapa por obligación y periodo.",
  ],
} as const;

export type Rule = keyof typeof rules;
