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

Phase 1：界面骨架、路由、主题、本地化和响应式布局。

- 官方兼容公共路由已占位：`/#/login`、`/#/finish-signup/`、`/#/verify-email`、`/#/send/:sendId/:key`、`/#/accept-emergency` 等。
- 设置页面已按官方路径占位。
- 登录/加密流程尚未接入，页面会显示阶段提示。
- 生产部署仍使用 `cloudwarden_clients` 的完整 Web Vault 作为回退；Console 完成关键流程后再切换。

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
