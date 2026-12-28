import { z } from 'zod';
import { getRequiredSupabase } from '../supabase';
export { librePaqMcpUrl } from '../supabase';

const id = z.guid();
const time = z.iso.datetime({ offset: true });
const intent = z.enum(['journal', 'link', 'review', 'rebuild', 'reclass']);
const decision = z.enum(['approve', 'reject', 'return']);
const scope = z.enum(['read', 'prepare']);
const connections = z.object({ connections: z.array(z.object({
  id, scope, name: z.string(), issuedAt: time, expiresAt: time, lastUsedAt: time.nullable(),
  revokedAt: time.nullable(), method: z.enum(['oauth', 'bearer']), replacesId: id.nullable(), pendingCount: z.number().int().nonnegative(),
})) });
const issued = z.object({ id, secret: z.string().regex(/^lp_mcp_[a-f0-9]{64}$/), expiresAt: time });
const status = z.object({
  keys: z.array(z.object({ id, issuedAt: time, expiresAt: time, scope })),
  requests: z.array(z.object({ id, expiresAt: time, intent, bankCode: z.string(), date: z.iso.date(), decision: decision.nullable() })),
});
const receipt = z.object({
  id, version: id, decision, at: time, actor: id, journal: z.string().nullable(), intent, group: id.nullish(),
});
const snapshot = z.object({
  intent: intent.exclude(['reclass']),
  reason: z.enum(['currency', 'existing']).nullable(),
  bankId: z.string(),
  bankCode: z.string(),
  last4: z.string().regex(/^\d{4}$/),
  currency: z.enum(['MXN','USD']),
  amount: z.number(),
  date: z.iso.date(),
  year: z.number(),
  month: z.number(),
  reference: z.string(),
  description: z.string(),
  receipt: z.object({ id, version: z.number(), support: z.string() }),
  page: z.number(),
  balances: z.array(z.object({
    code: z.string(), currency: z.string(), initial_balance: z.number(), net: z.number(), movements: z.number(),
  })),
  movements: z.array(z.object({ code: z.string(), name: z.string().optional(), cargo: z.number(), abono: z.number() })),
  journals: z.array(z.object({
    id: z.string(), type: z.string(), folio: z.number(), date: z.iso.date(), status: z.string(),
    debit: z.number(), credit: z.number(), rate: z.number().nullable(), reference: z.string().nullable(),
  })),
  groupLines: z.array(z.object({ lineId: z.string(), amount: z.string() })).length(2).optional(),
  documents: z.array(z.object({ uuid: z.string(), folio: z.string().nullable(), groupWith: z.array(z.string()).nullish(), paymentDateMatch: z.boolean().optional(), total: z.string().optional() })),
  proposals: z.array(z.object({ status: z.string() })),
  rebuild: z.object({
    bookId: id,
    revision: z.number().int().nonnegative(),
    preview: z.array(z.object({
      line: id,
      movement: z.string(),
      journalId: z.string(),
      date: z.iso.date(),
      nominal: z.string(),
      rate: z.string(),
      mxn: z.string(),
      bankAmount: z.string(),
      bankRemainingBefore: z.string(),
      bankRemainingAfter: z.string(),
      journalRemainingMxn: z.string(),
    })).min(1).max(40),
  }).optional(),
});
const correction = z.object({
  intent: z.literal('reclass'), journalId: z.string(), kind: z.string(), folio: z.number(), uuid: z.string(),
  year: z.number(), month: z.number(), date: z.iso.date(), total: z.string(), revision: z.string(),
  justification: z.string(), changes: z.array(z.object({
    movementId: z.string(), from: z.string(), to: z.string(), targetName: z.string(), debit: z.string(), credit: z.string(),
  })).min(1).max(20),
});
const plan = z.discriminatedUnion('intent', [snapshot, correction]);
const detail = z.object({
  id, version: id, expiresAt: time, changed: z.boolean(), snapshot: plan,
  current: plan.nullable(), receipt: receipt.nullable(), error: z.string().nullable(),
});
export type McpConnection = z.infer<typeof connections>['connections'][number];
export type McpStatus = z.infer<typeof status>;
export type McpDetail = z.infer<typeof detail>;
export type McpReceipt = z.infer<typeof receipt>;
export type McpScope = z.infer<typeof scope>;
export type Decision = z.infer<typeof decision>;

export function requestError(code: string) {
  if (code === 'MCP_VERSION') return 'La solicitud cambió. Actualiza los datos y pide una nueva revisión.';
  if (code === 'MCP_LIMIT') return 'Ya tienes cinco accesos. Revoca uno antes de generar otro.';
  if (code === 'MCP_REPLACEMENT') return 'Verifica la actividad del reemplazo y el estado de la clave anterior.';
  if (code === 'MCP_INPUT') return 'Revisa el nombre y el permiso del asistente.';
  if (code === 'MCP_PERIOD') return 'El periodo está cerrado.';
  if (code === 'MCP_LINE') return 'La partida ya se concilió o cambió en Bancos.';
  if (code === 'MCP_CURRENCY') return 'La moneda de la partida contable es incompatible con la del estado bancario. Revisa la cuenta de origen.';
  if (code === 'MCP_ACCOUNT') return 'Cambió el auxiliar o su equivalencia. Revisa Configuración.';
  if (code === 'MCP_EVIDENCE') return 'Comprueba la última lectura del PDF en Bancos.';
  if (code === 'MCP_ACCESS') return 'Verifica la empresa, tu autorización y la vigencia del enlace.';
  return 'No se pudo confirmar el resultado. Actualiza la solicitud para recuperar el acuse antes de repetir.';
}
async function run(company: string, action: string, requestId: string | null = null, version: string | null = null,
  permission: McpScope | null = null) {
  const { data, error } = await getRequiredSupabase().rpc('erp27_mcp_user', {
    p_company: company, p_action: action, p_id: requestId, p_version: version, p_scope: permission,
  });
  if (error) throw Error(requestError(error.message));
  return data;
}
export async function mcpStatus(company: string) {
  return status.parse(await run(company, 'status'));
}
export async function mcpIssue(company: string, permission: McpScope) {
  return z.object({ id, secret: z.string().regex(/^lp_mcp_[a-f0-9]{64}$/), expiresAt: time })
    .parse(await run(company, 'issue', null, null, permission));
}
export async function mcpRevoke(company: string, key: string) {
  return z.object({ revoked: z.literal(true) }).parse(await run(company, 'revoke', key));
}
async function connectionAction(company: string, action: string, key: string | null = null,
  permission: McpScope | null = null, name: string | null = null) {
  const { data, error } = await getRequiredSupabase().rpc('erp27_mcp_connections', {
    p_company: company, p_action: action, p_id: key, p_scope: permission, p_name: name,
  });
  if (error) throw Error(error.message.startsWith('MCP_') ? requestError(error.message) : 'No se pudo verificar el acceso. Actualiza la lista antes de intentarlo de nuevo.');
  return data;
}

export async function mcpConnections(company: string) {
  return connections.parse(await connectionAction(company, 'status')).connections;
}

export async function mcpConnect(company: string, permission: McpScope, name: string) {
  return issued.parse(await connectionAction(company, 'issue', null, permission, name));
}

export async function mcpRenew(company: string, key: string) {
  return issued.parse(await connectionAction(company, 'renew', key));
}

export async function mcpCloseConnection(company: string, key: string, action: 'finish' | 'revoke') {
  return z.object({ revoked: z.literal(true) }).parse(await connectionAction(company, action, key));
}

export async function mcpDetail(company: string, requestId: string) {
  const result = detail.parse(await run(company, 'get', requestId));
  if (result.id !== requestId) throw Error(requestError('MCP_VERSION'));
  return result;
}
export async function mcpDecide(company: string, request: McpDetail, action: Decision) {
  const result = receipt.parse(await run(company, action, request.id, request.version));
  if (result.id !== request.id || result.version !== request.version || result.decision !== action)
    throw Error(requestError('MCP_VERSION'));
  return result;
}
