const reviewMessages: Record<string, string> = {
  LC_COST_COVERAGE: 'Coteja el costo en LibreCarga. Revisa la reducción o reversión de la provisión anterior antes de aprobar.',
  LC_PERIOD_LOCKED: 'El periodo está cerrado o se está actualizando. Verifica el cierre antes de volver a calcular.',
  LC_ACCRUAL_SUPPORT: 'Expediente, soporte o saldo incompleto. Verifica el devengo y reenvíalo desde LibreCarga.',
  LC_ACCRUAL_ACCOUNT: 'Revisa la cuenta de provisión, la contrapartida y el segmento del expediente.',
  LC_ACCRUAL_STALE: 'El devengo cambió o ya se revirtió. Actualiza la bandeja antes de continuar.',
  LC_COMMISSION_AMOUNT: 'La comisión debe ser positiva y coincidir con el importe devengado.',
  LC_COMMISSION_SOURCE: 'Coteja los devengos de la liquidación, el beneficiario y los importes pendientes.',
  LC_COMMISSION_SETTLED: 'Revierte primero la liquidación antes de modificar la comisión devengada.',
  LC_RECLASS_STALE: 'Cambió una regla de clasificación. Vuelve a calcular la propuesta antes de aprobar.',
  LC_RECLASS_RULE: 'Revisa la versión, las condiciones y la vigencia de la regla de clasificación.',
  LC_RECLASS_TARGET: 'La cuenta de la regla debe ser de costos o gastos, afectable y en pesos.',
  LC_SETTLEMENT_MISMATCH: 'El importe, el sentido bancario o la aplicación no coinciden con el movimiento. Vuelve a calcular la propuesta.',
  LC_BANK_SHARED: 'Separa las cuentas bancarias que usan el mismo auxiliar.',
  LC_BANK_ACCOUNT: 'Cada cuenta bancaria y caja requiere su propio auxiliar afectable en la empresa.',
  LC_BANK_FISCAL: 'El complemento de pago o la aplicación del anticipo debe conservar los saldos bancarios.',
  LC_DEBT_BALANCE: 'El pago se repite o supera el saldo de la factura. Coteja las aplicaciones registradas.',
  LC_TRANSFER_MISMATCH: 'El traspaso no coincide con los auxiliares, los importes o la moneda del movimiento.',
  LC_VERIFY_OPENING: 'Verifica el saldo faltante y el auxiliar al inicio de la integración antes de registrar la apertura.',
  LC_VERIFY_BANK: 'Coteja la apertura con el auxiliar del banco y el saldo previo en ambas monedas.',
  LC_BANK_CURRENCY: 'Verifica la moneda del auxiliar bancario y el tipo de cambio. En USD y EUR debe ser mayor que 1.',
  LC_BANK_NOMINAL: 'Verifica el saldo nominal y la paridad del banco antes de abrir la cuenta.',
  LC_ADVANCE_PENDING: 'Aprueba primero el anticipo o su apertura y coteja el proveedor y la moneda.',
  LC_ADVANCE_BALANCE: 'El saldo del anticipo ya no cubre este movimiento.',
  LC_ADVANCE_USED: 'Revierte las aplicaciones o devoluciones antes de modificar el anticipo.',
  LC_DOCUMENT_ACCOUNT: 'Revisa el auxiliar de la factura original y vuelve a calcular el movimiento.',
  LC_OPENING_CHANGED: 'Cambió el saldo o la cuenta. Rechaza la propuesta y reprocesa la apertura en LibreCarga para cotejarla otra vez.',
  LC_JOURNAL_OUTDATED: 'La póliza ya no está vigente. Actualiza la bandeja y revisa el historial del movimiento.',
  LC_COMMISSION_STILL_APPLIED: 'Antes de retirar el cargo, corrige la liquidación vinculada y aprueba su ajuste.',
  LC_SUPPLIER_ACCOUNT_CHANGED: 'La aplicación debe usar el auxiliar acreditado en la compra. Revisa la equivalencia del proveedor.',
  LC_DATE_MISMATCH: 'Revisa la fecha del documento, pago o reclasificación antes de contabilizar.',
  LC_REVERSAL_DATE_MISSING: 'Reprocesa el movimiento en LibreCarga para recuperar la fecha efectiva de baja.',
  LC_REVERSAL_DATE: 'Verifica las fechas del evento, la póliza original y la baja antes de revertir.',
  LC_REP_BATCH: 'Sincroniza el lote completo y verifica las fechas, facturas e importes del REP.',
  LC_REP_DUPLICATE: 'Otro REP vigente acredita la misma factura y parcialidad. Coteja ambos en la bóveda antes de aprobar.',
  LC_REP_UNVERIFIED: 'No se pudo comprobar la parcialidad del REP. Revisa las facturas relacionadas en la bóveda.',
  LC_REP_POSTED: 'El REP o uno de los pagos ya está vinculado. Actualiza la bandeja.',
  LC_ADJUSTMENT_SUPPORT: 'Verifica el cierre sin pago y la evidencia de autorización en LibreCarga.',
  LC_ADJUSTMENT_ACCOUNTS: 'Revisa la contrapartida del ajuste. El cierre sin pago no debe mover efectivo.',
  LC_COMMISSION_BANK_PENDING:
    'Aprueba primero el cargo bancario del estado de cuenta por la misma referencia, banco, fecha e importe.',
  LC_COMMISSION_BANK_USED:
    'El cargo ya está aplicado a otra liquidación. Revisa la referencia en LibreCarga.',
};
const foreignMessages: Record<string, string> = {
  LC_FOREIGN_IDENTITY: 'Coteja el folio, la identificación fiscal, el país y el auxiliar del proveedor extranjero.',
  LC_FOREIGN_DUPLICATE:
    'El PDF o el folio de este proveedor ya consta en la Bóveda. Compara moneda, fecha e importe antes de continuar.',
  LC_ALREADY_POSTED:
    'El folio, país y registro fiscal del proveedor ya tienen una póliza vigente para esta clase de documento.',
  LC_FOREIGN_SUPPLIER:
    'El proveedor seleccionado o su identidad fiscal cambió. Vuelve a elegirlo y coteja el folio.',
  LC_PDF_REQUIRED: 'Falta el PDF original acreditado. Revisa el respaldo en LibreCarga antes de aprobar.',
  LC_TOTAL_MISMATCH: 'El total de la póliza difiere del importe documentado en LibreCarga.',
};

export function reviewError(message: string, foreign: boolean): string {
  return reviewMessages[message] ?? (foreign ? foreignMessages[message] : undefined) ?? message;
}
