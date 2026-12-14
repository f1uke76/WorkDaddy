#!/usr/bin/env node
'use strict';

/*
 * WorkDaddy 旁路控制服务 (control-bridge)
 * ------------------------------------------------------------------
 * 设计原则（按用户要求）：
 *  1. 不修改 daemon.js，不改它的监听地址，不劫持 /m 或任何原生路由。
 *     daemon 完全是上游 1.6.1 原版，只监听 127.0.0.1:47832。
 *  2. 本服务是一个独立进程、独立端口，只做两件事：
 *     - 托管网页面板静态文件（手机/公网访问）—— 从 <安装目录>/web 读取
 *     - 收控制指令（口令鉴权），原样转发给 daemon 原生 HTTP API 执行
 *  3. 所有"切号"最终都走 daemon 原生的 POST /api/switch，本服务不实现任何
 *     切换逻辑，只是把请求透传过去。daemon 不在时明确报错，不做任何补救动作。
 *
 * 转发映射（对外路径 -> daemon 原生路径，含义完全一致）：
 *   POST /bridge/token      本机口令换会话令牌（本服务自己签发，不接触 daemon 令牌）
 *   GET  /api/status        -> daemon /api/status
 *   GET  /api/accounts      -> daemon /api/accounts
 *   POST /api/switch        -> daemon /api/switch   （真正的切号，仍由 daemon 执行）
 *   GET  /m/*               本服务托管静态网页
 *
 * 鉴权：
 *   手机访问网页 -> 输入面板口令 -> /bridge/token 换发短期会话令牌
 *   后续 /api/* 带 X-Bridge-Token；本服务校验通过后，用从 .api-token 读到的
 *   daemon 原生令牌转发。daemon 令牌不出本机、不下发浏览器。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'WorkDaddy');
const INSTALL_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(INSTALL_DIR, 'web');
const LOG_FILE = path.join(DATA_DIR, 'control-bridge.log');

const BRIDGE_PORT = Number(process.env.WBS_BRIDGE_PORT || 47833);
const BRIDGE_HOST = process.env.WBS_BRIDGE_HOST || '0.0.0.0';
const SESSION_TTL = 12 * 60 * 60 * 1000; // 会话令牌 12 小时

function log(msg) {
  const line = '[' + new Date().toISOString() + '] ' + msg;
  process.stdout.write(line + '\n');
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (_) {}
}

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function panelConfig() {
  return readJSON(path.join(DATA_DIR, 'web-panel.json'), {});
}

function panelPin() {
  return String(process.env.WBS_PANEL_PIN || panelConfig().pin || '');
}

function daemonPort() {
  const s = readJSON(path.join(DATA_DIR, 'ui-port.json'), null);
  return (s && Number(s.port)) || 47832;
}

function daemonToken() {
  try { return fs.readFileSync(path.join(DATA_DIR, '.api-token'), 'utf8').trim(); } catch (_) { return ''; }
}

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

// 会话令牌表（内存，重启即失效，无需落盘）
const sessions = new Map();
function newSession() {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + SESSION_TTL);
  return token;
}
function validSession(token) {
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}

function isLoopback(addr) {
  const a = String(addr || '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// 口令换令牌：仅本机 loopback 允许；常量时间比对，失败计数防爆破
const pinFailures = { count: 0, until: 0 };
function handleToken(req, res) {
  const peer = String((req.socket && req.socket.remoteAddress) || '');
  if (!isLoopback(peer)) return json(res, 403, { ok: false, error: '口令接口仅允许本机访问' });
  const now = Date.now();
  if (pinFailures.until > now) return json(res, 429, { ok: false, error: '尝试次数过多，请稍后再试' });
  const expected = panelPin();
  if (!expected) return json(res, 403, { ok: false, error: '未设置面板口令，请在 web-panel.json 里配置 pin' });

  return readBody(req).then((body) => {
    const pin = String((body && body.pin) || '');
    const a = Buffer.from(pin), b = Buffer.from(expected);
    const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!ok) {
      pinFailures.count += 1;
      if (pinFailures.count >= 8) { pinFailures.count = 0; pinFailures.until = now + 5 * 60 * 1000; }
      return json(res, 401, { ok: false, error: '口令错误' });
    }
    pinFailures.count = 0;
    return json(res, 200, { ok: true, token: newSession(), ttl: SESSION_TTL });
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
};

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/m\/?/, '') || 'index.html';
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('not found');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
  });
  return res.end(fs.readFileSync(file));
}

// 把请求原样转发给 daemon 原生 API。只透传，不实现任何业务逻辑。
function forwardToDaemon(req, res, daemonPath) {
  const tok = daemonToken();
  if (!tok) return json(res, 503, { ok: false, error: 'daemon 令牌尚未就绪' });
  const headers = { 'X-WorkDaddy-Token': tok };
  if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];

  const upstream = http.request({
    host: '127.0.0.1',
    port: daemonPort(),
    path: daemonPath,
    method: req.method,
    headers,
    timeout: 40000,
  }, (upRes) => {
    const chunks = [];
    upRes.on('data', (c) => chunks.push(c));
    upRes.on('end', () => {
      const body = Buffer.concat(chunks);
      res.writeHead(upRes.statusCode || 502, {
        'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(body);
    });
  });

  upstream.on('timeout', () => upstream.destroy(new Error('daemon 响应超时')));
  upstream.on('error', (e) => {
    if (!res.headersSent) {
      json(res, 502, { ok: false, error: '无法连接 daemon（127.0.0.1:' + daemonPort() + '）：' + e.message });
    }
  });
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') req.pipe(upstream);
  else upstream.end();
}

const FORWARD_PATHS = new Set(['/api/status', '/api/accounts', '/api/switch']);

const server = http.createServer((req, res) => {
  const raw = req.url || '/';
  const qIndex = raw.indexOf('?');
  const pathname = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const query = qIndex >= 0 ? raw.slice(qIndex) : '';

  // 静态网页：同源托管，手机/公网访问（HEAD 仅用于探活/诊断）
  if ((req.method === 'GET' || req.method === 'HEAD') && /^\/m(\/|$|\?)/.test(raw)) return serveStatic(req, res, raw);
  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(302, { Location: '/m/' });
    return res.end();
  }

  // 口令换令牌（本服务自己签发）
  if (req.method === 'POST' && pathname === '/bridge/token') return handleToken(req, res);

  // 健康检查（无需令牌，便于诊断）
  if (req.method === 'GET' && pathname === '/bridge/health') {
    return json(res, 200, { ok: true, service: 'control-bridge', daemonPort: daemonPort(), daemonTokenReady: !!daemonToken() });
  }

  // 受控 API：校验旁路会话令牌后，透传给 daemon 原生 API
  if (FORWARD_PATHS.has(pathname)) {
    const token = String(req.headers['x-bridge-token'] || '');
    if (!validSession(token)) return json(res, 401, { ok: false, error: '会话已过期，请重新输入面板口令' });
    const what = pathname;
    if (what === '/api/switch') log('转发切号指令 -> daemon 原生 /api/switch');
    return forwardToDaemon(req, res, pathname + query);
  }

  return json(res, 404, { ok: false, error: 'not found' });
});

server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
  log('旁路控制服务已启动 ' + BRIDGE_HOST + ':' + BRIDGE_PORT + ' -> daemon 127.0.0.1:' + daemonPort());
  log('网页地址 http://<本机IP>:' + BRIDGE_PORT + '/m/  |  静态目录 ' + WEB_DIR);
});

server.on('error', (e) => {
  log('启动失败：' + e.message);
  process.exit(1);
});
