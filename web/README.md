# Cloudwarden Console

Cloudwarden 的账户与公共页面 Web 客户端。密码库本身继续由官方 Bitwarden 客户端负责。

## 开发

```bash
pnpm --dir web install
pnpm --dir web dev       # http://localhost:5173
pnpm --dir web test
pnpm --dir web build     # 输出 web/dist
```

本地后端默认 `http://127.0.0.1:8787`，Vite 已代理 `/api`、`/identity` 和 `/notifications`。

## 当前阶段

生产入口已切换到 Cloudwarden Console。

- 登录、TOTP 2FA、注册收尾、密码/KDF、设备、API Key、删除账户
- 文本/文件 Send，使用 Bitwarden 兼容 Send 加密
- 紧急访问列表、邀请、接受
- 明暗/跟随系统主题，`zh-CN` / `en-US`
- 官方 Hash 路由兼容
- 本地 Playwright E2E：`pnpm e2e`

后端尚未实现的邮箱验证/修改、安全密钥、会话超时等页面会显式提示或隐藏。

## 目录

- `src/app`：路由、Provider
- `src/components/ui`：shadcn 风格基础组件
- `src/components/layout`：公共/应用布局
- `src/features`：按功能拆分的页面与后续业务组件
- `src/lib`：i18n、theme、工具
- `src/locales`：语言资源

## 设计约束

- HashRouter，保持 `/#/...`；
- 不实现密码库、组织、计费、SSO；
- 所有用户可见文案进入 locale 文件；
- 组件不直接操作密钥或 fetch；后续统一经 `lib/api`、`lib/crypto`。
