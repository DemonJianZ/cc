# 公司内部 Agent 平台设计规格

**日期**：2026-05-25  
**状态**：已审批，待实施  
**目标**：将 cc-haha 改造为支持全体员工使用的企业内部 AI 助手平台

---

## 1. 背景与目标

### 问题陈述

cc-haha 当前是单用户桌面工具：每位员工需自行申请 Anthropic API Key、独立配置环境，无统一认证、无用量管控、无审计能力，不具备企业级部署条件。

### 目标

- 员工用**飞书账号**一键登录，无需关心 API Key
- 公司**统一付费**，按部门/个人设置**月度配额**
- 每位员工的对话**严格隔离**，管理员可**合规审计**
- 支持 **50~500 人**规模，Windows 为主、macOS 兼顾
- 对 cc-haha 核心 Agent 逻辑**零侵入**

---

## 2. 系统架构（方案 B：Auth 网关 + 容器化实例）

### 2.1 整体拓扑

```
┌──────────────────────────────────────────────────────┐
│                员工终端 (Windows / macOS)              │
│                                                       │
│  ┌─────────────────────────────────────────────────┐ │
│  │           Tauri 桌面 App (cc-haha desktop)       │ │
│  │  飞书 OAuth 登录 (WebView) ──► JWT 存入 Keychain │ │
│  │  本地轻量任务 ──► 本地 cc-haha CLI 进程           │ │
│  │  重型 Agent 任务 ──► 远程容器 (WSS)              │ │
│  └─────────────────────────────────────────────────┘ │
└───────────────────────┬──────────────────────────────┘
                        │ HTTPS / WSS（公司内网 / VPN）
                        ▼
┌──────────────────────────────────────────────────────┐
│                  公司服务器（内网部署）                 │
│                                                       │
│  Auth & Management Gateway (Bun, :8080)               │
│  ├─ 飞书 OAuth 回调 → JWT 签发                        │
│  ├─ user_id → 容器路由                                │
│  ├─ 配额实时扣减（Redis）                              │
│  └─ Admin API                                        │
│                                                       │
│  PostgreSQL ── users / quota_plans / audit_logs       │
│  Redis      ── JWT 黑名单 / 配额计数器                 │
│                                                       │
│  容器编排 (Docker Compose / K8s)                       │
│  ├─ user-001: cc-haha 容器（running）                 │
│  ├─ user-002: cc-haha 容器（sleeping 💤）             │
│  └─ ...                                              │
│                                                       │
│  Admin Dashboard (Vite + React, :3000)               │
└──────────────────────┬───────────────────────────────┘
                       │
                       ▼
              Anthropic API（公司统一 Key）
```

### 2.2 架构决策依据

| 决策 | 选择 | 理由 |
|------|------|------|
| 编排方式 | Docker Compose（初期）→ K8s（扩容后） | 初期团队规模小，Compose 运维成本低；用户超 200 人再迁 K8s |
| Auth 服务语言 | Bun + TypeScript | 与主项目技术栈一致，团队无需学新语言 |
| 数据库 | PostgreSQL | 关系型数据满足用户/配额/审计场景，运维成熟 |
| 缓存 | Redis | 配额原子计数、JWT 黑名单，两者均需亚毫秒响应 |
| 管理后台 | 独立 Vite + React 应用 | 与主桌面端解耦，部署灵活，IT 管理员用浏览器即可 |

---

## 3. 飞书 OAuth 认证流程

### 3.1 登录时序

```
App                   Gateway              飞书开放平台
 │  ① 启动检查 JWT       │                      │
 │  ② 无效 → 显示登录页   │                      │
 │─ GET /auth/feishu/url ►│                      │
 │◄── 授权 URL ──────────│                      │
 │  ③ WebView 弹出飞书授权页 ─────────────────── ►│
 │                        │◄─ code + state ──── │
 │                        │─ 换 access_token ─── ►│
 │                        │◄─ user_access_token │
 │                        │  拉取员工信息         │
 │                        │  查/建用户记录        │
 │                        │  初始化配额           │
 │◄── 公司 JWT ───────────│                      │
 │  ④ 存入系统 Keychain    │                      │
 │  ⑤ 进入主工作区         │                      │
```

### 3.2 Token 管理

| 项目 | 值 | 说明 |
|------|-----|------|
| JWT 有效期 | 8 小时 | 覆盖一个完整工作日 |
| Refresh Token | 7 天 | App 后台静默续期，用户无感 |
| 本地存储 | 系统 Keychain | Tauri `@tauri-apps/plugin-keychain`，不落文件 |
| 黑名单机制 | Redis SET | 离职/封禁时立即生效，无需等 Token 过期 |

### 3.3 Gateway 认证接口

| 方法 | 路径 | 功能 |
|------|------|------|
| GET | `/auth/feishu/url` | 返回飞书授权跳转 URL（含 state nonce） |
| GET | `/auth/feishu/callback` | OAuth 回调，签发公司 JWT |
| POST | `/auth/refresh` | 用 Refresh Token 静默续期 |
| POST | `/auth/logout` | JWT 加入黑名单，清除本地存储 |

### 3.4 离职员工处理

HR 在飞书侧撤销账号后，Gateway 在下次验证 JWT 时主动校验飞书用户状态，检测到账号失效则：
1. 将该 JWT 加入 Redis 黑名单
2. 返回 401，App 清除本地 Token 并跳回登录页

全流程自动，无需 IT 手动干预。

---

## 4. 混合执行模型

### 4.1 路由判断规则（优先级从高到低）

**强制远程**（命中任一条件）：
- 消息含 `Agent` / `SubAgent` 工具调用
- 用户发送 `/agent` 命令
- 任务含 `WebSearch` 或 RAG 工具
- `run_in_background=true`

**强制本地**（命中任一条件）：
- 访问本机文件系统（`BashTool` 含 `~` / 绝对路径）
- 读写 `~/.claude/` 配置目录
- 运行纯本地 Bash 命令

**动态评估**（上述规则均未命中时）：
- 本地 cc-haha 进程内存 > 1.5 GB → 迁移远程
- 否则继续本地执行

### 4.2 远程容器连接

- App 携带 JWT 请求 Gateway，Gateway 查询容器状态
- **容器运行中**：直接返回 WSS 直连 URL（Gateway 不在数据通路上）
- **容器休眠中**：触发唤醒（约 1.5 秒），唤醒后返回 WSS URL
- 容器 **30 分钟无活动**后自动休眠，节省服务器资源

### 4.3 本地执行时 API Key 安全

本地 cc-haha 进程不持有长效 API Key。流程：
1. App 向 Gateway 请求 **TTL=1 小时的临时凭证**
2. Gateway 从密钥保险库取出 API Key，经 **TLS 传输 + AES-256-GCM 信封加密**传回 App 内存（双重保护）
3. Task 完成后内存清除，不落磁盘

---

## 5. 配额系统

### 5.1 数据模型

**`quota_plans`** — 套餐定义

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | UUID | 主键 |
| `name` | TEXT | 套餐名（基础版 / 标准版 / 高级版） |
| `monthly_token_limit` | BIGINT | 月度 Token 上限 |
| `daily_token_limit` | BIGINT | 日 Token 上限 |
| `max_agents_parallel` | INT | 最大并发 Agent 数 |
| `allow_heavy_models` | BOOLEAN | 是否允许使用 Opus 等重型模型 |

**`quota_usage`** — 用量记录

| 字段 | 类型 | 说明 |
|------|------|------|
| `user_id` | UUID | FK → users |
| `period` | DATE | 统计周期（按天） |
| `tokens_used` | BIGINT | 已用 Token 数 |
| `cost_usd` | NUMERIC(10,6) | 折算美元费用 |

### 5.2 实时扣减流程

```
API 调用完成（Anthropic 返回 usage 响应头）
     │
     ├─► Redis INCR quota:user:{id}:day   （原子操作，< 5ms）
     │   Redis INCR quota:user:{id}:month
     │
     ├─► 超出限额？→ 返回 429，App 显示"今日额度已用完，请联系管理员"
     │
     └─► 异步批量写入 PostgreSQL quota_usage（不在请求关键路径）
```

---

## 6. 审计与合规

### 6.1 `audit_logs` 数据模型

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | UUID | 主键 |
| `user_id` | UUID | FK → users |
| `session_id` | TEXT | cc-haha 会话 ID |
| `role` | ENUM | `user` / `assistant` |
| `content` | TEXT | **AES-256 加密存储** |
| `tokens_in` | INT | 输入 Token 数 |
| `tokens_out` | INT | 输出 Token 数 |
| `model` | TEXT | 使用的模型名 |
| `exec_mode` | ENUM | `local` / `remote` |
| `created_at` | TIMESTAMPTZ | 消息时间戳 |

### 6.2 加密策略

- 加密算法：AES-256-GCM，密钥存于服务器环境变量（不进数据库）
- 只有 `role=admin` 的用户在 Admin Dashboard 中可查看解密内容
- 普通员工无法访问他人或自己的审计记录（只能看到自己的会话历史，来自 cc-haha 本地存储）

---

## 7. 管理后台（Admin Dashboard）

### 7.1 核心页面

| 页面 | 功能 |
|------|------|
| **用户管理** | 查看员工列表，邀请新用户，从飞书批量导入，分配套餐，暂停/恢复账号 |
| **用量监控** | 实时费用总览，部门用量分布，超额预警（80% 自动邮件告警） |
| **审计日志** | 按用户 / 时间段 / 关键词检索对话记录，支持导出 CSV |
| **配额套餐** | 创建/编辑套餐，查看各套餐订阅人数 |
| **系统设置** | 飞书应用配置，Anthropic API Key 管理，容器资源上限 |

### 7.2 访问控制

- Admin Dashboard 部署在内网，不对公网暴露
- 登录同样走飞书 OAuth，但 Gateway 校验 `role=admin` 后才允许访问 `/api/admin/*`

---

## 8. 改动清单

### 8.1 新建代码（估算）

| 模块 | 新建文件 | 估算行数 |
|------|---------|---------|
| `gateway/` | Auth 路由、容器服务、配额服务、JWT 服务、DB 迁移 | ~2,000 行 |
| `admin/` | 管理后台 Vite + React 项目 | ~1,500 行 |
| Docker 配置 | `Dockerfile.gateway`、`Dockerfile.cchaha`、`docker-compose.yml` | ~150 行 |

### 8.2 改动现有文件

| 文件 | 改动内容 | 估算行数 |
|------|---------|---------|
| `desktop/src/pages/Login.tsx` | 新建登录页（飞书 OAuth 按钮 + WebView 处理） | +150 行 |
| `desktop/src/stores/authStore.ts` | 新建 JWT 管理 store | +100 行 |
| `desktop/src/App.tsx` | 启动时检查 JWT，路由到登录页或主界面 | +30 行 |
| `desktop/src/api/*.ts` | 所有请求统一注入 `Authorization` header | +20 行 |
| `desktop/src/components/TaskRouter.tsx` | 新建本地/远程路由判断组件 | +120 行 |
| `src/server/middleware/auth.ts` | 改为验证公司 JWT（替换现有 API Key 比对逻辑） | ±40 行 |
| `src/server/server.ts` | 容器模式下开启审计日志推送 | +60 行 |
| `src/services/api/client.ts` | Key 来源扩展：优先读 `CC_HAHA_API_KEY` 环境变量 | +15 行 |
| `bin/claude-haha` | 支持 `CC_HAHA_API_KEY` 环境变量注入 | +5 行 |

**cc-haha 核心 Agent 逻辑（`src/query.ts` 等）：零改动 ✅**

---

## 9. 三阶段交付计划

### Phase 1（2~3 周）— 飞书登录可用

**目标**：员工能用飞书账号登录桌面 App，不再需要自己配 API Key。

交付物：
- Gateway 服务（飞书 OAuth + JWT）
- 桌面端登录页 + authStore
- `docker-compose.yml`（Gateway + PostgreSQL + Redis）
- `src/server/middleware/auth.ts` 升级

**验收标准**：新员工安装 App → 点击"飞书登录" → 扫码授权 → 进入主界面，全程不接触 API Key。

### Phase 2（3~4 周）— 多用户隔离 + 配额

**目标**：每位员工有独立的 cc-haha 容器，公司配额统一管控。

交付物：
- 容器编排服务（启动/休眠/唤醒逻辑）
- 配额服务（Redis 计数 + PostgreSQL 持久化）
- 混合路由组件（本地 vs 远程判断）
- `Dockerfile.cchaha`

**验收标准**：50 位员工同时在线，彼此数据完全隔离；单个员工用量超日/月限额时收到 429 提示。

### Phase 3（2~3 周）— 管理后台 + 审计

**目标**：IT 管理员可管理用户、查看用量、审计对话。

交付物：
- Admin Dashboard（用户管理 + 用量监控 + 审计日志页）
- Gateway Admin API
- AES-256 审计日志加密

**验收标准**：管理员登录 Dashboard → 能查看任意员工的对话记录（解密展示）；能对超额用户发送告警邮件。

---

## 10. 风险与缓解

| 风险 | 严重度 | 缓解措施 |
|------|--------|---------|
| 飞书 OAuth 接口变更 | 中 | 封装为独立 `feishu.ts` service，接口变更只改一处 |
| 容器冷启动延迟影响体验 | 低 | 预热池：保持 N 个空闲容器随时可分配（N = 日活用户的 10%） |
| 单台服务器宕机 | 中 | Phase 2 完成后用 Docker Swarm / K8s 加副本，Phase 1 接受单点风险 |
| API Key 泄漏 | 高 | Key 只存服务器环境变量，本地只有 TTL=1h 临时凭证，容器无持久化 Key |
| 审计日志量过大 | 低 | 保留 90 天滚动删除策略，超期日志归档至对象存储 |
