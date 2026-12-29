import { z } from 'zod';
import { getRequiredSupabase } from '../supabase';
export { librePaqMcpUrl } from '../supabase';

const id = z.guid();
const time = z.iso.datetime({ offset: true });
const intent = z.enum(['journal', 'link', 'review', 'rebuild', 'reclass', 'account', 'manual', 'incorporate']);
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
  accountCode: z.string().optional(), statementId: id.optional(), count: z.int().positive().optional(), folio: z.int().positive().optional(),
});
const snapshot = z.object({
  intent: intent.exclude(['reclass', 'account', 'manual', 'incorporate']),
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
const account = z.object({
  intent: z.literal('account'), code: z.string(), name: z.string(), parentCode: z.string(), parentName: z.string(),
  type: z.string(), nature: z.string(), level: z.int().positive(), currency: z.literal('MXN'), satGroupCode: z.string(),
});
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const manual = z.object({
  intent: z.literal('manual'), kind: z.enum(['DIARIO', 'INGRESO', 'EGRESO']), date: z.iso.date(),
  currency: z.literal('MXN'), concept: z.string(), total: decimal,
  movements: z.array(z.object({
    accountCode: z.string(), accountName: z.string(), cargo: z.number().nonnegative(), abono: z.number().nonnegative(),
    referencia: z.string(), concepto: z.string(), bank: z.boolean(),
  })).min(2).max(40),
});
const incorporation = z.object({
  intent: z.literal('incorporate'), bankId: z.string(), bankCode: z.string(), bank: z.string(), last4: z.string().regex(/^\d{4}$/),
  date: z.iso.date(), until: z.iso.date(), year: z.int(), month: z.int(), currency: z.enum(['MXN', 'USD']),
  count: z.int().positive(), opening: decimal, closing: decimal, deposits: decimal, charges: decimal,
  receipt: z.object({ id, version: z.int().positive(), support: z.string().regex(/^sha256:[0-9a-f]{64}$/) }),
});
const plan = z.discriminatedUnion('intent', [snapshot, correction, account, manual, incorporation]);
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
  if (code === 'MCP_REVIEW') return 'Se detectaron antecedentes. Comprueba las solicitudes y los registros existentes.';
  if (code === 'MCP_VERSION') return 'La solicitud cambió. Actualiza los datos y pide una nueva revisión.';
  if (code === 'MCP_LIMIT') return 'Ya tienes cinco accesos. Revoca uno antes de generar otro.';
  if (code === 'MCP_REPLACEMENT') return 'Verifica la actividad del reemplazo y el estado de la clave anterior.';
  if (code === 'MCP_INPUT') return 'Revisa los datos de la solicitud y el permiso del asistente.';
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
  if (result.id !== requestId || (result.receipt && !matchesProposal(result, result.receipt)))
    throw Error(requestError('MCP_VERSION'));
  return result;
}

function matchesProposal(request: McpDetail, result: McpReceipt) {
  const plan = request.snapshot;
  if (result.id !== request.id || result.version !== request.version || result.intent !== plan.intent) return false;
  if (result.decision !== 'approve') return true;
  if (plan.intent === 'manual') return !!result.journal && !!result.folio;
  if (plan.intent === 'account') return result.accountCode === plan.code;
  if (plan.intent === 'incorporate') return result.statementId === plan.receipt.id &&
    result.count === plan.count && result.accountCode === plan.bankCode;
  return true;
}
export async function mcpDecide(company: string, request: McpDetail, action: Decision) {
  const result = receipt.parse(await run(company, action, request.id, request.version));
  if (!matchesProposal(request, result) || result.decision !== action)
    throw Error(requestError('MCP_VERSION'));
  return result;
}
