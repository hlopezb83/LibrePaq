export interface AdminSatRequestSummary {
  id: string;
  companyId: string;
  companyName: string;
  companyRfc: string;
  tipoSolicitud: string;
  estadoSolicitud: string;
  codigoEstadoSat: string;
  mensajeSat: string;
  cfdisDescargados: number;
  createdAt: string;
}

export interface AdminFielExpirySummary {
  companyId: string;
  companyName: string;
  companyRfc: string;
  rfcTitular: string;
  numeroSerie: string;
  validTo: string;
  daysRemaining: number;
}

export interface AdminSatHealthResponse {
  totalRequests7d: number;
  completedRequests7d: number;
  pendingRequests7d: number;
  failedRequests7d: number;
  errorCodeBreakdown: Array<{ code: string; count: number }>;
  recentRequests: AdminSatRequestSummary[];
  expiringFiels: AdminFielExpirySummary[];
  checkedAtIso: string;
}
