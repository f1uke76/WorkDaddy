# 本地定制补丁（custom/workbuddy-5.13 分支）

本目录保存本机 WorkBuddy 5.13.1 环境下需要的适配脚本，独立于上游仓库，避免与 `git pull upstream main` 冲突。

## 文件说明

| 文件 | 用途 | 安装位置 |
|---|---|---|
| `fix-target.js` | 自动探测 WorkBuddy `versions\<版本>\WorkBuddy-app.exe` 并重写 `workbuddy-target.json` | `<WorkDaddy 安装目录>\fix-target.js` |
| `Fix-Target.cmd` | 双击运行上面脚本的入口 | `<WorkDaddy 安装目录>\Fix-Target.cmd` |
| `Launch-WorkDaddy.vbs` | 桌面图标/开机自启代理：先修正目标路径，再启动 WorkDaddy | `<WorkDaddy 安装目录>\Launch-WorkDaddy.vbs` |
| `Start-WorkDaddy.cmd` | 便携版启动入口（已加 fix-target 调用） | `<WorkDaddy 安装目录>\Start-WorkDaddy.cmd` |
| `apply-launch-proxy.js` | 修正桌面图标与开机自启项，让它们走代理脚本 | `<WorkDaddy 安装目录>\scripts\apply-launch-proxy.js` |
| `Enable-WebPanel.cmd` | 右键管理员运行：放行旁路服务 TCP **47833** 入站，让手机/Tailscale 访问网页控制台 | `<WorkDaddy 安装目录>\`（双击自动提权） |

## 背景

WorkBuddy 5.13.1 将登录态从 `%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\` 迁到 `~/.workbuddy/auth/`，且主程序改为 `versions\<版本>\WorkBuddy-app.exe`。`fix-target.js` 等脚本让 WorkDaddy 自动适配，与网页控制台无关。

## 网页控制台：已改为独立旁路服务（不再改 daemon）

**重要（2026-12-14 起）**：`scripts/daemon.js` 保持**上游原版，不打任何补丁**——不改监听地址、不加 `/m`、不加口令接口。
此前给 daemon 打的网页补丁会造成切号后 daemon 消失，已全部撤销；`patched/` 下的旧的 daemon diff 已废弃删除。

远程控制改由独立进程 `control-bridge`（见 `../web-panel/README.md` 与 `../control-bridge/`）完成：
它自己监听 `47833`，把鉴权后的指令**透传**给 daemon 原生 `127.0.0.1:47832` 的 API，切号仍由 daemon 原生执行。
好处：升级 WorkDaddy 覆盖 daemon.js 也不会影响网页控制台；daemon 的稳定性和上游完全一致。

## 同步上游更新的方式

```bash
git fetch upstream
git merge upstream/main      # 或 git rebase upstream/main
```

`custom-fixes/`、`control-bridge/`、`web-panel/`、`relay-agent/` 都是新增目录，不会和上游文件冲突。
合并后按需把文件复制到安装目录即可；daemon.js 无需任何补丁。

## 当前安装目录位置

`D:\Program Files\WorkDaddy`（旧版备份：`D:\Program Files\WorkDaddy.old-20261214-0905`；
打补丁版 daemon 备份：`D:\Program Files\WorkDaddy\scripts\daemon.js.bak-before-restore-default`）
