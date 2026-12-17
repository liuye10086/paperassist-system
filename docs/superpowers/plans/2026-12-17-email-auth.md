# PaperAssist 邮箱验证码登录实施计划与验收记录

> 2026-12-17　初次开发使用隔离库和模拟投递。后续按用户授权升级本机开发库、配置企业邮箱并进行真实收信和注册登录验收。未发布到生产。

**目标**　实施[已选总领方案](../specs/2026-12-17-email-auth-design.md)的 B01–B06 本地范围。每项先加入回归用例，确认因原行为失败，再编写实现、复测。

**架构**　FastAPI 同步路由与短事务保护账号，PostgreSQL 保存摘要及状态，SMTP 在事务外执行，React 共用统一登录与个人资料。Python、SQLAlchemy、Alembic、Pillow、TypeScript、Vitest、pytest。

## 实施范围

首轮开发仅使用本机专用测试库和模拟发信，不修改生产配置或付款逻辑。后续实测另见文末。默认 6 位数字，300 秒有效，60 秒重发，5 次错码，20 次/邮箱/北京时间自然日。会话 2592000 秒，空闲 86400 秒。同步中英文。每项按测试失败、实现、测试通过和审阅记录证据。

### 任务 1　B01/B03/B04 后端与迁移

- [x] 在 `backend/tests/auth/test_email_auth.py` 断言 `client.post('/api/v1/auth/register',headers=HEADERS,json={}).status_code == 410`。隔离运行 `python -m pytest tests/auth/test_email_auth.py -q`，先观察旧接口仍受理。
- [x] 加入 `backend/app/db/email_auth_schema.py`、`backend/alembic/versions/0102_email_auth.py`，同步元数据与 head。用户字段 `email_verified_at`、`auth_version`，密码可空。新表整合 任务 2、3 的元数据定义。历史待审转正、删除与审计同一事务。
- [x] 在 `backend/app/auth/email_routes.py` 实现下表协议。调整 `service.py`、`routes.py`、`passwords.py`、`config.py`、`permissions.py`、`middleware.py`、`backend/app/api/upload_limit.py`、`backend/app/core/errors.py`、`backend/app/api/admin.py`、`backend/app/main.py` 和 `backend/app/domain/admin_operations.py`。独立安全版本作废在途证明。
- [x] 运行 `python -m pytest tests/auth tests/api/test_account_deletion.py tests/api/test_account_deletion_sessions.py tests/integration/test_account_deletion_migration.py -q`。验收旧密码、验证码、跨用户、历史状态、会话、账户删除及 0101 升级。

### 共享接口

以下路径相对 `/api/v1`。JSON 字段均为 snake_case。除资料查询和编辑外使用 POST。验证码每次提交包含 `{request_id,code}`，错码 400，受限 429，图形挑战 403 `detail.code=captcha_required`，安全参数 `retry_after` 并返回 Retry-After。发码成功 202 `{request_id,retry_after}`，失败不得暴露账号是否存在。

| 路径 | 请求与响应 |
| --- | --- |
| `/auth/captcha` | `{email,purpose}` → `{captcha_id,image,audio}`，图像和音频均为 data URL |
| `/auth/email-code/request` | `{email,purpose,language,captcha_id?,captcha_answer?}`，purpose 取 login 或 reset，language 取 zh-CN 或 en |
| `/auth/email-code/login` | `{email,request_id,code,language?}` → 同原密码登录 |
| `/auth/password/reset-by-email` | `{email,request_id,code,new_password}` → 204 |
| `/auth/profile` | GET 返回 `{email,nickname,full_name,organization,has_password,email_verified,requires_binding}`，PATCH 只交 nickname,full_name,organization，返回同 GET |
| `/auth/activity` | `{}` → 204，真实交互节流 |
| `/auth/email-code/private` | 与公开发码同格式，可传 current_password。purpose 为 bind、set_password、change_password、change_old，均使用当前邮箱。change_old 必须另传 new_email，其他用途不接收新邮箱。bind 可用最近 10 分钟密码会话或重输原密码 |
| `/auth/email/verify` | bind 的 `{request_id,code}` → 204，刷新本人资料 |
| `/auth/password/by-email` | `{request_id,code,new_password}` → 204，退出 |
| `/auth/email/change/request` | 原邮箱收到 change_old 码后 `{request_id,code,new_email,language,captcha_id?,captcha_answer?}` → 新邮箱 change_new 的发码结果。两步绑定相同目标、会话、账号版本和原申请截止时间。图形挑战用新邮箱 |
| `/auth/email/change/confirm` | `{request_id,code,new_email}` → 204，退出 |
| `/admin/users/{id}/email-change` | 协助换绑 `{new_email,expected_revision,reason,language,captcha_id?,captcha_answer?}` → `{request_id,retry_after}`。管理员将申请编号交本人。图形挑战用途 assisted |
| `/auth/email/assisted` | 本人在匿名页输入 `{request_id,code,new_email,current_password?}`，未验证内部用户需原密码，成功 204 |

### 任务 2　 B02 验证码内核

- [x] 在 `backend/tests/auth/test_otp.py` 先测 `assert response.status_code == 202` 或内核行为，运行 `python -m pytest tests/auth/test_otp.py -q` 验证新增行为失败。
- [x] 新建 `backend/app/db/otp_schema.py` 暴露 `define_otp_tables(metadata)`。新建 `backend/app/auth/otp.py` 暴露 `captcha(email,purpose,ip) -> dict`、`issue(db, background, *, email, purpose, ip, language, context, deliver=True, captcha_id=None, captcha_answer=None) -> dict`。background 为 FastAPI BackgroundTasks，context 为仅含 user_id、version、session（摘要）及 actor 的字典，值允许 None。用户邮箱由调用者提供，不在 context 存。发信在事务提交后进行。
- [x] `consume(db, *, request_id, code, email, purpose, ip) -> (context | None, StorageError | None)` 错误先提交再抛出。成功消费后调用方业务失败可回滚。统一错误 otp_invalid/otp_rate_limited/captcha_required/mail_unavailable，返回参数 retry_after。复测过期、重放、频率、图形及并发。

### 任务 3　 B02/B05 邮件服务与管理

- [x] `backend/tests/auth/test_mail_service.py` 测试非管理角色访问 `GET /api/v1/admin/mail` 返回 403，用 `python -m pytest tests/auth/test_mail_service.py -q` 验证旧路由无效，再跑通。
- [x] `backend/app/db/mail_schema.py` 暴露 `define_mail_tables(metadata)`。`backend/app/auth/mail_service.py` 暴露 `policy(db) -> dict`，键 ttl,cooldown,max_errors,daily_limit,ip_captcha,email_captcha,ip_limit 默认 300,60,5,20,6,4,30。`available() -> bool` 和 `send_code(*, email,purpose,language,code,ttl,request_id) -> bool` 负责实际传输及脱敏记录，测试替换该函数。禁止测试外发。
- [x] `backend/app/api/admin_mail.py` 提供 router，`frontend/src/features/operations` 下实现邮件管理、账号协助换绑、历史只读和默认页。用 `npm test -- src/features/operations` 验证配置、测试邮件、记录、角色及双语。

### 任务 4　 B03/B04 登录和个人设置

- [x] 在 `frontend/src/features/auth/AuthRegistration.test.tsx` 断言 `expect(screen.getByRole('button',{name:'获取验证码'})).toBeVisible()`，运行 `npm test -- src/features/auth` 验证旧页面缺少该入口。
- [x] 实施 `frontend/src/features/auth/AuthBoundary.tsx`、账号表单、`frontend/src/shared/api/client.ts` 和认证双语，按共享接口对接。保留原密码登录，安全处理迟到请求、活动和跨标签。适配历史密码测试。
- [x] `npm test -- src/features/auth src/shared/api/client.test.ts src/test/integration` 验证匿名页、个人设置和会话。

### 任务 5　 B06 集成

- [x] 真实 PostgreSQL 隔离测试、前端 `npm test`、`npm run build`、`npm run lint`，核对局部失败和现有基线。更新 `backend/.env.example`、`README.md` 和运维记录，列明未做的生产步骤。仅在本地保留变更。

## 本地验收记录

2026-12-17 在 `feat/production-feedback-fixes` 上完成本地验证。开发过程中先用失败用例定位问题，修复后再运行完整前端和认证测试。前端修复覆盖旧验证码响应干扰新会话、换绑目标字段和邮件参数标签。后端修复覆盖超时、权限失效、地址校验和匿名投递归属。

| 最终检查 | 结果 |
| --- | --- |
| 在 `frontend` 运行 `npm.cmd test -- --maxWorkers=4 --pool=threads --testTimeout=30000` | 533 个测试文件、5,433 项全部通过。 |
| 在 `frontend` 运行 `npm.cmd run lint` 和 `npm.cmd run build` | 两项通过。Vite 提示部分压缩后文件超过 500 kB。 |
| 在 `backend` 运行 `.\tests\helpers\run_billing_offline.ps1 tests/auth --maxfail=3` | 隔离 Linux 与 PostgreSQL 18 下 120 项全部通过。SMTP 使用替代传输，未连接真实服务。 |
| Windows、PostgreSQL 18 及本机浏览器 | 认证、迁移与错误码翻译复测 26 项通过。两轮 Chromium 联调通过。隔离数据库实例已移除。 |
| 源码和手册 | `git diff --check` 通过。另查新增文件的 UTF-8、行尾空白、Python 语法，以及三份文档的 27 个本地链接。 |


| 范围 | 验证方式与结果 |
| --- | --- |
| 登录和会话 | 客户首次验证建号、密码与邮箱登录、待审激活、停用和驳回拦截、内部首次验证、验证码设密和改密、后台轮询不续期、跨标签退出已覆盖。账号资料只允许更新本人昵称、姓名和机构。 |
| 敏感操作 | 换绑校验新邮箱、同一会话、原申请期限与一次性证明，第二次发码不会延长第一份证明。管理员身份变动撤销协助申请。重发后用第二封注册、换绑、旧邮箱复用和删除原账号均有回归。 |
| 迁移和回退 | 在临时 PostgreSQL 18 中从 0101 升至 0102。合成样本核对三角色、密码哈希、旧会话、项目及分析员分配、已核销订单、待支付订单、额度与账本。另测了未产生新认证数据时的降级再升级、账号删除失败重试和数据库函数权限。 |
| 浏览器联调 | 本机 Chromium → Vite → FastAPI → 临时 PostgreSQL。客户注册、资料修改、首次设密、双标签退出、密码登录、双邮箱换绑、忘记密码、管理员首次绑定、邮件统计、只读历史、协助换绑和分析员登录均通过。二次联调走实际模板渲染与脱敏投递记录，传输在内存中模拟。 |
| 防护与时间 | 分开测试验证码过期、错误次数、并发、冷却、北京时间跨日、图形挑战、未知发送结果和重放。浏览器联调在测试进程中前移验证码时钟，直接读取测试图形答案。未通过真实等待或人工辨图验证。 |
| 配置 | [运维手册](../../email-auth.md)与[开发配置示例](../../../backend/.env.example)已更新。发布模板测试 12 项通过。用合成值验证了有、无可选配置两种 Compose 解析结果和 API 专用密钥挂载声明。 |
| 其余回归 | 运行状态、删除和权限等 24 项通过。语言偏好、计费和管理员相关 42 项通过。需要 Linux 统计沙箱的语言与下载一致性测试在 Windows 被拒，移至仓库离线 Linux 环境后与错误码检查共 26 项通过。各批次有重叠，未合并计数。 |

### 首轮隔离验收时的环境差异

- 初次验收时本机开发环境显式设置 `PAPERASSIST_AUTH_IDLE_SECONDS=28800`。切换时要保留历史会话期限，新会话采用 24 小时空闲期限。其他环境按原有配置单独核对。
- 移动尺寸使用桌面浏览器窄视口。未用实体手机或读屏软件验收，未人工听辨音频。真实 DNS、SMTP 凭据、邮箱投递、退信、代理来源 IP、真实数据备份恢复和上线验收均待单独执行。
- 业务逻辑保留人工付款规则。多真实邮箱注册的风险仍存在。SMTP 接受率不能替代收件箱到达率。密钥更换后，匿名历史指纹无法跨密钥关联，记录按保留机制清理。

### 后续本机真实邮件验收（2026-12-17）

- **开发库**　迁移前完成 PostgreSQL 自定义格式备份，核对目录清单、完整解码和 SHA-256。通过原有迁移从 `0098_analysis_task_receipts` 升至 `0102_email_auth`，包含中间的计费迁移。提交前后核对 203 张既有业务表的原列数据摘要，11 个账号和 28 个历史项目均保留。运行角色权限检查通过。未用备份实际恢复数据库。
- **会话**　原有 88 条会话记录都保留 28800 秒空闲期限。迁移后将开发机新会话空闲期限改为 86400 秒，确认绝对期限为 2592000 秒。
- **配置**　只增加指定发件账号作为三方客户端访问例外，保留既有例外和全局限制。阿里企业邮箱 SMTP 登录成功，专用安全密码与 OTP 摘要密钥分文件存放，未提交到版本库。
- **真实登录**　使用本机前端构建产物、FastAPI 和临时开发 schema。发码请求返回 `202`，SMTP 接受一封邮件，提交耗时 8234 毫秒。用户确认收信，补齐六位后登录和项目列表均返回 `200`。数据库只产生一次客户注册、一个邮箱会话，验证码已关闭且摘要清空。验证完毕后停止临时服务并移除该 schema，未向日常开发库添加测试账号。
- **回归测试**　前端认证、键盘操作、邮件面板及角色入口 87 项通过，另通过 TypeScript 构建检查和本次修改测试文件的 Oxlint 检查。新增用例验证只输入五位时无法提交，补齐六位时即使仍在重发倒计时也可登录。后端邮箱认证、SMTP 服务与验证码 42 项通过，使用隔离库与模拟发信。
- **覆盖范围**　单次真实收信与首次登录已验证。已有账号再次登录、故障与限流由自动化测试覆盖。尚未验证生产投递、多个收件域的到达率或长期稳定性。供应商对注册验证邮件的限制见[运维手册](../../email-auth.md)。
