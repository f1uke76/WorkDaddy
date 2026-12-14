#!/usr/bin/env node
/**
 * WorkDaddy 目标适配脚本
 *
 * 用途：WorkBuddy 采用「版本化目录」结构（versions\<版本>\WorkBuddy-app.exe）时，
 *      每次客户端升级主程序路径都会变，导致 WorkDaddy 报「未找到 WorkBuddy.exe」。
 *      本脚本自动定位当前真正在用的主程序，并重写 workbuddy-target.json。
 *
 * 用法：双击 WorkDaddy 目录下的 Fix-Target.cmd，或
 *      "D:\Program Files\WorkDaddy\scripts\runtime\node\node.exe" fix-target.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.WBSWITCH_DATA_DIR || path.join(process.env.APPDATA || '', 'WorkDaddy');
const TARGET_FILE = path.join(DATA_DIR, 'workbuddy-target.json');
const PROFILE_ID = 'workbuddy-cn';
const CDP_PORT = 9222;
const APP = 'WorkBuddy-app.exe';
const STUB = 'WorkBuddy.exe';

function log(s) { console.log(s); }

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// 1) 确定 WorkBuddy 安装根目录：优先沿用现有配置，其次常见路径
function findInstallRoot() {
  const current = readJson(TARGET_FILE);
  if (current && current.binary) {
    let dir = path.dirname(current.binary);
    // versions\<ver>\xxx.exe -> 上跳两级；扁平布局 -> 本身就是根
    if (path.basename(dir) === 'versions') return path.dirname(dir);
    if (path.basename(dir).match(/^\d+\.\d+\.\d+/) && path.basename(path.dirname(dir)) === 'versions') {
      return path.dirname(path.dirname(dir));
    }
    if (fs.existsSync(dir)) return dir;
  }
  const guesses = [
    'D:\\Program Files\\WorkBuddy',
    'C:\\Program Files\\WorkBuddy',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'WorkBuddy'),
  ];
  for (const g of guesses) {
    if (fs.existsSync(path.join(g, STUB)) || fs.existsSync(path.join(g, 'versions'))) return g;
  }
  return null;
}

function cmpVersion(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// 2) 在根目录下定位真正可运行的 Electron 主程序
function resolveBinary(root) {
  const vDir = path.join(root, 'versions');
  if (fs.existsSync(vDir)) {
    const versions = fs.readdirSync(vDir)
      .filter((d) => fs.existsSync(path.join(vDir, d, APP)))
      .sort(cmpVersion);
    if (versions.length) {
      const version = versions[versions.length - 1];
      return { binary: path.join(vDir, version, APP), version, names: [APP], layout: '版本化目录' };
    }
  }
  const flat = path.join(root, STUB);
  if (fs.existsSync(flat)) {
    // 扁平安装：主程序本身即 Electron 主体
    const size = fs.statSync(flat).size;
    if (size > 50 * 1024 * 1024) {
      return { binary: flat, version: readAppVersion(root), names: [STUB], layout: '扁平' };
    }
    // 启动桩（小体积）但仍需直连，退而用它
    return { binary: flat, version: readAppVersion(root), names: [STUB], layout: '启动桩' };
  }
  return null;
}

function readAppVersion(root) {
  for (const p of [
    path.join(root, 'resources', 'install-manifest.json'),
    path.join(root, 'versions', 'install-manifest.json'),
  ]) {
    const j = readJson(p);
    if (j && j.appVersion) return j.appVersion;
  }
  return '';
}

function main() {
  const root = findInstallRoot();
  if (!root) {
    log('[错误] 未找到 WorkBuddy 安装目录，可用环境变量 WBSWITCH_WORKBUDDY_BIN 手动指定主程序。');
    process.exit(1);
  }
  log('[1/3] WorkBuddy 安装目录: ' + root);

  const found = resolveBinary(root);
  if (!found) {
    log('[错误] 目录里没有可用的 WorkBuddy 主程序: ' + root);
    process.exit(1);
  }
  log('[2/3] 主程序: ' + found.binary);
  log('      布局: ' + found.layout + ' | 版本: ' + (found.version || '未知'));

  // 读取旧配置里的 cdp 设置，保持环境变量模式
  const old = readJson(TARGET_FILE) || {};
  const target = {
    schemaVersion: 1,
    clientType: 'official',
    profileId: PROFILE_ID,
    binary: found.binary.split(path.sep).join('/'),
    ...(found.version ? { version: found.version } : {}),
    lockVersion: false,
    processNames: found.names,
    targetHints: [],
    cdp: { mode: 'environment', port: CDP_PORT },
    capabilities: {},
  };

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(TARGET_FILE)) {
    const bak = TARGET_FILE + '.bak-before-fix';
    try { fs.copyFileSync(TARGET_FILE, bak); } catch {}
    log('[3/3] 旧配置已备份: ' + path.basename(bak));
  }
  fs.writeFileSync(TARGET_FILE, JSON.stringify(target, null, 2) + '\n', 'utf8');
  log('      新配置已写入: ' + TARGET_FILE);
  // 重新接管启动入口：WorkBuddy 升级可能还原图标与开机自启项
  try {
    require('./scripts/apply-launch-proxy.js');
  } catch (e) {
    log('[警告] 启动入口适配失败: ' + e.message);
  }
  log('');
  log('完成。点击 WorkBuddy 图标或开机自启都会先启动 WorkDaddy；');
  log('也可直接运行 Start-WorkDaddy.cmd 手动拉起。');
}

main();
