export type SatAutoSyncFrequency = 'WEEKLY' | 'BIWEEKLY' | 'DAILY';

export interface FielCredentialStatus {
  companyId: string;
  hasCredentials: boolean;
  hasPrivateKey?: boolean;
  rfcTitular: string | null;
  nombreTitular: string | null;
  numeroSerieCertificado: string | null;
  validFrom: string | null;
  validTo: string | null;
  isExpired: boolean;
  sha1Fingerprint: string | null;
  certificateBase64: string | null;
  updatedAt: string | null;
  autoSyncEnabled?: boolean;
  autoSyncFrequency?: SatAutoSyncFrequency;
  lastAutoSyncEndDate?: string | null;
  lastAutoSyncAt?: string | null;
  nextAutoSyncAt?: string | null;
  autoSyncConsecutiveErrors?: number;
  autoSyncPausedReason?: string | null;
}

export interface SatDownloadRequestRecord {
  id: string;
  companyId: string;
  idSolicitudSat: string;
  tipoSolicitud: 'EMITIDOS' | 'RECIBIDOS';
  fechaInicial: string;
  fechaFinal: string;
  estadoSolicitud: 'ACEPTADA' | 'EN_PROCESO' | 'TERMINADA' | 'PARCIAL' | 'ERROR_LIMITE' | 'ERROR';
  codigoEstadoSat: string;
  mensajeSat: string;
  idPaqueteSat: string | null;
  cfdisDescargados: number;
  modoEjecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  soapRequestXml: string;
  soapResponseXml: string;
  createdAt: string;
}

export type VerifyPendingSatResult = {
  ok: boolean;
  updatedCount: number;
  downloadedCount: number;
  rejectedCount?: number;
  partialCount?: number;
  pendingCount?: number;
  message: string;
  details?: string;
};
