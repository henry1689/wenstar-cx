import http from 'node:http';
import { PersonaRegistry } from '../app/persona/PersonaRegistry.js';
import { ToolRegistry } from '../app/task-agent/index.js';
import type { TaskAgentEngine } from '../app/task-agent/index.js';

type PersonaSwitcher = {
  setPersona?(persona: unknown): void;
};

type PersonaSecretaryRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  llmProvider: PersonaSwitcher;
  taskAgent: TaskAgentEngine;
  resetConversationHistory(): void;
  readBody(req: http.IncomingMessage): Promise<string>;
};

type PersonaSwitchBody = {
  persona?: string;
};

type SecretaryExecuteBody = {
  message?: string;
};

export async function handlePersonaSecretaryRoutes({
  req,
  res,
  url,
  llmProvider,
  taskAgent,
  resetConversationHistory,
  readBody,
}: PersonaSecretaryRouteDeps): Promise<boolean> {
  if (url.pathname === '/api/personas') {
    if (req.method === 'GET') {
      const active = PersonaRegistry.getActive();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        active: active?.id ?? 'yuyao',
        list: PersonaRegistry.list().map((persona) => ({
          id: persona.id,
          name: persona.name,
          description: persona.description,
        })),
      }));
      return true;
    }

    if (req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as PersonaSwitchBody;
      const ok = PersonaRegistry.setActive(body.persona ?? '');
      if (ok) {
        const persona = PersonaRegistry.getActive();
        if (persona) llmProvider.setPersona?.(persona);
        console.log(`[Persona] 切换到: ${body.persona}`);
        resetConversationHistory();
      }
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok, active: PersonaRegistry.getActive()?.id ?? 'yuyao' }));
      return true;
    }
  }

  if (url.pathname === '/api/secretary') {
    if (req.method === 'GET') {
      const tool = url.searchParams.get('tool');
      if (tool === 'calendar' || tool === 'reminder' || tool === 'note') {
        const result = await ToolRegistry.execute(tool, 'list', {});
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, data: result }));
        return true;
      }
    }

    if (req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as SecretaryExecuteBody;
      const result = await taskAgent.execute(body.message || '');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
      return true;
    }
  }

  return false;
}
