# Cloudwarden Console

Cloudwarden 的账户与公共页面 Web 客户端。密码库本身继续由官方 Bitwarden 客户端负责。

## 开发

```bash
pnpm --dir web install
pnpm --dir web dev       # http://localhost:5173
pnpm --dir web test
pnpm --dir web build     # 输出 web/dist
```

本地后端默认 `http://127.0.0.1:8787`，Vite 已代理 `/api`、`/identity` 和 `/notifications`。如果 wrangler 跑在其他端口，可用 `VITE_API_BASE=http://127.0.0.1:<port>` 指向后端。

## 当前阶段

生产入口已切换到 Cloudwarden Console，采用顶栏横向导航 + 居中限宽内容：

- 我的账户：头像改色、显示名、邮箱修改（需要服务端配置邮件）、取消会话授权、清空密码库、删除账户；
- 安全：主密码、两步登录、设备、加密密钥（KDF）、API Key；
- 外观：明/暗/跟随系统主题、`zh-CN` / `en-US`；
- 紧急访问：信任联系人/授权给我、邀请、接受、确认、批准/拒绝、发起/处理恢复请求、移除；
- Send：只保留公开访问页（`/send/:id/:key`），不提供 Web 创建/管理；
- 登录、TOTP 2FA、注册收尾、官方 Hash 路由兼容。

明确不做：密码库 Web UI、会话超时/锁定、账户加密密钥轮换、新设备登录保护（暂缓）。

## 响应式

- `>=1024px`：单行顶栏，品牌 + 四项导航 + 语言/主题/账户菜单；
- `<1024px`：顶栏只保留品牌、语言、主题和菜单按钮；四项导航与账户信息收进全宽下拉；
- 整站由 body 滚动，只有顶栏 sticky；内容宽度按页面限制并居中；
- 锁定移动端缩放比例；输入框保持 16px，阻止双击误触。

## 目录

- `src/app`：路由、Provider
- `src/components/ui`：shadcn 风格基础组件
- `src/components/common`：头像、对话框、页面容器等业务无关组件
- `src/components/layout`：顶栏、移动下拉、公共布局、安全子导航
- `src/features`：按功能拆分的页面
- `src/lib`：i18n、theme、API、crypto、工具
- `src/locales`：语言资源

## 设计约束

- HashRouter，保持 `/#/...`；
- 不实现密码库、组织、计费、SSO；
- 所有用户可见文案进入 locale 文件；
- 组件不直接操作密钥或 fetch；统一经 `lib/api`、`lib/crypto`。
