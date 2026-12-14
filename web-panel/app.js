(function () {
  'use strict';

  // 中转库（备用通道）：Issues 指令队列 + Pages 状态文件
  var RELAY = {
    owner: 'f1uke76',
    repo: 'Relay-Station',
    branch: 'main',
    dir: 'wbs-panel',
    prefix: 'WBS '
  };

  var params = new URLSearchParams(location.search);
  var apiBase = params.get('api') || '';
  // 直连模式：页面由旁路服务 control-bridge 在 /m/ 托管，或 Pages 用 ?api= 指向旁路服务
  var isDirect = !!apiBase || location.port === '47832' || location.port === '47833' || /^\/m(\/|$)/.test(location.pathname);
  var isGitHub = /(^|\.)github\.io$/.test(location.hostname);

  var store = {
    get: function (k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  var TOKEN_KEY = 'wbs.token' + (apiBase ? '@' + apiBase : '');
  var PAT_KEY = 'wbs.pat';

  var els = {
    panel: document.getElementById('panel'),
    gate: document.getElementById('gate'),
    gateTitle: document.getElementById('gateTitle'),
    gateBody: document.getElementById('gateBody'),
    list: document.getElementById('list'),
    empty: document.getElementById('empty'),
    connState: document.getElementById('connState'),
    connText: document.getElementById('connText'),
    modeLabel: document.getElementById('modeLabel'),
    syncLabel: document.getElementById('syncLabel'),
    toast: document.getElementById('toast')
  };

  var state = { current: null, accounts: [], version: '', updated: 0, busy: false };
  var toastTimer = null;
  var refreshTimer = null;

  var SWITCH_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3l4 4-4 4"/><path d="M20 7H8"/><path d="M8 21l-4-4 4-4"/><path d="M4 17h12"/></svg>';

  function toast(msg, ms) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, ms || 2600);
  }

  function setConn(kind, text) {
    els.connState.className = 'web-state ' + (kind || '');
    els.connText.textContent = text;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function maskPhone(v) {
    var s = String(v || '');
    if (s.length < 7) return s;
    return s.slice(0, 3) + '****' + s.slice(-4);
  }

  function fmtExpire(ms) {
    if (!ms) return '-';
    var d = new Date(Number(ms));
    if (isNaN(d.getTime())) return '-';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function relTime(ms) {
    if (!ms) return '';
    var diff = Math.max(0, Date.now() - Number(ms));
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    return Math.floor(diff / 86400000) + ' 天前';
  }

  // ---------- 渲染（与面板账号卡片同一套类名） ----------

  function render() {
    els.list.innerHTML = '';
    var accounts = state.accounts || [];
    els.empty.hidden = accounts.length > 0;
    accounts.forEach(function (a) {
      var isCur = !!(state.current && a.uid === state.current.uid);
      var edition = a.type === 'personal' ? '个人版' : (a.enterpriseName || (a.type ? '企业' : ''));
      var idLabel = a.phone ? '手机' : (a.uin ? 'UIN' : '账号');
      var idValue = a.phone ? maskPhone(a.phone) : (a.uin || '-');
      var name = a.nickname || '(未命名)';
      var expiredBadge = a.authValid === false ? '<span class="wbs-badge wbs-auth-invalid">认证数据无效</span>' : '';
      var card = document.createElement('div');
      card.className = 'wbs-card' + (isCur ? ' cur' : '');
      card.setAttribute('data-uid', a.uid);
      card.innerHTML =
        '<div class="wbs-info">' +
          '<div class="wbs-row1">' +
            '<div class="wbs-name-group">' +
              '<button type="button" class="wbs-account-name"><span class="wbs-name">' + esc(name) + '</span></button>' +
              (edition ? '<span class="wbs-badge">' + esc(edition) + '</span>' : '') +
              expiredBadge +
            '</div>' +
            '<div class="wbs-ops"' + (isCur ? ' hidden' : '') + '>' +
              (a.authValid === false ? '' :
                '<button class="wbs-icon-btn wbs-acc-switch" type="button" title="切换" data-uid="' + esc(a.uid) + '" data-name="' + esc(name) + '">' + SWITCH_SVG + '</button>') +
            '</div>' +
          '</div>' +
          '<div class="wbs-meta wbs-secondary-row">' +
            '<div class="wbs-mi wbs-phone-cell"><span class="wbs-lbl">' + idLabel + '</span><span class="wbs-val">' + esc(idValue) + '</span></div>' +
            '<div class="wbs-mi wbs-token-cell"><span class="wbs-lbl">有效期至</span><span class="wbs-val">' + esc(fmtExpire(a.tokenExpiresAt)) + '</span></div>' +
          '</div>' +
        '</div>';
      els.list.appendChild(card);
    });

    els.list.querySelectorAll('.wbs-acc-switch').forEach(function (btn) {
      var armed = false;
      var timer = null;
      btn.addEventListener('click', function () {
        if (btn.disabled || state.busy) return;
        if (!armed) {
          armed = true;
          btn.classList.add('armed');
          toast('再次点击确认切换为「' + btn.dataset.name + '」');
          clearTimeout(timer);
          timer = setTimeout(function () { armed = false; btn.classList.remove('armed'); }, 3000);
          return;
        }
        clearTimeout(timer);
        armed = false;
        btn.classList.remove('armed');
        doSwitch(btn.dataset.uid, btn.dataset.name, btn);
      });
    });

    els.panel.hidden = false;
  }

  // ---------- 直连模式（旁路服务 control-bridge 托管 /m） ----------

  function getToken() { return store.get(TOKEN_KEY); }

  function apiCall(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'X-Bridge-Token': getToken() }, opts.headers || {});
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(apiBase + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; });
    });
  }

  function directRefresh() {
    return apiCall('/api/accounts').then(function (d) {
      if (!d || d.ok === false) throw new Error((d && d.error) || '读取账号失败');
      state.current = d.current || null;
      state.accounts = d.accounts || [];
      state.updated = Date.now();
      setConn('ok', '已连接');
      els.syncLabel.textContent = state.version ? 'v' + state.version : '';
      render();
      return apiCall('/api/status').then(function (s) {
        if (s && s.ok) {
          state.version = s.version || state.version;
          var online = !!(s.cdp && s.cdp.connected);
          setConn(online ? 'ok' : 'warn', online ? '已连接' : '客户端未连接');
        }
      }).catch(function () {});
    }).catch(function (e) {
      setConn('bad', '连接中断');
      throw e;
    });
  }

  function directSwitch(uid, name, btn) {
    state.busy = true;
    if (btn) { btn.disabled = true; btn.title = '切换中…'; }
    toast('正在切换到「' + name + '」…', 4000);
    return apiCall('/api/switch', { method: 'POST', body: { uid: uid, reload: true } }).then(function (r) {
      if (!r || r.ok === false) throw new Error((r && r.error) || '切换失败');
      var deadline = Date.now() + 25000;
      var attempt = function () {
        return apiCall('/api/accounts').then(function (d) {
          if (d && d.current && d.current.uid === uid) return d;
          if (Date.now() > deadline) throw new Error('timeout');
          return new Promise(function (res) { setTimeout(res, 1200); }).then(attempt);
        });
      };
      return attempt().then(function (d) {
        state.current = d.current;
        state.accounts = d.accounts || state.accounts;
        render();
        toast(r.restartRequired ? '已切换，需重启客户端生效' : '已切换到「' + name + '」');
      }, function () {
        toast('切换指令已发送，界面稍后刷新');
        setTimeout(directRefresh, 4000);
      });
    }).catch(function (e) {
      toast('切换失败：' + e.message, 3200);
      if (btn) { btn.disabled = false; btn.title = '切换'; }
    }).then(function () {
      state.busy = false;
    });
  }

  function showPinGate() {
    els.gate.hidden = false;
    els.gateTitle.textContent = '输入面板口令';
    els.gateBody.innerHTML =
      '<div class="web-field"><label>面板口令（与本机 web-panel.json 的 pin 一致）</label>' +
      '<input class="web-input" id="pinInput" type="password" inputmode="numeric" autocomplete="off" placeholder="面板口令"></div>' +
      '<button class="web-btn" id="pinBtn">连接</button>' +
      '<div class="web-hint" id="pinHint"></div>';
    var input = document.getElementById('pinInput');
    var btn = document.getElementById('pinBtn');
    var hint = document.getElementById('pinHint');
    var submit = function () {
      var pin = input.value.trim();
      if (!pin) { input.focus(); return; }
      btn.disabled = true;
      hint.textContent = '正在连接…';
      fetch(apiBase + '/bridge/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pin })
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (!d || !d.token) throw new Error((d && d.error) || '口令错误');
        store.set(TOKEN_KEY, d.token);
        state.version = d.version || '';
        els.gate.hidden = true;
        bootDirect();
      }).catch(function (e) {
        hint.textContent = e.message || '连接失败';
        btn.disabled = false;
      });
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    input.focus();
  }

  function bootDirect() {
    els.modeLabel.textContent = apiBase ? '内网穿透' : '局域网直连';
    directRefresh().catch(function (e) {
      store.del(TOKEN_KEY);
      showPinGate();
      setConn('warn', '待验证');
      if (e && e.message) toast(e.message, 2000);
    });
    clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      if (document.hidden || state.busy) return;
      if (!els.gate.hidden) return;
      directRefresh().catch(function () {});
    }, 15000);
  }

  // ---------- 中转模式（GitHub Pages） ----------

  function getPat() { return store.get(PAT_KEY); }

  function ghCall(path, opts) {
    opts = opts || {};
    var headers = Object.assign({
      'Authorization': 'Bearer ' + (opts.pat || getPat()),
      'Accept': 'application/vnd.github+json'
    }, opts.headers || {});
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch('https://api.github.com' + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return { message: 'HTTP ' + r.status }; });
    });
  }

  function relayStateUrl() {
    return 'https://raw.githubusercontent.com/' + RELAY.owner + '/' + RELAY.repo + '/' + RELAY.branch + '/' + RELAY.dir + '/state.json?t=' + Date.now();
  }

  function relayRefresh() {
    return fetch(relayStateUrl(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('状态文件未就绪（HTTP ' + r.status + '）');
      return r.json();
    }).then(function (d) {
      state.current = d.current || null;
      state.accounts = d.accounts || [];
      state.version = d.version || '';
      state.updated = d.updated || 0;
      var age = Date.now() - Number(state.updated || 0);
      var online = d.online !== false;
      setConn(online ? (age > 600000 ? 'warn' : 'ok') : 'bad', online ? '中转在线' : '电脑离线');
      els.syncLabel.textContent = state.updated ? '同步于 ' + relTime(state.updated) : '';
      render();
    }).catch(function (e) {
      setConn('bad', '中转无状态');
      throw e;
    });
  }

  function relayCommand(cmd) {
    return ghCall('/repos/' + RELAY.owner + '/' + RELAY.repo + '/issues', {
      method: 'POST',
      body: {
        title: RELAY.prefix + cmd,
        body: '来自手机网页控制台 · ' + new Date().toLocaleString('zh-CN')
      }
    }).then(function (d) {
      if (!d || !d.number) throw new Error((d && d.message) || '指令提交失败');
      return d.number;
    });
  }

  function relaySwitch(uid, name, btn) {
    state.busy = true;
    if (btn) { btn.disabled = true; btn.title = '切换中…'; }
    toast('指令已提交，等待电脑执行…', 4000);
    return relayCommand('SWITCH ' + uid).then(function (num) {
      var deadline = Date.now() + 120000;
      var attempt = function () {
        if (Date.now() > deadline) throw new Error('timeout');
        return fetch(relayStateUrl(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
          if (d && d.current && d.current.uid === uid) return d;
          return new Promise(function (res) { setTimeout(res, 3000); }).then(attempt);
        });
      };
      return attempt().then(function (d) {
        state.current = d.current;
        state.accounts = d.accounts || state.accounts;
        state.updated = d.updated || Date.now();
        render();
        els.syncLabel.textContent = '同步于 ' + relTime(state.updated);
        toast('已切换到「' + name + '」');
      });
    }).catch(function (e) {
      toast(e.message === 'timeout' ? '电脑未响应（指令已提交但状态未更新），请确认中转守护进程在线' : '切换失败：' + e.message, 3600);
      if (btn) { btn.disabled = false; btn.title = '切换'; }
    }).then(function () {
      state.busy = false;
    });
  }

  function maskPat(s) {
    s = String(s || '');
    if (s.length <= 12) return '(长度 ' + s.length + ')';
    return '长度 ' + s.length + '，' + s.slice(0, 15) + '…' + s.slice(-4);
  }

  function showPatGate() {
    els.gate.hidden = false;
    els.gateTitle.textContent = '连接 GitHub';
    els.gateBody.innerHTML =
      '<div class="web-field"><label>Fine-grained PAT（仅 Relay-Station：Issues + Contents 读写）</label>' +
      '<input class="web-input" id="patInput" type="password" autocomplete="off" placeholder="github_pat_…"></div>' +
      '<div class="web-row"><button class="web-btn" id="patBtn">保存并连接</button>' +
      '<button class="web-btn ghost" id="patClear">清空重填</button>' +
      '<a class="web-btn ghost" style="display:flex;align-items:center;justify-content:center;text-decoration:none" href="https://github.com/login?return_to=%2Ff1uke76%2FRemoteDL%2Fblob%2Fmain%2Fpat.md" target="_blank" rel="noopener">获取令牌</a></div>' +
      '<div class="web-hint" id="patHint"></div>';
    var input = document.getElementById('patInput');
    var btn = document.getElementById('patBtn');
    var clear = document.getElementById('patClear');
    var hint = document.getElementById('patHint');
    // 不再自动带入旧令牌：手机上容易误把上次存的错误 PAT 当成新填的提交
    var saved = getPat();
    if (saved) hint.textContent = '上次保存的令牌：' + maskPat(saved) + '（如需更换请清空后重新粘贴）';
    clear.addEventListener('click', function () {
      store.del(PAT_KEY);
      input.value = '';
      hint.textContent = '已清空，请粘贴新的令牌';
      input.focus();
    });
    var submit = function () {
      var pat = input.value.trim();
      if (!pat) { hint.textContent = '请先粘贴令牌'; input.focus(); return; }
      btn.disabled = true;
      hint.textContent = '正在验证…';
      ghCall('/user', { pat: pat }).then(function (u) {
        if (!u || !u.login) throw new Error((u && u.message) || '令牌无效');
        store.set(PAT_KEY, pat);
        hint.textContent = '已连接：' + u.login;
        els.gate.hidden = true;
        bootRelay();
      }).catch(function (e) {
        hint.textContent = (e.message || '验证失败') + '（本次填入：' + maskPat(pat) + '）';
        btn.disabled = false;
      });
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
  }

  function bootRelay() {
    els.modeLabel.textContent = 'GitHub 中转';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'web-mini-btn';
    btn.textContent = '刷新';
    btn.addEventListener('click', function () {
      btn.disabled = true;
      toast('已请求刷新，约 10 秒后更新');
      relayCommand('REFRESH').catch(function (e) { toast('刷新失败：' + e.message); })
        .then(function () {
          setTimeout(function () {
            if (getPat()) relayRefresh().catch(function () {});
            btn.disabled = false;
          }, 9000);
        });
    });
    if (!els.syncLabel.parentNode.querySelector('.web-mini-btn')) {
      els.syncLabel.parentNode.appendChild(btn);
    }
    relayRefresh().then(function () {
      // 状态过期时主动让电脑侧回写一次；10 分钟内只触发一次，避免刷出大量 issue。
      var lastAuto = Number(store.get('wbs.autoRefreshAt') || 0);
      if (state.updated && Date.now() - state.updated > 180000 && Date.now() - lastAuto > 600000) {
        store.set('wbs.autoRefreshAt', String(Date.now()));
        relayCommand('REFRESH').catch(function () {});
      }
    }).catch(function (e) {
      toast(e.message || '读取状态失败', 3000);
      setConn('warn', '等待状态');
    });
    clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      if (document.hidden || state.busy) return;
      relayRefresh().catch(function () {});
    }, 10000);
  }

  // ---------- 启动 ----------

  function doSwitch(uid, name, btn) {
    return isDirect ? directSwitch(uid, name, btn) : relaySwitch(uid, name, btn);
  }

  if (isDirect) {
    els.syncLabel.textContent = '';
    if (getToken()) bootDirect(); else showPinGate();
  } else if (isGitHub) {
    if (getPat()) bootRelay(); else { showPatGate(); setConn('warn', '未连接'); }
  } else {
    showPatGate();
    setConn('warn', '未连接');
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    if (isDirect && getToken()) directRefresh().catch(function () {});
    if (!isDirect && getPat()) relayRefresh().catch(function () {});
  });
})();
