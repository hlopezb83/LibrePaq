export type SatRequestColumns = {
  id: string;
  company_id: string;
  id_solicitud_sat: string;
  tipo_solicitud: string;
  fecha_inicial: string;
  fecha_final: string;
  estado_solicitud: string;
  codigo_estado_sat: string;
  mensaje_sat: string;
  id_paquete_sat: string | null;
  cfdis_descargados: number;
  modo_ejecucion: string;
  soap_request_xml: string;
  soap_response_xml: string;
  created_at: string;
};

// SQLite ya conoce los tipos. En nube el esquema valida los valores después de renombrar las columnas.
export function satRequestFields<T extends SatRequestColumns | Record<string, unknown>>(row: T) {
  const field = <K extends keyof SatRequestColumns>(name: K): T[K] => row[name];
  return {
    id: field('id'),
    companyId: field('company_id'),
    idSolicitudSat: field('id_solicitud_sat'),
    tipoSolicitud: field('tipo_solicitud'),
    fechaInicial: field('fecha_inicial'),
    fechaFinal: field('fecha_final'),
    estadoSolicitud: field('estado_solicitud'),
    codigoEstadoSat: field('codigo_estado_sat'),
    mensajeSat: field('mensaje_sat'),
    idPaqueteSat: field('id_paquete_sat'),
    cfdisDescargados: field('cfdis_descargados'),
    modoEjecucion: field('modo_ejecucion'),
    soapRequestXml: field('soap_request_xml'),
    soapResponseXml: field('soap_response_xml'),
    createdAt: field('created_at')
  };
}
