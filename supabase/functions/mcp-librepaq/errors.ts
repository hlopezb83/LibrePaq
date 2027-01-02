export function safeError(code?: string, pagedBankReading = false, investigation = false) {
  if (investigation) {
    if (code === "MCP_NARROW") {
      return "La fuente supera el límite de lectura. Acota los periodos o las reglas y revisa la cobertura de cada consulta.";
    }
    if (code === "MCP_ACCOUNT") {
      return "Identifica la cuenta en la balanza del libro y ejercicio seleccionados.";
    }
    if (code === "MCP_EVIDENCE") {
      return "Falta una referencia contable consistente. Comprueba el libro, sus partidas y los documentos de soporte.";
    }
    if (code === "MCP_INPUT") {
      return "Revisa el libro, el intervalo contable, la versión y los filtros de la consulta.";
    }
  }
  switch (code) {
    case "LC_DOSSIER_AMBIGUOUS":
      return "Hay más de un expediente con ese folio. Consulta por UUID del embarque.";
    case "LC_DOSSIER_INPUT":
      return "Usa el folio o el UUID exacto del embarque.";
    case "MCP_REVIEW":
      return "Hay antecedentes o una solicitud pendiente. Revisa el registro en LibrePaq antes de preparar otra propuesta.";
    case "MCP_CUT":
      return "El corte cambió. Descarta las páginas anteriores y repite la consulta sin cursor ni dataVersion.";
    case "MCP_CURSOR":
      return "El cursor no corresponde a esta consulta. Conserva los filtros y la misma sesión o vuelve a la primera página.";
    case "MCP_NARROW":
      return "El expediente es demasiado amplio. Consulta por UUID o por póliza.";
    case "MCP_PERIOD":
      return "El periodo está cerrado.";
    case "MCP_LINE":
      return "La partida bancaria cambió o ya está conciliada.";
    case "MCP_CURRENCY":
      return "La moneda de la partida contable es incompatible con la del estado bancario. Revisa la cuenta de origen.";
    case "MCP_ACCOUNT":
      return "Comprueba la cuenta bancaria y el código de la contracuenta.";
    case "MCP_EVIDENCE":
      return "Comprueba el estado verificado y el PDF en LibrePaq.";
    case "MCP_VERSION":
      return pagedBankReading
        ? "La página quedó obsoleta. Vuelve a consultar la cobertura bancaria para identificar la versión vigente. Solicita la primera página de esa versión sin cursor."
        : "La versión cambió o venció. Actualiza el estado o recupera la solicitud original.";
    case "MCP_LIMIT":
      return "Alcanzaste el límite de solicitudes pendientes. Revisa las existentes.";
    default:
      return "No se completó la solicitud. Verifica el acceso y los datos en LibrePaq.";
  }
}

export function failure(code: unknown) {
  const known = [
    "MCP_INPUT",
    "LC_DOSSIER_INPUT",
    "LC_DOSSIER_AMBIGUOUS",
    "MCP_CUT",
    "MCP_CURSOR",
    "MCP_PERIOD",
    "MCP_LINE",
    "MCP_CURRENCY",
    "MCP_ACCOUNT",
    "MCP_EVIDENCE",
    "MCP_VERSION",
    "MCP_LIMIT",
    "MCP_ACCESS",
    "MCP_OAUTH_ACCESS",
    "MCP_NARROW",
    "MCP_REVIEW",
  ];
  const error = typeof code === "string" && known.includes(code) ? code : "MCP_ERROR";
  return {
    error,
    retryable: error === "MCP_LIMIT",
    nextAction: error === "MCP_VERSION" || error === "MCP_CUT" || error === "MCP_CURSOR"
      ? "refresh"
      : error === "MCP_LIMIT"
      ? "wait"
      : error === "MCP_NARROW"
      ? "narrow"
      : "review_in_erp",
  };
}
