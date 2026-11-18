import http from 'node:http';
import fs from 'node:fs';
import { Transform } from 'node:stream';

const port = Number(process.env.OPENCODE_PROXY_PORT);
const upstream = Number(process.env.OPENCODE_UPSTREAM_PORT);
const logPath = process.env.OPENCODE_LOG_FILE;
const auth = `Basic ${Buffer.from(`opencode:${process.env.OPENCODE_SERVER_PASSWORD}`).toString('base64')}`;
const log = (record) => {
  try {
    fs.appendFileSync(logPath, `${JSON.stringify({ time: new Date().toISOString(), ...record })}\n`, { mode: 0o600 });
  } catch (error) {
    console.error(`OpenCode log error: ${error.message}`);
  }
};

async function watch(session, since) {
  const seen = new Set();
  for (let i = 0; i < 600; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      const response = await fetch(`http://127.0.0.1:${upstream}/api/session/${session}/message?limit=100`, { headers: { authorization: auth }, signal: AbortSignal.timeout(5000) });
      if (!response.ok) continue;
      const { data } = await response.json();
      const messages = Array.isArray(data) ? data : [];
      for (const message of messages) {
        if (message.type !== 'assistant' || message.time?.created < since || !message.time?.created) continue;
        const text = (message.content ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('\n');
        const key = JSON.stringify([message.id, text]);
        if (text && !seen.has(key)) {
          seen.add(key);
          log({ event: 'response', session: decodeURIComponent(session), text });
        }
      }
      if (messages.some((message) => message.type === 'idle' && message.time?.created >= since)) return;
    } catch (error) {
      console.error(`OpenCode log polling error: ${error.message}`);
    }
  }
  log({ event: 'response_timeout', session: decodeURIComponent(session) });
}

http.createServer((req, res) => {
  const match = req.method === 'POST' && /^\/api\/session\/([^/?]+)\/prompt(?:\?|$)/.exec(req.url);
  const chunks = [];
  const since = Date.now();
  const upstreamReq = http.request({ hostname: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers: req.headers }, (upstreamRes) => {
    res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
    upstreamRes.pipe(res);
    if (match && upstreamRes.statusCode >= 200 && upstreamRes.statusCode < 300) {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        log({ event: 'prompt', session: decodeURIComponent(match[1]), text: body.text });
        void watch(match[1], since);
      } catch (error) {
        console.error(`OpenCode prompt log error: ${error.message}`);
      }
    }
  });
  upstreamReq.on('error', (error) => {
    console.error(`OpenCode proxy error: ${error.message}`);
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  const tap = new Transform({ transform(chunk, encoding, callback) {
    if (match) chunks.push(chunk);
    callback(null, chunk);
  } });
  req.pipe(tap).pipe(upstreamReq);
}).listen(port, '127.0.0.1');
