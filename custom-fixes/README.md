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

## 背景

WorkBuddy 5.13.1 将登录态文件从 `%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\` 迁移到 `~/.workbuddy/auth/`，且主程序改为 `versions\<版本>\WorkBuddy-app.exe`。这些脚本让 WorkDaddy 能自动适配。

## 网页面板补丁（daemon.js）

手机端控制面板需要改 `scripts/daemon.js` 三处（监听地址、`/m` 静态托管、`POST /api/panel/token` 口令换令牌），
细节见 `web-panel/README.md`。

`patched/daemon-1.6.1-webpanel.js` 是 **已打补丁的整份快照**（上游 1.6.1）。上游发新版后：

1. `git fetch upstream && git merge upstream/main`
2. 先对比差异：`diff scripts/daemon.js custom-fixes/patched/daemon-1.6.1-webpanel.js`
3. 上新版仍要以新版为基准打补丁；只有确认上游这段逻辑没变时，才整份替换该快照。
   整份替换会丢失上游在新版 daemon 里的其它改动，务必先 diff。

自检：启动后在电脑上 `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:47832/m/`，返回 `200` 即补丁生效。

## 同步上游更新的方式

```bash
git fetch upstream
git merge upstream/main      # 或 git rebase upstream/main
```

`custom-fixes/` 是新增目录，不会和上游文件冲突。合并后按需把脚本复制到安装目录即可。

## 当前安装目录位置

`D:\Program Files\WorkDaddy`（旧版备份：`D:\Program Files\WorkDaddy.old-20261214-0905`）
