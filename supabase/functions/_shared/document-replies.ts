import { jsonHeaders, jsonResponse } from './edge-cors.ts';
import type { EdgeTelemetry } from './edge-telemetry.ts';

const STATUS = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  INVALID_INPUT: 400,
  FILE_TOO_LARGE: 413,
  INVALID_DOCUMENT: 422,
  NOT_A_CSF: 422,
  AI_UNAVAILABLE: 503,
  AI_NOT_CONFIGURED: 500
};

type Failure = keyof typeof STATUS;

export function documentReplies(req: Request, telemetry: EdgeTelemetry, label: string) {
  const headers = jsonHeaders(req);

  function fail(code: Failure, error?: string) {
    const status = STATUS[code];
    telemetry.logComplete(status, { code });
    return jsonResponse({ ok: false, code, ...(error ? { error } : {}) }, status, headers);
  }

  async function complete(result: { ok: true } | { ok: false; code: Failure }) {
    if (result.ok) {
      telemetry.logComplete(200);
      return jsonResponse(result, 200, headers);
    }
    const { code } = result;
    if (code === 'AI_UNAVAILABLE' || code === 'AI_NOT_CONFIGURED') {
      await telemetry.captureException(new Error(`${label} extraction failed: ${code}`), { status: STATUS[code], code });
    }
    return fail(code);
  }

  return { headers, fail, complete };
}
