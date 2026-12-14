# 网页版账号面板（WorkDaddy）

手机浏览器里控制 WorkDaddy 切换账号。两条通道，同一套界面代码：

| 通道 | 地址 | 说明 |
|---|---|---|
| 直连（主） | `http://<公网IP或DDNS>:47832/m/` 或局域网 `http://192.168.x.x:47832/m/` | daemon 自己托管页面，实时、无需中转 |
| 中转（备） | https://f1uke76.github.io/Relay-Station/wbs-panel/ | 不在同一网络时用，经 GitHub Issues 队列，延迟约 6~10 秒 |

## 直连通道：需要 daemon 侧的三处补丁

升级 WorkDaddy 会覆盖 `scripts/daemon.js`，升级后需要重新打补丁（`custom-fixes/` 里有脚本说明）。

1. 监听地址可配置：
   `const HOST = process.env.WBS_BIND_HOST || PANEL_CONFIG.bindHost || '127.0.0.1';`
   配置来自 `%APPDATA%\WorkDaddy\web-panel.json`：`{"bindHost":"0.0.0.0","pin":"8位口令"}`。
2. 静态托管 `/m`：从 `<安装目录>/web` 读文件（本目录文件复制到那里）。
3. `POST /api/panel/token`：用 `pin` 换 API 令牌；连续错 8 次锁 5 分钟；同源 Origin 放行；
   非 loopback 访问 `/api/status` 等公开路径时改为要求令牌。

## 中转通道：relay-agent

`relay-agent/wbs-relay-agent.js` 跑在电脑上，轮询中转库：

- 读状态：把账号列表写到 `Relay-Station/wbs-panel/state.json`（手机号打码，不含令牌）
- 执行指令：open Issues 里标题 `WBS SWITCH <uid>` / `WBS REFRESH`，执行后回评论并关闭
- 令牌：不落地，优先 `WBS_GH_TOKEN`，否则用 `git credential fill`

## 部署清单（本机已验证）

| 源文件 | 安装位置 |
|---|---|
| `web-panel/index.html` `app.js` `app.css` `panel.css` | `<WorkDaddy>\web\` |
| `relay-agent/wbs-relay-agent.js` | `<WorkDaddy>\web-relay\` |
| `web-relay-start.vbs`（静默启动中转，用自带 `scripts/runtime/node/node.exe`） | `<WorkDaddy>\` |
| `%APPDATA%\WorkDaddy\web-panel.json` | `{"bindHost":"0.0.0.0","pin":"<8位口令>"}` |

开机自启：`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 里 `WorkDaddy.WebRelay`
→ `wscript.exe "<WorkDaddy>\web-relay-start.vbs"`（与 `WorkBuddy.WorkBuddy` 自启项并存）。

外网直连还需在路由器把 TCP `47832` 映射到本机内网 IP；未映射时用中转通道。

## 界面

账号卡片沿用面板的 `wbs-*` 样式（`panel.css` 直接取自 `inject.js` 的样式段），
切换沿用面板的两击确认（3 秒内再点生效）。
