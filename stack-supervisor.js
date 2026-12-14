#!/usr/bin/env node
'use strict';

/*
 * WorkDaddy 服务栈守护 (stack-supervisor)
 * ------------------------------------------------------------------
 * 只做"看门 + 拉起"，不碰 daemon.js 一行代码：
 *   - daemon   : 上游原版，只监听 127.0.0.1:47832；
 *                由上游 watchdog.js 拉起并保活，本脚本只在 watchdog 也不在时补一个 watchdog
 *   - bridge   : control-bridge，独立端口 47833，鉴权 + 转发
 *   - relay    : wbs-relay-agent，轮询 GitHub Issues 中转
 *
 * 判定方式全部是"外部观察"（TCP 探测 / 健康检查 / 进程命令行），
 * 不修改、不注入、不接管任何原生逻辑。
 *
 * 单实例：占用回环 47936 端口作为锁（进程退出锁自动释放）。
 */

const net = require('net');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

// 本文件就放在安装目录根部
const INSTALL_DIR = __dirname;
const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'WorkDaddy');
const LOG_FILE = path.join(DATA_DIR, 'stack-supervisor.log');
const NODE_EXE = path.join(INSTALL_DIR, 'scripts', 'runtime', 'node', 'node.exe');
const WSCRIPT = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');

const SUPERVISOR_LOCK_PORT = 47936;
const DAEMON_PORT = 47832;
const WATCHDOG_LOCK_PORT = 47932;
const BRIDGE_PORT = 47833;
const CHECK_INTERVAL = 20 * 1000;

const state = {
  daemon: false,
  watchdog: false,
  bridge: false,
  relay: false,
};

const lastLog = new Map();
function log(msg, key) {
  // 同一类消息 60 秒内不重复刷屏
  const now = Date.now();
  const k = key || msg;
  if (lastLog.get(k) && now - lastLog.get(k) < 60000 && !process.env.WBS_STACK_VERBOSE) return;
  lastLog.set(k, now);
  const line = '[' + new Date().toISOString() + '] ' + msg;
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (_) {}
}

function tcpAlive(port, timeout = 1200) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => { try { sock.destroy(); } catch (_) {} resolve(ok); };
    sock.setTimeout(timeout);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

function httpJSON(port, pathName, timeout = 2000) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathName, method: 'GET', timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (_) { resolve(null); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(null));
    req.end();
  });
}

// 用 wmic 之外的稳定方式查进程命令行：tasklist 拿不到命令行，所以用 PowerShell CIM
function listProcesses() {
  return new Promise((resolve) => {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    execFile(ps, [
      '-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe' or Name='wscript.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }",
    ], { timeout: 8000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve([]);
      resolve(stdout.split(/\r?\n/).filter(Boolean).map((line) => {
        const i = line.indexOf('\t');
        return { pid: Number(line.slice(0, i)), cmd: line.slice(i + 1) || '' };
      }));
    });
  });
}

function runVBS(file) {
  if (!fs.existsSync(file)) return false;
  try {
    const child = spawn(WSCRIPT, [file], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  } catch (_) { return false; }
}

async function tick() {
  // 1) daemon / watchdog
  state.daemon = await tcpAlive(DAEMON_PORT);
  state.watchdog = await tcpAlive(WATCHDOG_LOCK_PORT);
  if (!state.daemon && !state.watchdog) {
    // 只有 watchdog 也不在时才补 —— 若 watchdog 在，它自己会重启 daemon
    const ok = runVBS(path.join(INSTALL_DIR, 'watchdog-start.vbs'));
    log((ok ? '拉起上游 watchdog（daemon 与 watchdog 都不在）' : '缺少 watchdog-start.vbs'), 'watchdog-start');
  }

  // 2) control-bridge
  const health = await httpJSON(BRIDGE_PORT, '/bridge/health');
  state.bridge = !!(health && health.ok);
  if (!state.bridge) {
    const ok = runVBS(path.join(INSTALL_DIR, 'control-bridge-start.vbs'));
    log((ok ? '拉起 control-bridge（47833 无响应）' : '缺少 control-bridge-start.vbs'), 'bridge-start');
  }

  // 3) relay agent
  const procs = await listProcesses();
  state.relay = procs.some((p) => p.cmd.includes('wbs-relay-agent.js'));
  if (!state.relay) {
    const ok = runVBS(path.join(INSTALL_DIR, 'web-relay-start.vbs'));
    log((ok ? '拉起 relay agent（进程不存在）' : '缺少 web-relay-start.vbs'), 'relay-start');
  }

  const brief = `daemon=${state.daemon ? 1 : 0} bridge=${state.bridge ? 1 : 0} relay=${state.relay ? 1 : 0}`;
  log('巡检 ' + brief, 'tick-' + brief);
}

function acquireLock() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(null));
    srv.listen(SUPERVISOR_LOCK_PORT, '127.0.0.1', () => resolve(srv));
  });
}

async function main() {
  const lock = await acquireLock();
  if (!lock) return; // 已有守护在跑

  if (!fs.existsSync(NODE_EXE)) {
    log('缺少内置 node：' + NODE_EXE);
    process.exit(1);
  }

  log('服务栈守护启动 pid=' + process.pid + '，巡检间隔 ' + (CHECK_INTERVAL / 1000) + 's');
  await tick();
  setInterval(() => { tick().catch((e) => log('巡检异常：' + e.message, 'tick-error')); }, CHECK_INTERVAL);
}

main().catch((e) => {
  log('启动失败：' + e.message);
  process.exit(1);
});
