# Cloudwarden 文档

本目录是 Cloudwarden 的设计与交付文档入口。文档与代码同仓库演进，**代码实现以文档中的验收标准为准**；协议细节以官方客户端实测结果为准。

## 阅读顺序

1. 项目概览与命令：[README.md](../README.md)
2. 总体架构：[architecture/overview.md](architecture/overview.md)
3. 数据模型：[architecture/data-model.md](architecture/data-model.md)
4. 协议兼容性：[architecture/protocol.md](architecture/protocol.md)
5. 关键决策：[adr/](adr/)
6. 阶段需求与验收：[requirements/](requirements/)
7. 后续改进计划（P0–P3，草案待审）：[improvements/](improvements/)
8. Cloudwarden Console 方案：[plans/cloudwarden-console.md](plans/cloudwarden-console.md)
9. Console 响应式与账户界面改造：[plans/console-responsive-redesign.md](plans/console-responsive-redesign.md)
10. 测试策略与 E2E：[testing/](testing/)
11. 部署与运维：[operations/](operations/)
12. 威胁模型：[security/threat-model.md](security/threat-model.md)

## 文档结构

| 目录 | 内容 | 变更规则 |
| --- | --- | --- |
| `architecture/` | 架构、数据模型、协议契约 | 随实现更新；破坏性变更需同步需求文档 |
| `adr/` | 架构决策记录（ADR） | **一旦接受不再修改**，新决策追加编号 |
| `requirements/` | M1–M4 的具体需求、接口、验收标准 | 需求变更需提交说明并更新验收用例 |
| `improvements/` | P0–P3 后续改进计划、API 对齐规范、验收与风险 | **审核通过后才进入编码**；字段/范围变更需记录 |
| `testing/` | 测试策略、E2E 手册 | 随测试基础设施更新 |
| `operations/` | 部署、回滚、备份、排障 | 随部署流程更新 |
| `plans/` | 方案、阶段拆分与验收标准 | 方案定稿后进入实现 |
| `security/` | 威胁模型、安全检查清单 | 随攻击面变化更新 |

## 状态

| 阶段 | 状态 | 文档 |
| --- | --- | --- |
| M0 脚手架 | ✅ 完成 | [ROADMAP.md](ROADMAP.md) |
| M1 身份与会话 | ✅ 完成 | [requirements/M1-identity.md](requirements/M1-identity.md) |
| M2 Vault 核心 | ✅ 完成 | [requirements/M2-vault.md](requirements/M2-vault.md) |
| M3 账户安全与 2FA | ✅ 完成 | [requirements/M3-account-security-2fa.md](requirements/M3-account-security-2fa.md) |
| M4 加固与发布 | ✅ 开发完成（部署待凭据） | [requirements/M4-hardening-release.md](requirements/M4-hardening-release.md) |
| P0 泛客户端兼容 | ✅ 代码完成（Desktop/移动端矩阵待环境） | [improvements/P0-compatibility.md](improvements/P0-compatibility.md) |
| P1 生产安全与运维 | ✅ 代码/脚本完成（远端部署待凭据） | [improvements/P1-production-security.md](improvements/P1-production-security.md) |
| P2 个人 Vault 体验 | ✅ 完成（邮件供应商为条件项） | [improvements/P2-personal-vault.md](improvements/P2-personal-vault.md) |
| P3 文件与轻协作 | ✅ 完成（通知降级；Send 邮件 OTP 未实现） | [improvements/P3-files-collaboration.md](improvements/P3-files-collaboration.md) |
| M5 Web Console | ✅ 生产入口（账户/安全/Send/紧急访问基础流程） | [plans/cloudwarden-console.md](plans/cloudwarden-console.md) |
| Console 响应式改造 | ✅ 已实现（新设备登录保护暂不做） | [plans/console-responsive-redesign.md](plans/console-responsive-redesign.md) |

## 写作规范

- 文档与代码注释统一使用中文；标识符、HTTP 字段、命令保持英文原样。
- 每个需求必须包含：背景、范围、接口契约、数据变更、验收标准、测试用例、风险。
- 验收标准必须可执行/可观察，禁止“实现登录功能”这类模糊描述。
- 重要技术取舍必须写 ADR，包含备选方案与代价。
- 官方 Bitwarden 客户端行为以 `docs/testing/e2e-bitwarden-cli.md` 记录的实测版本为准。
- `improvements/` 下的 P0–P3 已实现；P0 的 API 硬切换已同步 `architecture/protocol.md` 与 M1–M4 断言。环境受限项（真实桌面/移动端、远端部署、邮件供应商、WebSocket/DO）在对应文档中记录。
