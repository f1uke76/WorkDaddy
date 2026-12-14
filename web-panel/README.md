# 网页版账号面板（WorkDaddy）

手机浏览器控制 WorkDaddy 切换账号。两条通道，同一套界面代码，界面与本地面板一致。

> **架构原则（2026-12-14 起）**：不再修改 `scripts/daemon.js`。daemon 保持上游 1.6.1 原版，
> 只监听 `127.0.0.1:47832`。远程控制全部走**独立的旁路服务** `control-bridge`，
> 它只做"鉴权 + 转发"，把指令透传给 daemon 原生 API，切号最终仍由 daemon 自己执行。

| 通道 | 地址 | 说明 |
|---|---|---|
| 直连（主） | `http://<电脑IP>:47833/m/` | 旁路服务 `control-bridge` 托管页面并转发指令，实时、无中转 |
| 中转（备） | https://f1uke76.github.io/Relay-Station/wbs-panel/ | 不在同一网络时用，经 GitHub Issues 队列，延迟约 6~10 秒 |

> **中转页托管位置**：GitHub Pages，仓库 `f1uke76/Relay-Station` 的 `main` 分支，页面在 `wbs-panel/`。
> 线上唯一入口就是上面这个地址，仓库里没有第二个"旧面板"。页面底部固定显示
> `build 20261214 · 旁路架构 v1.0`，没有这行就是浏览器缓存（`Ctrl+Shift+R` 或换无痕窗口）。

## 直连通道：旁路服务 control-bridge

`control-bridge/control-bridge.js` 是独立 Node 进程，独立端口（默认 `47833`，`0.0.0.0`）：

- `GET /m/*`：从 `<WorkDaddy>\web\` 托管本目录的静态页面（同源，无 CORS 问题）
- `POST /bridge/token`：用面板口令换发 12 小时会话令牌（仅 loopback 可调，错 8 次锁 5 分钟）
- `GET /api/status`、`GET /api/accounts`、`POST /api/switch`：校验旁路令牌后，
  用 `.api-token` 里的 daemon 原生令牌，**原样透传**给 `127.0.0.1:47832` 的同名 API。
  daemon 令牌不出本机、不下发浏览器。
- daemon 不在时明确报 502，不做任何"补救"或自行实现切换逻辑。

口令来自 `%APPDATA%\WorkDaddy\web-panel.json` 的 `pin`（daemon 不读这个文件了，只有旁路服务读）。

启动：`control-bridge/start.vbs`（静默、脱离会话）。防火墙放行 47833 用 `custom-fixes/Enable-WebPanel.cmd`（管理员运行）。
**升级 WorkDaddy 不会影响旁路服务**——它不在 daemon 进程里，也不改任何 daemon 文件。

## 中转通道：relay-agent

`relay-agent/wbs-relay-agent.js` 跑在电脑上，轮询中转库 `f1uke76/Relay-Station`：

- 读状态：把账号列表写到 `wbs-panel/state.json`（手机号打码，不含令牌）
- 执行指令：open Issues 里标题 `WBS SWITCH <uid>` / `WBS STATUS`，执行后回评论并关闭
- 令牌：不落地，优先 `WBS_GH_TOKEN`，否则用 `git credential fill`
- 切号同样走 daemon 原生 `/api/switch`（读 `.api-token` 调 loopback），不碰 daemon 代码

## 部署清单（本机已验证）

| 源文件 | 安装位置 |
|---|---|
| `web-panel/index.html` `app.js` `app.css` `panel.css` | `<WorkDaddy>\web\`；同时部署到 Pages `wbs-panel/` |
| `control-bridge/control-bridge.js` | `<WorkDaddy>\control-bridge\` |
| `control-bridge/start.vbs` | `<WorkDaddy>\control-bridge-start.vbs` |
| `relay-agent/wbs-relay-agent.js` | `<WorkDaddy>\web-relay\` |
| `web-relay-start.vbs`（静默启动中转） | `<WorkDaddy>\` |
| `%APPDATA%\WorkDaddy\web-panel.json` | `{"pin":"<口令>"}`（`bindHost` 已弃用，保留无妨） |

daemon 由官方入口 `Start-WorkDaddy.cmd` / `Launch-WorkDaddy.vbs` 拉起，保持上游原版。

## 服务栈保活（为什么以前"面板又打不开了"）

以前 bridge / relay 只在 `Launch-WorkDaddy.vbs` 执行时才起来。如果 WorkBuddy 是开机自启或
直接双击打开的，WorkDaddy 启动链没跑，daemon 与 bridge 就都不存在，面板自然连不上。

现在由 `stack-supervisor.js` 统一保活，只做**外部观察 + 缺谁补谁**：

| 进程 | 探测方式 | 缺失时 |
|---|---|---|
| daemon / watchdog | TCP 127.0.0.1:47832 / 47932 | 两者都不在才拉起 `watchdog-start.vbs`（由上游 watchdog 自己 spawn 原版 daemon） |
| control-bridge | `GET 47833/bridge/health` | 拉起 `control-bridge-start.vbs` |
| relay agent | 进程命令行含 `wbs-relay-agent.js` | 拉起 `web-relay-start.vbs` |

- 自身单实例锁：回环 `47936`；巡检间隔 20 秒；日志 `%APPDATA%\WorkDaddy\stack-supervisor.log`
- 登录自启：计划任务 `WorkDaddy Stack`（`node.exe stack-supervisor.js`，用户级，不需要管理员）
- 手动拉起 / 诊断：双击 `Start-WorkDaddy-Stack.cmd`，会打印 47832 / 47833 的实时状态
- 卸载自启：`schtasks /delete /tn "WorkDaddy Stack" /f`

## 界面

账号卡片沿用面板的 `wbs-*` 样式（`panel.css` 取自 `inject.js` 的样式段），
切换沿用面板的两击确认（3 秒内再点生效）。
