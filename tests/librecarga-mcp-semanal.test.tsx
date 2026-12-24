import { expect, spyOn, test } from 'bun:test';
import { McpConnections } from '../src/views/librecarga/McpConnections';
import { getRequiredSupabase } from '../src/lib/supabase';
import { mcpConnections, mcpConnect, mcpRenew, mcpCloseConnection, type McpConnection } from '../src/lib/librecarga/mcp';
import { conPantalla } from './piloto-dom';

const context = { company: 'qa-mcp', actor: 'persona-sintetica' };
const first = 'f949d140-f63b-454e-af3f-eedda9aef514';
const next = 'a38af04a-73fd-48ff-9b29-f3ff425a2192';
const date = (delta: number) => new Date(Date.now() + delta).toISOString();
const key = (patch: Partial<McpConnection> = {}): McpConnection => ({
  name: 'Codex QA', id: first, scope: 'read', lastUsedAt: null,
  issuedAt: date(-60_000), expiresAt: date(7 * 86_400_000), revokedAt: null,
  method: 'bearer', pendingCount: 1, replacesId: null, ...patch,
});
const testSecret = 'lp_mcp_' + 'e'.repeat(64);

test('Las conexiones separan carga, emisión, copia, renovación comprobada, revocación y recuperación', async () => {
  let connections: McpConnection[] = [];
  let denied = true;
  const actions: string[] = [];
  const rpc = spyOn(getRequiredSupabase(), 'rpc').mockImplementation(((name: string, payload: Record<string, string>) => {
    expect(name).toBe('erp27_mcp_connections');
    expect(payload.p_company).toBe(context.company);
    const action = payload.p_action!;
    actions.push(action);
    if (denied) return { error: { message: action === 'status' ? 'red' : 'MCP_REPLACEMENT' } };
    if (action === 'status') return { data: { connections: [...connections] } };
    if (action === 'issue') {
      expect(payload.p_name).toBe('Codex');
      expect(payload.p_scope).toBe('prepare');
      const issued = key({ scope: 'prepare', expiresAt: date(3600_000) });
      connections.push(issued);
      return { data: { ...issued, secret: testSecret } };
    }
    if (action === 'renew') {
      const replacement = key({ id: next, replacesId: first, scope: 'prepare' });
      connections.push(replacement);
      return { data: { ...replacement, secret: testSecret } };
    }
    if (action === 'finish' || action === 'revoke') {
      const id = action === 'finish' ? first : payload.p_id;
      connections = connections.map(connection => connection.id === id ? { ...connection, revokedAt: date(0) } : connection);
      return { data: { revoked: true } };
    }
    throw Error('Operación de prueba inesperada');
  }) as never);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copied: string[] = [];
  let clipboardDenied = false;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    userAgent: 'LibrePaq QA',
    clipboard: { async writeText(value: string) { if (clipboardDenied) throw Error('QA'); copied.push(value); } },
  } });
  try {
    await conPantalla(async p => {
      const btn = (text: string) => {
        const button = [...p.root.querySelectorAll('button')].find(e => e.textContent?.trim() === text);
        if (!button) throw Error('Falta ' + text);
        return button;
      };
      await p.render(<McpConnections context={context} />);
      await p.esperar(() => p.root.textContent!.includes('Volver a consultar'));
      denied = false;
      await p.click(btn('Volver a consultar'));
      await p.esperar(() => p.root.textContent!.includes('Sin conexiones activas'));
      await p.cambiar(p.root.querySelector('select')!, 'prepare');
      await p.click(btn('Generar clave por 7 días'));
      await p.esperar(() => p.root.textContent!.includes('Copiar clave'));
      expect(p.root.innerHTML).not.toContain(testSecret);
      await p.click(btn('Copiar clave'));
      expect(copied[0]).toBe(testSecret);
      clipboardDenied = true;
      await p.click(btn('Copiar dirección'));
      expect(p.root.textContent).toContain('No se pudo copiar');
      await p.click(btn('Ya guardé la clave'));
      await p.esperar(() => p.root.textContent!.includes('Vence en menos de 24 horas'));
      await p.click(btn('Renovar acceso'));
      await p.esperar(() => p.root.textContent!.includes('Ya guardé la clave'));
      await p.click(btn('Ya guardé la clave'));
      await p.esperar(() => p.root.textContent!.includes('Completar renovación'));
      expect(btn('Completar renovación').disabled).toBe(true);
      connections = connections.map(c => ({ ...c, lastUsedAt: date(0) }));
      await p.click(btn('Actualizar'));
      await p.esperar(() => !btn('Completar renovación').disabled);
      await p.click(btn('Completar renovación'));
      expect(actions).not.toContain('finish');
      expect(p.root.textContent).toContain('Solicitudes pendientes detectadas');
      await p.click(btn('Cancelar'));
      await p.click(btn('Completar renovación'));
      await p.click(btn('Confirmar revocación'));
      await p.esperar(() => p.root.textContent!.includes('Renovación completada'));
      expect(p.root.textContent).toContain('Revocada');
      await p.click(btn('Revocar clave'));
      await p.click(btn('Confirmar revocación'));
      await p.esperar(() => p.root.textContent!.includes('Clave revocada'));
      connections = [key({ expiresAt: date(-3600_000) }),
        ...Array.from({ length: 5 }, (_, n) => key({
          id: crypto.randomUUID(), name: 'QA ' + n, method: n === 0 ? 'oauth' : 'bearer', lastUsedAt: date(0),
        }))];
      await p.click(btn('Actualizar'));
      await p.esperar(() => p.root.textContent!.includes('Ya tienes cinco accesos'));
      expect(btn('Generar clave por 7 días').disabled).toBe(true);
      expect(p.root.textContent).toContain('Vencida');
      expect(p.root.textContent).toContain('Renueva la autorización OAuth');
      denied = true;
      await p.click(btn('Actualizar'));
      await p.esperar(() => p.root.textContent!.includes('La última consulta sigue visible'));
    });
    await expect(mcpConnections(context.company)).rejects.toThrow('No se pudo verificar');
    await expect(mcpConnect(context.company, 'read', 'QA')).rejects.toThrow('reemplazo');
    await expect(mcpRenew(context.company, first)).rejects.toThrow('reemplazo');
    await expect(mcpCloseConnection(context.company, first, 'revoke')).rejects.toThrow('reemplazo');
  } finally {
    rpc.mockRestore();
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

