// Extensión opcional del contrato v1. Sólo se entrega tras confirmar la versión del receptor.
export interface DocumentFields {
  costCoverage?: Array<{
    source: string;
    currency: "MXN" | "USD" | "EUR";
    original: number | null;
    covered: number | null;
    remaining: number | null;
    review: boolean;
  }>;
}
