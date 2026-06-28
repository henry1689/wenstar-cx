import http from 'node:http';
import type { ChatResponse } from './chat.js';
import type { ConversationTurn } from '../m5/types/index.js';

type ConversationHistoryEntry = ConversationTurn & {
  id?: string;
  isTest?: boolean;
  timestamp?: string;
};

type ChatRequestBody = {
  message?: string;
  client_msg_id?: string;
  test_mode?: boolean;
  tts?: boolean;
};

type RecallRequestBody = {
  message_id?: string;
};

type TtsResponse = {
  url?: string | null;
};

type ChatRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  ttsUrl: string;
  readBody(req: http.IncomingMessage): Promise<string>;
  processChat(message: string, clientMsgId?: string, testMode?: boolean): Promise<ChatResponse>;
  getConversationHistory(): ConversationHistoryEntry[];
};

export async function handleChatRoutes({
  req,
  res,
  url,
  ttsUrl,
  readBody,
  processChat,
  getConversationHistory,
}: ChatRouteDeps): Promise<boolean> {
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    const body = JSON.parse(await readBody(req)) as ChatRequestBody;
    if (!body.message || typeof body.message !== 'string') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'message required' }));
      return true;
    }

    const result = await processChat(body.message.trim(), body.client_msg_id, body.test_mode === true);
    const tts = body.tts !== false;
    let audio_url: string | null = null;
    const reply = result.reply || '';

    if (tts && reply && reply.length < 500 && reply.length > 1) {
      try {
        const ttsRes = await fetch(`${ttsUrl}/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: reply }),
          signal: AbortSignal.timeout(120000),
        });
        if (ttsRes.ok) {
          const ttsData = await ttsRes.json() as TtsResponse;
          audio_url = ttsData.url || null;
          console.log('[TTS] 生成完成: ' + audio_url);
        }
      } catch (err) {
        console.warn('[TTS] 生成失败:', err);
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ...result, audio_url }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/recall') {
    try {
      const body = JSON.parse(await readBody(req)) as RecallRequestBody;
      const messageId = body.message_id;
      if (!messageId) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'message_id required', ok: false }));
        return true;
      }

      const history = getConversationHistory();
      const idx = history.findIndex((turn) => turn.id === messageId);
      if (idx === -1) {
        res.writeHead(404);
        res.end(JSON.stringify({ error: '消息不存在或已撤回', ok: false }));
        return true;
      }

      const entry = history[idx];
      if (!entry.timestamp) {
        res.writeHead(409);
        res.end(JSON.stringify({ error: '消息时间戳缺失，无法撤回', ok: false }));
        return true;
      }

      const msgTime = new Date(entry.timestamp).getTime();
      const now = Date.now();
      if (now - msgTime > 30000) {
        res.writeHead(410);
        res.end(JSON.stringify({ error: '超过30秒，无法撤回', ok: false }));
        return true;
      }

      if (entry.role !== 'user') {
        res.writeHead(400);
        res.end(JSON.stringify({ error: '只能撤回自己的消息', ok: false }));
        return true;
      }

      history.splice(idx, 1);
      console.log(`[Recall] 用户撤回了消息: ${entry.content.substring(0, 50)}`);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'recall failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message, ok: false }));
    }
    return true;
  }

  return false;
}
