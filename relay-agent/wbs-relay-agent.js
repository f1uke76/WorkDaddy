#!/usr/bin/env node
'use strict';

/*
 * WorkDaddy 网页控制台 · 中转守护进程
 *
 * 用途：临时离开内网穿透/局域网时，让 GitHub Pages 上的静态面板也能操作本机 WorkDaddy。
 *   - 读：把账号状态写到公开库 Relay-Station 的 wbs-panel/state.json
 *   - 写：轮询同库 open Issues，标题以 "WBS " 开头（刻意避开 RemoteDL 的 "ADD https://"）
 *
 * 指令：WBS SWITCH <uid> / WBS REFRESH
 * 令牌：不落地。优先 WBS_GH_TOKEN，其次 git 凭据管理器（git credential fill）。
 * 只依赖 Node 内置模块。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const REPO = { owner: 'f1uke76', repo: 'Relay-Station', branch: 'main', dir: 'wbs-panel' };
const PREFIX = 'WBS ';
const POLL_MS = 6000;
const STATE_HEARTBEAT_MS = 10 * 60 * 1000;

const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'WorkDaddy');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  process.stdout.write(line + '\n');
  try {
    fs.appendFileSync(path.join(DATA_DIR, 'web-relay.log'), line + '\n');
  } catch (_) {}
}

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function daemonPort() {
  const s = readJSON(path.join(DATA_DIR, 'ui-port.json'), null);
  return (s && Number(s.port)) || 47832;
}

function daemonToken() {
  try { return fs.readFileSync(path.join(DATA_DIR, '.api-token'), 'utf8').trim(); } catch (_) { return ''; }
}

function ghTokenFromGit() {
  return new Promise((resolve) => {
    try {
      const child = execFile('git', ['credential', 'fill'], { windowsHide: true }, (err, stdout) => {
        if (err) return resolve('');
        const m = /password=(.+)/.exec(stdout || '');
        resolve(m ? m[1].trim() : '');
      });
      if (child.stdin) child.stdin.end('protocol=https\nhost=github.com\n\n');
    } catch (_) {
      resolve('');
    }
  });
}

let GH_TOKEN = process.env.WBS_GH_TOKEN || '';

// 带超时与重试的 fetch：GitHub API 在国内会偶发连接重置，单次失败不代表逻辑错
async function fetchRetry(url, init, tries = 3) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      return await fetch(url, Object.assign({ signal: AbortSignal.timeout(20000) }, init));
    } catch (e) {
      last = e;
      if (i < tries - 1) await sleep(700 * (i + 1));
    }
  }
  const err = new Error((last && (last.cause && last.cause.message || last.message)) || 'network');
  err.network = true;
  throw err;
}

async function gh(urlPath, opts = {}) {
  const headers = Object.assign({
    Authorization: 'Bearer ' + GH_TOKEN,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'WorkDaddy-Relay-Agent',
  }, opts.headers || {});
  if (opts.body) headers['Content-Type'] = 'application/json';
  const res = await fetchRetry('https://api.github.com' + urlPath, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error((data && data.message) || ('HTTP ' + res.status));
    err.status = res.status;
    throw err;
  }
  return data;
}

async function daemonCall(p, opts = {}) {
  const res = await fetchRetry(`http://127.0.0.1:${daemonPort()}${p}`, {
    method: opts.method || 'GET',
    headers: Object.assign({ 'X-WorkDaddy-Token': daemonToken() },
      opts.body ? { 'Content-Type': 'application/json' } : {}),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }, 2);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) {
    throw new Error((data && data.error) || ('daemon HTTP ' + res.status));
  }
  return data;
}

function maskPhone(v) {
  const s = String(v || '');
  if (s.length < 7) return s;
  return s.slice(0, 3) + '****' + s.slice(-4);
}

function publicAccount(a) {
  return {
    uid: a.uid,
    nickname: a.nickname || '(未命名)',
    phone: maskPhone(a.phone),
    uin: a.uin || '',
    type: a.type || '',
    enterpriseName: a.enterpriseName || '',
    tokenExpiresAt: a.tokenExpiresAt || 0,
    authValid: a.authValid !== false,
  };
}

async function buildState() {
  const accounts = await daemonCall('/api/accounts');
  let version = '';
  let online = false;
  try {
    const st = await daemonCall('/api/status');
    version = st.version || '';
    online = !!(st.cdp && st.cdp.connected);
  } catch (_) {}
  const cur = accounts.current || null;
  return {
    updated: Date.now(),
    online,
    version,
    profile: 'workbuddy-cn',
    current: cur ? publicAccount(cur) : null,
    accounts: (accounts.accounts || []).map(publicAccount),
  };
}

async function writeState(state) {
  const filePath = `${REPO.dir}/state.json`;
  const content = Buffer.from(JSON.stringify(state, null, 2), 'utf8').toString('base64');
  let sha = null;
  try {
    const cur = await gh(`/repos/${REPO.owner}/${REPO.repo}/contents/${filePath}?ref=${REPO.branch}`);
    sha = cur && cur.sha;
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  const body = { message: 'wbs: 更新账号状态', content, branch: REPO.branch };
  if (sha) body.sha = sha;
  await gh(`/repos/${REPO.owner}/${REPO.repo}/contents/${filePath}`, { method: 'PUT', body });
  log('state.json 已更新：' + state.accounts.length + ' 个账号，当前 ' + ((state.current && state.current.nickname) || '-'));
}

let lastStateKey = '';
let lastPublishAt = 0;

async function publishState(force) {
  const state = await buildState();
  const key = JSON.stringify({ c: state.current, a: state.accounts, o: state.online, v: state.version });
  if (!force && key === lastStateKey && Date.now() - lastPublishAt < STATE_HEARTBEAT_MS) return state;
  lastStateKey = key;
  lastPublishAt = Date.now();
  await writeState(state);
  return state;
}

async function comment(issueNumber, body) {
  try {
    await gh(`/repos/${REPO.owner}/${REPO.repo}/issues/${issueNumber}/comments`, {
      method: 'POST',
      body: { body },
    });
  } catch (e) {
    log('回写评论失败 #' + issueNumber + '：' + e.message);
  }
}

async function closeIssue(issueNumber) {
  try {
    await gh(`/repos/${REPO.owner}/${REPO.repo}/issues/${issueNumber}`, {
      method: 'PATCH',
      body: { state: 'closed' },
    });
  } catch (e) {
    log('关闭 issue 失败 #' + issueNumber + '：' + e.message);
  }
}

async function handleSwitch(uid) {
  if (!/^[0-9a-f-]{36}$/i.test(uid)) throw new Error('uid 格式不正确');
  const r = await daemonCall('/api/switch', { method: 'POST', body: { uid, reload: true } });
  let state = null;
  for (let i = 0; i < 8; i++) {
    try {
      state = await buildState();
      if (state.current && state.current.uid === uid) break;
    } catch (_) {}
    await sleep(1500);
  }
  return { result: r, state };
}

async function processIssues() {
  const issues = await gh(`/repos/${REPO.owner}/${REPO.repo}/issues?state=open&per_page=20&sort=created&direction=desc`);
  const jobs = (issues || []).filter((it) =>
    it && !it.pull_request && typeof it.title === 'string' && it.title.startsWith(PREFIX));
  for (const issue of jobs) {
    const cmd = issue.title.slice(PREFIX.length).trim();
    // 抢占式关闭：先关闭再执行。切号可能重启客户端/中断进程，
    // 若保留 open，agent 下次启动会再次消费同一条指令（僵尸指令，反复切号）。
    // 先关闭可保证每条指令最多被执行一次。
    await closeIssue(issue.number);
    log(`执行指令 #${issue.number}：${cmd}`);
    let text = '';
    try {
      const upper = cmd.toUpperCase();
      if (upper.startsWith('SWITCH ')) {
        const uid = cmd.slice(7).trim();
        const { result, state } = await handleSwitch(uid);
        const name = state && state.current ? state.current.nickname : uid.slice(0, 8);
        text = (result && result.restartRequired)
          ? `已切换为「${name}」，但需要重启客户端才能生效。`
          : `已切换为「${name}」。`;
        if (state) await publishState(true);
      } else if (upper === 'REFRESH' || upper === 'STATUS' || upper === '') {
        const state = await publishState(true);
        text = `状态已刷新，当前账号「${(state.current && state.current.nickname) || '-'}」。`;
      } else {
        text = `未知指令：${cmd}（可用：WBS SWITCH <uid>、WBS REFRESH）`;
      }
      await comment(issue.number, '<!--WBS-OK-->\n' + text);
    } catch (e) {
      text = '执行失败：' + e.message;
      await comment(issue.number, '<!--WBS-ERR-->\n' + text);
      log(`指令 #${issue.number} 失败：${e.message}`);
    }
  }
}

async function main() {
  if (!GH_TOKEN) {
    GH_TOKEN = await ghTokenFromGit();
    if (!GH_TOKEN) {
      log('未找到 GitHub 令牌：请设置 WBS_GH_TOKEN，或保证 git 凭据管理器已登录 github.com');
      process.exit(1);
    }
  }
  const me = await gh('/user').catch((e) => {
    log('令牌校验失败：' + e.message);
    process.exit(1);
  });
  log('中转守护已启动：' + me.login + ' → ' + REPO.owner + '/' + REPO.repo + '，daemon 端口 ' + daemonPort());

  let publishing = false;
  // 网络抖动只在「首次失败」和「恢复」时各记一条，避免日志被刷满
  let netDown = false;
  const note = (ok, what, msg) => {
    if (!ok && !netDown) { netDown = true; log(what + '失败：' + msg + '（将持续重试）'); }
    else if (ok && netDown) { netDown = false; log('网络已恢复，' + what + '正常'); }
  };

  const tickState = async () => {
    if (publishing) return;
    publishing = true;
    try { await publishState(false); note(true, '状态发布', ''); }
    catch (e) { note(false, '状态发布', e.message); }
    publishing = false;
  };

  await tickState();
  setInterval(tickState, 30 * 1000);

  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await processIssues(); note(true, '轮询', ''); }
    catch (e) { note(false, '轮询', e.message); }
    busy = false;
  }, POLL_MS);
}

main().catch((e) => {
  log('启动失败：' + e.message);
  process.exit(1);
});
