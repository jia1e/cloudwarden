# 客户端兼容性矩阵

> 目标：官方 Bitwarden 客户端。每次发布前更新；失败项必须记录或修复。

## 环境

| 项 | 值 |
| --- | --- |
| 服务端 | Cloudwarden（Workers + 本地 D1） |
| 协议基准 | `docs/architecture/protocol.md`（基于 CLI 2025.10.0 实测） |

## 矩阵

| 客户端 | 版本 | 平台 | 登录 | 同步 | 创建/编辑 | 删除 | 2FA | 结果 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bitwarden CLI | 2025.10.0 | macOS | ✅ | ✅ | ✅ | ✅ | ✅ | **通过**（M1–M3，详见 `e2e-log.md`） |
| Bitwarden Desktop | 待测 | — | — | — | — | — | — | 未验证 |
| Browser Extension | 待测 | — | — | — | — | — | — | 未验证 |
| Mobile (iOS/Android) | 待测 | — | — | — | — | — | — | 未验证 |

## 未验证项说明

桌面端/扩展/移动端需要 GUI 环境与自托管 HTTPS 域名；当前开发环境仅提供 CLI。发布前补测步骤：

1. 部署到 HTTPS 域名（或使用可信本地隧道）。
2. 客户端设置 self-hosted URL。
3. 账号登录 → 同步 → 创建/编辑/删除条目。
4. 记录版本、平台、结果与截图。

## 已知限制

- M1–M4 不支持组织/集合/附件/Sends/SSO/WebAuthn；相关客户端功能不可用。
- `/api/config.version` 暂上报 `2026.1.0`，M4 后根据目标客户端版本校准。
- Web Console 已通过 Workers Static Assets 托管；浏览器扩展和 Console 均可使用。
