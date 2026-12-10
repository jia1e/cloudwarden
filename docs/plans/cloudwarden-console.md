# Cloudwarden Console 方案与实现阶段

- 状态：已切换生产入口（主要账户/安全/Send 流程已实现）
- 日期：2026-12-08
- 目标：用 React 实现 Cloudwarden 自有 Web 控制台，替代完整 Bitwarden Web Vault
- 技术栈：React + Vite + TypeScript + Tailwind CSS + shadcn/ui + React Router

> 后续布局与账户界面调整见 [console-responsive-redesign.md](console-responsive-redesign.md)；本方案中“窄屏抽屉/侧栏”和“会话超时/锁定”的响应式描述已被替代。

---

## 1. 背景与定位

当前 Cloudwarden 的 Web 入口依赖 `cloudwarden_clients` 构建的 Bitwarden Web Vault。
完整 Web Vault 体量大、品牌和路由跟随上游、维护成本高，但实际需要浏览器承载的功能主要是：

- 注册收尾、邮箱验证等公共落地页；
- 账户与安全设置；
- Send 接收；
- 紧急访问；
- 简单的账户入口和错误页。

密码库本身继续由官方客户端（桌面端、移动端、浏览器扩展、CLI）负责。

> Cloudwarden Console 是一个“账户与公共页面 Web 客户端”，不是密码库 Web 客户端。

### 明确不做

- 密码条目列表、编辑、文件夹、附件管理；
- 组织、集合、团队、计费、订阅；
- SSO/OIDC 登录；
- 管理员控制台；
- 浏览器自动填充；
- 密码库搜索、导入导出 UI；
- 完整 Bitwarden Web Vault 的所有页面。

以上能力继续由官方客户端提供，或不在本项目范围。

---

## 2. 核心设计决策

| 主题 | 决策 |
| --- | --- |
| 前端目录 | 前端工程放在仓库根目录 `web/` |
| 构建产物 | `web/dist/`，不提交仓库 |
| Static Assets | `wrangler.jsonc` 的 `assets.directory` 改为 `./web/dist` |
| 路由 | 使用 **HashRouter**，保持官方 `/#/...` 形式 |
| 官方兼容 | 保留官方邮件链接、Send 链接、紧急访问链接的路径和 query 参数 |
| UI | 简洁、低装饰、以表单和列表为主 |
| 组件 | shadcn/ui 组件 + 业务组件，按 feature 拆分 |
| 响应式 | 移动优先；窄屏侧栏改为 Sheet/Drawer；表格转卡片 |
| 主题 | 明/暗/跟随系统，CSS variable，持久化 |
| 本地化 | `i18next` + `react-i18next`，首批 `zh-CN`、`en-US` |
| 加密 | 浏览器端完成 Bitwarden 密钥派生和加密，服务端零知识 |
| 会话 | Access Token 仅内存；Refresh Token 优先 HttpOnly Cookie（BFF） |
| 部署 | 先与现有 Worker 同源部署；稳定后再移除官方 Web Vault |

### 2.1 为什么使用 Hash 路由

官方客户端和邮件会生成类似路径：

```text
https://cloudwarden.example.com/#/finish-signup/?email=...&token=...
https://cloudwarden.example.com/#/send/<sendId>/<key>
https://cloudwarden.example.com/#/accept-emergency?id=...&name=...&email=...&token=...
```

Hash 路由可以：

- 与官方 Web Vault 的链接格式保持一致；
- 避免静态资源服务器对深层路径做额外 rewrite；
- 兼容 Workers Static Assets 的 SPA fallback；
- 保持 query 参数解析行为一致。

同时提供 clean path 到 hash 的兼容重定向，例如：

```text
/login              -> /#/login
/finish-signup/...  -> /#/finish-signup/...
/send/...           -> /#/send/...
```

---

## 3. 目录结构

```text
web/
├── package.json
├── pnpm-lock.yaml
├── vite.config.ts
├── tsconfig.json
├── tailwind.config.ts
├── components.json              # shadcn/ui 配置
├── index.html                   # Vite 源入口
├── public/
│   ├── favicon.ico
│   └── logo.svg
└── src/
    ├── main.tsx
    ├── app/
    │   ├── App.tsx
    │   ├── router.tsx
    │   ├── providers.tsx
    │   └── guards.tsx
    ├── components/
    │   ├── ui/                  # shadcn 生成组件
    │   ├── layout/
    │   │   ├── AppShell.tsx
    │   │   ├── AuthLayout.tsx
    │   │   ├── PublicLayout.tsx
    │   │   ├── SidebarNav.tsx
    │   │   ├── MobileNav.tsx
    │   │   └── ThemeToggle.tsx
    │   └── common/
    │       ├── PageHeader.tsx
    │       ├── EmptyState.tsx
    │       ├── ErrorState.tsx
    │       ├── LoadingState.tsx
    │       ├── ConfirmDialog.tsx
    │       └── PasswordInput.tsx
    ├── features/
    │   ├── auth/
    │   │   ├── pages/
    │   │   ├── components/
    │   │   ├── hooks/
    │   │   └── crypto/
    │   ├── account/
    │   │   ├── profile/
    │   │   ├── password/
    │   │   ├── kdf/
    │   │   ├── email/
    │   │   ├── two-factor/
    │   │   ├── devices/
    │   │   ├── api-key/
    │   │   └── danger-zone/
    │   ├── sends/
    │   ├── emergency-access/
    │   └── public/
    │       ├── finish-signup/
    │       ├── verify-email/
    │       └── not-found/
    ├── lib/
    │   ├── api/                 # fetch 封装、错误归一化
    │   ├── auth/                # token、会话、刷新
    │   ├── crypto/              # Bitwarden SDK 适配层
    │   ├── i18n/
    │   ├── theme/
    │   └── utils/
    ├── locales/
    │   ├── zh-CN/
    │   │   ├── common.json
    │   │   ├── auth.json
    │   │   ├── settings.json
    │   │   └── errors.json
    │   └── en-US/
    └── styles/
        └── globals.css
```

### 3.1 目录约束

- `components/ui/` 只放 shadcn 组件，不写业务逻辑；
- `features/*/components` 放业务组件；
- 页面不直接发请求，统一走 `lib/api` 或 feature hooks；
- 加密调用只经过 `lib/crypto`，禁止页面直接操作密钥；
- 所有用户可见文案进入 `locales`；
- 禁止在组件内硬编码颜色，统一使用 Tailwind/CSS variable。

---

## 4. 路由契约

> 以官方 Web Vault 的路由和客户端实际生成的链接为准。完整路由表在实现前补齐，以下为首批必须兼容的路由。

### 4.1 公共路由

| 路由 | 用途 | 参数 |
| --- | --- | --- |
| `/#/` | 入口；已登录跳设置，未登录跳登录 | - |
| `/#/login` | 登录 | - |
| `/#/two-factor` | 登录 2FA 验证 | 官方路径 |
| `/#/login-with-device` | 设备登录请求 | 可选 |
| `/#/finish-signup/` | 注册收尾 | `email`、`token`、`fromEmail` |
| `/#/verify-email` | 邮箱验证 | `userId`、`token` |
| `/#/signup-link-expired` | 注册链接失效 | - |
| `/#/password-hint` | 请求密码提示 | - |
| `/#/recover-2fa` | 2FA 恢复 | - |
| `/#/recover-delete` | 删除账户恢复 | `userId`、`token` |
| `/#/verify-recover-delete` | 删除账户恢复验证 | `userId`、`token` |
| `/#/accept-emergency` | 接受紧急访问邀请 | `id`、`name`、`email`、`token` |
| `/#/send/:sendId/:key` | Send 接收（新格式） | 路径参数 |
| `/#/send/:sendId` | Send 接收（旧格式兼容） | 路径参数 |
| `/#/404` | 未知页面 | - |

### 4.2 登录后设置路由

设置页不是客户端跳转契约，路径可以简化；但尽量沿用官方命名，减少未来兼容成本。

| 路由 | 用途 | 说明 |
| --- | --- | --- |
| `/#/settings/account` | 账户概览/个人资料 | 官方页面 |
| `/#/settings/security` | 安全概览（官方默认重定向到 session-timeout） | 官方路径 |
| `/#/settings/security/password` | 修改主密码 | 官方路径 |
| `/#/settings/security/two-factor` | 2FA 设置 | 官方路径 |
| `/#/settings/security/device-management` | 设备管理 | 官方路径 |
| `/#/settings/security/session-timeout` | 会话超时（如果后端支持） | 官方路径 |
| `/#/settings/security/security-keys` | 安全密钥 | 当前后端未实现，隐藏 |
| `/#/settings/appearance` | 主题/语言 | 官方路径；可扩展 |
| `/#/settings/emergency-access` | 紧急访问列表 | 官方路径 |
| `/#/settings/emergency-access/:id` | 紧急访问详情 | 官方路径 |
| `/#/sends` | Send 管理列表 | 官方路径 |
| `/#/sends/:id` | Send 详情/编辑 | 内部路由，可改为对话框 |

> `settings/account/profile`、`settings/email`、`settings/api-key` 不是首批对外兼容契约，建议作为 `settings/account` 的页内分区或内部子路由，不要求与官方完全一致。

### 4.3 兼容性优先级

- **必须完全一致**：注册收尾、邮箱验证、Send 接收、紧急访问邀请、登录相关公共路由及 query 参数；
- **尽量一致**：设置路由；
- **无需兼容**：密码库、组织、计费、SSO、管理员页面。

### 4.4 路由规则

1. 官方使用 Hash 路由，新应用必须接受 `/#/...`。
2. 保留官方 query 参数名称，不改写、不丢失。
3. 官方路径末尾的 `/` 允许可选；例如 `finish-signup/` 和 `finish-signup` 均可。
4. 未实现的路由返回明确的“请使用客户端”页面，不返回白屏。
5. 未登录访问设置路由时跳转 `/#/login`，并保留 `returnTo`。
6. 客户端可能打开 `/`、`/login` 等 clean path；应用入口负责重定向到 hash 路由。
7. 不实现 `/vault`、`/organizations`、`/billing`、`/sm-landing` 等密码库/组织路由。

---

## 5. UI 与交互规范

### 5.1 视觉风格

- 简洁、克制，避免营销页式大图和复杂动效；
- 以表单、列表、卡片为主；
- 页面最大宽度约 `960px`，设置页可采用侧栏 + 内容区；
- 统一 spacing、radius、border、shadow token；
- 按钮层级固定：primary / secondary / outline / ghost / destructive；
- 错误、空状态、加载状态必须有统一组件。

### 5.2 响应式

断点使用 Tailwind 默认：

```text
sm: 640px
md: 768px
lg: 1024px
xl: 1280px
```

规则：

- `< md`：单列、底部/抽屉导航；
- `md`：内容区单列，侧栏可折叠；
- `lg+`：左侧设置导航 + 右侧内容；
- 表格在窄屏切换为卡片列表；
- 表单按钮在窄屏全宽；
- 触摸目标不小于 44px；
- 不依赖 hover 才能完成操作。

### 5.3 主题

使用 CSS variables + class 策略：

```text
html.light
html.dark
```

要求：

- 支持 light / dark / system；
- 首屏内联脚本读取主题，避免闪烁；
- 主题保存在 localStorage，key 统一；
- shadcn 组件全部使用语义变量；
- 图表、状态色同时检查明暗对比度。

### 5.4 本地化

- 首批语言：`zh-CN`、`en-US`；
- 语言检测顺序：用户偏好 > localStorage > 浏览器；
- 设置页可切换语言并保存；
- 日期/数字使用 `Intl`；
- 后端错误码映射到本地化文案，未知错误保留原始 code；
- 禁止在 JSX 中直接拼接中英文；
- 提供 `i18n:check` 脚本检查缺失 key 和未使用 key。

---

## 6. 功能模块拆分

### 6.1 公共模块

- PublicLayout：品牌、语言切换、主题切换；
- FinishSignupPage；
- VerifyEmailPage；
- SendAccessPage；
- AcceptEmergencyPage；
- NotFoundPage / UnsupportedPage。

### 6.2 认证模块

- 登录表单；
- Prelogin 获取 KDF；
- 主密码派生；
- 2FA 验证；
- 新设备验证；
- Refresh Token；
- 登出；
- 登录态路由保护；
- Session expired 处理。

### 6.3 账户设置

- 账户概览；
- 姓名、头像；
- 修改邮箱；
- 修改主密码；
- 修改 KDF；
- 密码提示；
- API Key 查看/轮换；
- 设备列表；
- 删除账户；
- 安全设置入口。

### 6.4 2FA

- TOTP 设置/验证/关闭；
- 恢复代码查看；
- 邮箱 2FA：当前后端禁用，UI 隐藏；
- 安全密钥/WebAuthn：当前未实现，UI 隐藏。

### 6.5 Send

- 接收页：密码输入、文本查看、文件下载；
- 管理页：列表、创建、编辑、删除；
- 过期/已删除状态；
- 文件大小、过期时间、访问次数展示；
- 分享链接复制。

### 6.6 紧急访问

- 信任联系人列表；
- 受邀列表；
- 邀请、重发、接受、拒绝；
- 等待期设置；
- 请求访问、批准、拒绝；
- 接管/查看入口；
- 明确提示“密码库内容由客户端处理”。

### 6.7 外观设置

- 主题；
- 语言；
- 可选：时间格式、日期格式。

---

## 7. 认证与加密设计

### 7.1 原则

- 主密码永不发送到服务端；
- 所有 KDF、密钥派生、加解密在浏览器完成；
- 服务端只接收 master password hash、加密后的 key/private key 等派生材料；
- 不使用服务端代理解密；
- 不复用官方 Web Vault 的 DOM 或 Angular 代码。

### 7.2 使用 Bitwarden SDK

优先使用官方 SDK/协议实现，不自行重写：

- PBKDF2；
- Argon2id（WASM）；
- HKDF；
- AES-CBC/CTR；
- RSA-OAEP；
- EncString 编解码；
- 登录、注册收尾、修改密码、KDF、Send、紧急访问所需密钥流程。

实现前必须做一次 **crypto spike**：

- 用 CLI/官方 Web Vault 注册的账号登录；
- 解密 profile key；
- 修改主密码后客户端仍能登录；
- 修改 KDF 后客户端仍能登录；
- Send 接收可解密；
- 至少覆盖 PBKDF2 和 Argon2id 两类账号。

### 7.3 会话

推荐：

```text
Access Token  -> 内存
Refresh Token -> HttpOnly; Secure; SameSite=Lax Cookie
CSRF          -> SameSite + 自定义 header / origin 校验
```

如果暂时不做 BFF：

- 不把 refresh token 放入 localStorage；
- 页面刷新后重新登录；
- 明确记录为 Phase 2 临时限制。

### 7.4 安全要求

- CSP：禁止 `unsafe-eval`，限制脚本源；
- 禁止第三方分析脚本；
- 表单自动完成属性正确设置；
- 主密码字段不写入日志、不进入 URL；
- 所有 API 错误不渲染 HTML；
- 链接跳转校验 origin；
- 剪贴板复制显式提示；
- 退出登录清理内存 token 和敏感状态；
- 写操作统一确认，尤其是删除账户、关闭 2FA、删除 Send。

---

## 8. 后端 API 对应

| 前端模块 | 主要 API |
| --- | --- |
| 登录 | `POST /identity/connect/token` |
| Prelogin | `POST /identity/accounts/prelogin` |
| 注册收尾 | `POST /identity/accounts/register/finish` |
| 注册验证邮件 | `POST /identity/accounts/register/send-verification-email` |
| 验证链接点击 | `POST /identity/accounts/register/verification-email-clicked` |
| 邮箱验证 token | `POST /api/accounts/verify-email-token` |
| Profile | `GET/PUT /api/accounts/profile` |
| 密码/KDF | `/api/accounts/password`、`/api/accounts/kdf` |
| 邮箱 | `/api/accounts/email-token`、`/api/accounts/email` |
| 2FA | `/api/two-factor/*` |
| 设备 | `/api/devices/*` |
| API Key | `/api/accounts/api-key`、`/api/accounts/rotate-api-key` |
| 删除账户 | `/api/accounts/delete` |
| Send | `/api/sends/*` |
| 紧急访问 | `/api/emergency-access/*` |
| 配置 | `/api/config` |

实现前逐项核对请求/响应字段，不假设官方 Web Vault 的所有字段都存在。

---

## 9. 实现阶段

### Phase 0：方案与契约（本文档）

**交付**

- 本文档；
- 官方路由/query 参数清单；
- API 字段清单；
- crypto spike 结论；
- 设计 token 和组件清单。

**验收**

- 路由表覆盖注册、邮箱验证、Send、紧急访问、设置；
- 明确不实现的模块；
- 明确 crypto SDK 选型。

---

### Phase 1：前端骨架与设计系统

**交付**

- `web/` Vite + React + TypeScript 工程；
- Tailwind + shadcn/ui；
- HashRouter；
- AppShell / AuthLayout / PublicLayout；
- 响应式导航；
- light/dark/system；
- zh-CN/en-US；
- 错误页、加载页、空状态；
- Vitest + React Testing Library；
- `.gitignore` 忽略 `web/dist`、`web/node_modules`。

**验收**

- 移动端/桌面端布局正常；
- 刷新后主题保持；
- 切换语言后页面文案更新；
- 直接打开 `/#/settings/account` 不白屏；
- 根路径重定向正确；
- `pnpm --dir web build` 产出 `web/dist`。

---

### Phase 2：认证与注册收尾

**交付**

- 登录页；
- Prelogin + KDF；
- 2FA 登录；
- Refresh Token；
- 登录态保护；
- `finish-signup`；
- `verify-email`；
- `signup-link-expired`；
- Session/Token 刷新处理。

**验收**

- PBKDF2 账号可登录；
- Argon2id 账号可登录；
- 2FA 账号可完成验证；
- 客户端注册后邮件链接可完成注册；
- 刷新页面后会话行为符合设计；
- 错误密码/过期 token 有本地化提示；
- 与官方客户端共用账号无冲突。

---

### Phase 3：账户与安全设置

**交付**

- 账户概览；
- 个人资料；
- 修改邮箱；
- 修改主密码；
- 修改 KDF；
- 密码提示；
- API Key；
- 设备管理；
- 删除账户；
- TOTP 2FA、恢复代码；
- 未实现能力隐藏/禁用。

**验收**

- 修改主密码后官方客户端仍可登录；
- 修改 KDF 后官方客户端仍可登录；
- 邮箱变更流程完成；
- 删除账户有二次确认并撤销会话；
- 2FA 开关状态与后端一致；
- 设备列表与客户端登录记录一致；
- 所有敏感操作日志不包含密码/密钥。

---

### Phase 4：Send

**交付**

- Send 接收页；
- 文本 Send；
- 文件 Send；
- 密码保护；
- 过期/删除状态；
- Send 列表、创建、编辑、删除；
- 分享链接复制。

**验收**

- 客户端创建的 Send 可在 Console 打开；
- Console 创建的 Send 可在客户端管理；
- 密码错误有明确提示；
- 文件下载文件名/大小正确；
- 过期链接返回正确状态；
- 无 key 的旧链接兼容处理。

---

### Phase 5：紧急访问

**交付**

- 邀请/接受；
- 信任联系人/受邀列表；
- 等待期设置；
- 请求/批准/拒绝；
- 接管/查看入口；
- 邮件链接落地页。

**验收**

- 邀请邮件链接可打开并完成接受；
- 未登录用户先登录再回到邀请页；
- 等待期、批准、拒绝状态正确；
- 接管入口不尝试在浏览器展示密码库；
- 敏感操作有确认提示。

---

### Phase 6：加固、测试与切换

**交付**

- Playwright E2E；
- a11y 检查；
- 路由契约测试；
- i18n 缺失检查；
- 主题/响应式回归；
- CSP/安全头；
- CI 构建与部署；
- 从官方 Web Vault 切换到 Console；
- 文档更新。

**验收**

- 所有 Phase 2–5 关键路径 E2E 通过；
- 移动端 375px、桌面端 1440px 无溢出；
- 键盘可完成登录和设置操作；
- 无未翻译 key；
- 无 console 严重错误；
- 切换后注册、Send、紧急访问链接正常；
- 保留官方 Web Vault 回滚路径，直到稳定。

---

## 10. 构建与部署改造（后续实施）

当前已切换为：

```jsonc
"assets": { "directory": "./web/dist" }
```

计划：

```jsonc
"assets": {
  "directory": "./web/dist",
  "not_found_handling": "single-page-application",
  "run_worker_first": ["/api/*", "/identity/*", "/attachments/*", "/icons/*", "/notifications/*"]
}
```

计划：

1. `web/` 独立前端包；
2. `web/dist/` 由 Vite 构建，不提交；
3. CI 增加 `build-web` job；
4. deploy 下载/构建前端产物后再 `wrangler deploy`；
5. `web/dist` 不存在时，CI 先生成占位 `index.html`；
6. 保留 `DEPLOY_WEB_VAULT` 之类的回退开关，直到 Console 稳定；
7. 最终移除对官方 Web Vault release 的依赖。

### 10.1 本地开发

```bash
pnpm --dir web install
pnpm --dir web dev
pnpm --dir web build
```

后端继续：

```bash
pnpm dev
```

Vite dev server 代理 `/api`、`/identity` 到本地 Worker。

---

## 11. 测试与质量

| 类型 | 范围 |
| --- | --- |
| 单元测试 | 表单校验、路由、i18n、主题、工具函数 |
| 组件测试 | 表单、对话框、错误状态、响应式关键组件 |
| Crypto 测试 | 固定向量、登录、改密、KDF、Send 解密 |
| API 契约测试 | 请求/响应字段与后端一致 |
| E2E | 登录、注册收尾、邮箱验证、设置、Send、紧急访问 |
| a11y | axe，键盘导航，焦点管理 |
| 视觉回归 | 375/768/1440 三档，明暗主题 |
| 路由回归 | 官方链接格式、query 参数、尾斜杠 |

---

## 12. 风险与待决策

### 风险

1. **Bitwarden 加密协议复杂**：登录、注册、改密、KDF、Send、紧急访问都依赖密钥流程。
2. **会话安全**：没有 BFF 时 refresh token 的浏览器存储存在权衡。
3. **协议漂移**：官方客户端升级可能改变请求字段。
4. **公共链接兼容**：Hash、query 参数、尾斜杠必须严格保持。
5. **紧急访问实现成本**：涉及 RSA 密钥和邮件邀请状态机。
6. **UI 范围膨胀**：容易逐步变成完整 Web Vault，需要坚持非目标。

### 待决策

- 使用哪个 Bitwarden SDK/协议包；
- 是否先实现 BFF/HttpOnly session；
- 修改主密码/KDF 是否进入 MVP；
- 紧急访问是否与 Send 同阶段；
- 是否保留官方 Web Vault 作为长期 fallback；
- 语言首批范围是否只做中英。

---

## 13. 切换标准

只有在以下条件全部满足后，才关闭官方 Web Vault：

```text
[ ] 注册 finish-signup 可用
[ ] 邮箱验证可用
[ ] 登录 + 2FA 可用
[ ] 修改主密码后客户端可登录
[ ] 修改 KDF 后客户端可登录
[ ] Send 接收可用
[ ] 紧急访问邀请/接受可用
[ ] 移动端布局通过
[ ] 明暗主题通过
[ ] i18n 无缺失 key
[ ] E2E 关键路径通过
[ ] 官方 Web Vault 回滚路径保留
```

---

## 14. 当前状态

- 本文档：**方案稿**
- 代码：**未开始**
- `web/`：React/Vite Console 已落地
- `wrangler.jsonc`：已指向 `./web/dist`
- 生产部署：直接构建 `web/` 并发布，不再下载 `cloudwarden_clients` release
- 已完成：登录、注册收尾、密码/KDF、2FA、设备、API Key、Send（文本/文件、兼容加密）、外观、紧急访问邀请/接受
- 待完善：邮箱验证/修改端点（后端邮件未实现）、紧急访问高级状态
