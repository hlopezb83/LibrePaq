

export async function extractSoapEdgeErrorMessage(edgeError: unknown): Promise<string> {
  let errorMsg = edgeError instanceof Error ? edgeError.message : String(edgeError || 'Error de comunicación');
  try {
    const ctx = (edgeError as { context?: Response })?.context;
    if (ctx && typeof ctx.json === 'function') {
      const ctxJson = (await ctx.json()) as { error?: unknown; message?: unknown } | null;
      const realMsg = ctxJson?.error ?? ctxJson?.message;
      if (realMsg) errorMsg = String(realMsg);
    }
  } catch {
    // ignore non-JSON context
  }
  return errorMsg;
}
