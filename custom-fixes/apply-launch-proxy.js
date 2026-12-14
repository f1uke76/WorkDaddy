#!/usr/bin/env node
/**
 * 启动入口管理（只做两件事）：
 *   1) 开机自启 → 指向代理（先适配版本，再拉起 WorkDaddy，由 WorkDaddy 带 CDP 启动 WorkBuddy）
 *   2) 维护 WorkDaddy 自己的桌面图标（图标沿用 WorkBuddy，指向代理）
 *
 * 不再改动 WorkBuddy 自身的快捷方式 —— WorkBuddy 图标保持官方原样。
 * 幂等：可重复运行；只有内容不同才重写。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildLnk } = require('./lnk-build.js');

const ROOT = path.resolve(__dirname, '..');
const VBS = path.join(ROOT, 'Launch-WorkDaddy.vbs');
const ICON = 'D:\\Program Files\\WorkBuddy\\WorkBuddy.exe,0';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_NAME = 'WorkBuddy.WorkBuddy';
const RUN_CMD = 'C:\\Windows\\System32\\wscript.exe "' + VBS + '"';

function log(s) { console.log(s); }

/* WorkDaddy 桌面图标 */
function desktopDirs() {
  const dirs = [];
  const user = process.env.USERPROFILE || '';
  if (user) dirs.push(path.join(user, 'Desktop'));
  dirs.push('E:\\Desktop');
  dirs.push('C:\\Users\\Public\\Desktop');
  const out = [];
  const seen = new Set();
  for (const d of dirs) {
    const key = d.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(d)) out.push(d);
  }
  return out;
}

function wantedBytes() {
  return buildLnk({
    target: '%windir%\\system32\\wscript.exe',
    args: '"' + VBS + '"',
    workDir: ROOT,
    icon: ICON,
    desc: 'WorkDaddy',
  });
}

function ensureDesktopIcon() {
  const bytes = wantedBytes();
  const dirs = desktopDirs();
  if (!dirs.length) { log('[2/2] 未找到桌面目录，跳过图标'); return; }
  const file = path.join(dirs[0], 'WorkDaddy.lnk');
  let cur = null;
  try { cur = fs.readFileSync(file); } catch {}
  if (cur && cur.length === bytes.length && cur.equals(bytes)) {
    log('[2/2] WorkDaddy 桌面图标已是最新: ' + file);
    return;
  }
  try {
    fs.writeFileSync(file, bytes);
    log('[2/2] 已写入 WorkDaddy 桌面图标: ' + file);
  } catch (e) {
    log('[警告] 无法写入 ' + file + ': ' + e.message);
  }
}

function main() {
  if (!fs.existsSync(VBS)) {
    log('[错误] 缺少代理脚本: ' + VBS);
    process.exit(1);
  }
  log('[1/2] 代理脚本: ' + VBS);

  const reg = spawnSync('reg.exe', [
    'add', RUN_KEY, '/v', RUN_NAME, '/t', 'REG_SZ', '/d', RUN_CMD, '/f',
  ], { windowsHide: true, encoding: 'utf8' });

  if (reg.status === 0) {
    log('[1/2] 开机自启已接管: ' + RUN_NAME);
  } else {
    const psValue = RUN_CMD.replace(/'/g, "''");
    const psCommand =
      "$p='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; " +
      "Set-ItemProperty -LiteralPath $p -Name 'WorkBuddy.WorkBuddy' " +
      "-Value '" + psValue + "' -Type String";
    const ps = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command', psCommand,
    ], { windowsHide: true, encoding: 'utf8' });
    log(ps.status === 0
      ? '[1/2] 开机自启已接管（备用方式）: ' + RUN_NAME
      : '[警告] 开机自启修改失败: ' + (reg.stderr || ps.stderr || '').trim().slice(0, 200));
  }

  ensureDesktopIcon();
  log('完成。');
}

main();
