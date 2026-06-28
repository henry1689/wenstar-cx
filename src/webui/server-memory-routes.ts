import http from 'node:http';
import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import type { YuyaoMemoryService } from '../app/yuyao-memory/YuyaoMemoryService.js';

type MemoryWriteBody = {
  type?: 'object_location' | 'fact' | 'reminder';
  key?: string;
  value?: string;
  remind_at?: string;
  repeat_rule?: string;
};

type AckReminderBody = {
  id?: string;
};

type MemoryMutationBody = {
  id?: string;
  tag?: string;
};

type MemoryRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  storage: FusionStorageAdapter;
  yuyaoMemory: YuyaoMemoryService;
  readBody(req: http.IncomingMessage): Promise<string>;
};

export async function handleMemoryRoutes({
  req,
  res,
  url,
  storage,
  yuyaoMemory,
  readBody,
}: MemoryRouteDeps): Promise<boolean> {
  if (req.method === 'POST' && url.pathname === '/api/memory') {
    try {
      const body = JSON.parse(await readBody(req)) as MemoryWriteBody;
      const { type, key, value, remind_at, repeat_rule } = body;
      if (!type || !key || !value) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'type, key, value required' }));
        return true;
      }
      switch (type) {
        case 'object_location':
          yuyaoMemory.storeObjectLocation(key, value);
          break;
        case 'fact':
          yuyaoMemory.storeFact(key, value);
          break;
        case 'reminder':
          yuyaoMemory.setReminder(value, remind_at || new Date(Date.now() + 3600000).toISOString(), repeat_rule);
          break;
        default:
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'unknown type' }));
          return true;
      }
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'memory write failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/memory') {
    try {
      const query = url.searchParams.get('q') || '';
      const results = yuyaoMemory.search(query);
      res.writeHead(200);
      res.end(JSON.stringify({ results }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'memory search failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/memory/reminders') {
    try {
      const reminders = yuyaoMemory.getPendingReminders();
      res.writeHead(200);
      res.end(JSON.stringify({ reminders }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'list reminders failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/memory/ack-reminder') {
    try {
      const body = JSON.parse(await readBody(req)) as AckReminderBody;
      if (!body.id) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'id required' }));
        return true;
      }
      yuyaoMemory.markReminded(body.id);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'ack reminder failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/memory/stats') {
    const stats = storage.getSQLite().getGoldStats();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(stats));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/memory/lock') {
    try {
      const body = JSON.parse(await readBody(req)) as MemoryMutationBody;
      if (!body.id) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'id required' }));
        return true;
      }
      const ok = storage.getSQLite().lockMemory(body.id);
      res.writeHead(200);
      res.end(JSON.stringify({ ok }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'lock memory failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/memory/tag') {
    try {
      const body = JSON.parse(await readBody(req)) as MemoryMutationBody;
      if (!body.id || !body.tag) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'id and tag required' }));
        return true;
      }
      const ok = storage.getSQLite().tagMemory(body.id, body.tag);
      res.writeHead(200);
      res.end(JSON.stringify({ ok }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'tag memory failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/memory/emotion/')) {
    const emotion = decodeURIComponent(url.pathname.substring('/api/memory/emotion/'.length));
    const memories = storage.getSQLite().findByEmotion(emotion, 20);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ count: memories.length, memories }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/memory/search') {
    const keyword = url.searchParams.get('q') || '';
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '10', 10), 100);
    const memories = storage.getSQLite().queryAll(
      'SELECT id, raw_input, primary_emotion, calcium_score, calcium_level, effective_strength, created_at FROM memories WHERE raw_input LIKE ? ORDER BY created_at DESC LIMIT ?',
      [`%${keyword}%`, limit],
    );
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ count: memories.length, memories }));
    return true;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/memory/') && url.pathname !== '/api/memory/stats') {
    if (url.pathname.startsWith('/api/memory/emotion/') || url.pathname.startsWith('/api/memory/search')) {
      return false;
    }
    const id = decodeURIComponent(url.pathname.substring('/api/memory/'.length));
    const memory = storage.getSQLite().getMemoryById(id);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(memory || { error: 'not found' }));
    return true;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/memory/')) {
    const id = decodeURIComponent(url.pathname.substring('/api/memory/'.length));
    const ok = storage.getSQLite().deleteMemory(id);
    res.writeHead(200);
    res.end(JSON.stringify({ ok }));
    return true;
  }

  return false;
}
