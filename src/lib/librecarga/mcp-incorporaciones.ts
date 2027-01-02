import { mcpDecide, mcpDetail, requestError, type McpDetail, type McpReceipt } from './mcp';
import { canIncorporate, type BankDocument } from './recepcion-bancaria';
import type { Period } from '../bank-review';

type Plan = Extract<McpDetail['snapshot'], { intent: 'incorporate' }>;
type Request = McpDetail & { snapshot: Plan };

export type IncorporationChoice = { document: BankDocument; request: Request };
export type IncorporationResult = { id: string; receipt: McpReceipt } | { id: string; error: string };

const validMonth = /^(19\d\d|[2-9]\d\d\d)-(0[1-9]|1[0-2])$/;
const monthIndex = (period: string) => Number(period.slice(0, 4)) * 12 + Number(period.slice(5)) - 1;

export function incorporationPeriods(company: string, from: string, until: string): Period[] {
  if (!validMonth.test(from) || !validMonth.test(until) || until >= '9999-01') return [];
  const start = monthIndex(from);
  const length = monthIndex(until) - start + 1;
  if (length < 1 || length > 12) return [];
  return Array.from({ length }, (_, offset) => {
    const month = start + offset;
    return { company, year: Math.floor(month / 12), month: month % 12 + 1 };
  });
}

export function matchesOriginal(detail: McpDetail, document: BankDocument): detail is Request {
  const plan = detail.snapshot;
  if (plan.intent !== 'incorporate') return false;
  return plan.receipt.id === document.id && plan.receipt.version === document.version &&
    plan.receipt.support === document.support && plan.bankId === document.accountId &&
    plan.bankCode === document.accountCode && plan.bank === document.bank && plan.last4 === document.last4 &&
    plan.date === document.from && plan.until === document.to && plan.count === document.count &&
    plan.currency === document.currency && Number(plan.opening) === document.opening &&
    Number(plan.closing) === document.closing;
}

export function readyToIncorporate(choice: IncorporationChoice, now = Date.now()) {
  const { document, request } = choice;
  return canIncorporate(document) && matchesOriginal(request, document) &&
    !request.changed && !request.receipt && !request.error && Date.parse(request.expiresAt) > now;
}

export function incorporationKey({ request }: IncorporationChoice) {
  return request.id + ':' + request.version;
}

export async function approveIncorporations(
  company: string, choices: IncorporationChoice[], signal: AbortSignal,
  report: (result: IncorporationResult) => void,
) {
  for (const { document, request } of choices) {
    if (signal.aborted) break;
    try {
      const current = await mcpDetail(company, request.id);
      if (current.version !== request.version || !matchesOriginal(current, document))
        throw Error(requestError('MCP_VERSION'));
      if (current.receipt?.decision === 'approve') {
        report({ id: request.id, receipt: current.receipt });
        continue;
      }
      if (!readyToIncorporate({ document, request: current })) {
        throw Error(requestError(current.error ?? 'MCP_VERSION'));
      }
      if (signal.aborted) break;

      // Recuperar el acuse antes de considerar cualquier repetición de una escritura.
      try {
        const receipt = await mcpDecide(company, current, 'approve');
        report({ id: request.id, receipt });
      } catch {
        const recovered = await mcpDetail(company, request.id).catch(() => null);
        if (recovered?.version === request.version && recovered.receipt?.decision === 'approve') {
          report({ id: request.id, receipt: recovered.receipt });
        } else {
          report({ id: request.id, error: requestError(recovered?.error ?? '') });
        }
      }
    } catch (error) {
      report({ id: request.id, error: error instanceof Error ? error.message : requestError('') });
    }
  }
}
