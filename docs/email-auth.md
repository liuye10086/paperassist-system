# 邮箱验证码登录运维手册

适用于数据库 `0102_email_auth`。**合并代码或升级数据库都不会自动开通发信。** 本机已使用阿里企业邮箱完成一次真实邮件注册登录。发布环境需要独立配置与验收，详见[本地验收记录](superpowers/plans/2026-12-17-email-auth.md)。

## 阿里企业邮箱接入

1. 在邮箱管理后台检查发件账号的 SMTP 和外域发信权限。若「安全 → 账号安全 → 访问策略」已禁止使用三方客户端，只把发件账号加入例外，保留其余限制。参考[客户端访问策略](https://help.aliyun.com/zh/document_detail/606337.html)。
2. 使用发件账号进入「设置 → 账号与安全 → 账号安全 → 三方客户端登录安全管理」。开启三方客户端安全密码后，第三方客户端需改用专用密码。生成一份独立密码，通过本机受限文件配置，不使用网页登录密码。
3. 按[阿里邮箱服务器配置](https://help.aliyun.com/zh/document_detail/36576.html)使用 `smtp.qiye.aliyun.com`、`465` 和完整发件邮箱地址。开发机的 `backend/.env` 只保存本功能的连接参数、开关与密钥路径。密钥目录 `.env.paperassist-local/` 限当前 Windows 用户访问，已排除 Git 和镜像构建，手工打包或同步项目时也应排除。
4. 后台的「发送测试邮件」只发给当前管理员。要验收注册，请用授权的收件地址从登录页获取验证码，确认收到并输入全部 6 位，检查登录后能访问工作台。重发倒计时不影响提交。

[SMTP 编程说明](https://help.aliyun.com/zh/document_detail/36687.html)列举了验证码场景，但[发信限制](https://help.aliyun.com/zh/document_detail/189757.html)将注册验证列为不支持的用途，[退信说明](https://help.aliyun.com/zh/document_detail/36620.html)另有大量发送限制。一次投递成功无法证明生产可用性。上线前须确认适用规则、额度、实际退信与到达情况。

## 上线前核对

1. 确认实际应用版本、数据库实例与 schema、旧会话有效期、反向代理链路、管理员密码登录及备份恢复方式。保留原始备份和可运行的前版，在隔离环境恢复并核对账号、项目归属、订单、配额和文件。
2. 核对实际发件账号、服务商使用限制、客户端访问权限与 SMTP 凭据。确认现有收信配置不受影响。本地配置不随发布包分发。
3. 确认 API 能解析 SMTP 主机并连接所选隐式 TLS 端口，具备有效 CA 信任链。当前实现为 `SMTP_SSL`，默认端口 465，校验证书与主机名，套接字超时 10 秒，每进程同时最多 4 次传输。仅支持 ASCII 单邮箱地址。不要启用明文连接或关闭证书验证。
4. 检查浏览器访问的完整 HTTPS Origin、Secure Cookie 和真实来源 IP。发布入口 [release_web.py](../infra/api/release_web.py) 关闭了代理标头解析。若经过反向代理，先验证 API 看到的客户端地址。共享代理地址可能使多人共用 IP 限额。不要信任任意客户端提供的转发标头。

## 变量和密钥

本地参考 [backend/.env.example](../backend/.env.example)。进程环境覆盖 `backend/.env`，包括显式空字符串。生产使用部署环境和只读文件，检查时只记录配置是否完整、版本及脱敏结果。不要将密码、验证码、图形答案、密钥、会话令牌或完整邮件正文写入工单、日志、镜像、Git 或前端变量。

| 变量 | 用途及默认值 |
| --- | --- |
| `PAPERASSIST_EMAIL_AUTH_ENABLED` | 缺省为 `1`。设为 `0` 暂停邮件认证，含发码、验码、图形挑战、邮箱设密与换绑。 |
| `PAPERASSIST_EMAIL_SIGNUP_ENABLED` | 缺省为 `1`。设为 `0` 暂停新建账号和待审申请自动转正。已启用账号仍可按资格使用验证码。 |
| `PAPERASSIST_SMTP_HOST`、`PAPERASSIST_SMTP_PORT` | 使用经核实的 SMTP 主机和隐式 TLS 端口。主机为空时发信不可用，端口缺省为 `465`。 |
| `PAPERASSIST_SMTP_USER` | 完整发件地址，同时用于 SMTP 登录、信封发件人和邮件 From。 |
| `PAPERASSIST_SMTP_PASSWORD_FILE` | 指向独立的 SMTP 密码文件，一行可打印 ASCII 文本。 |
| `PAPERASSIST_OTP_SECRET_FILE` | 指向独立的 HMAC 密钥文件。去除尾部 CR/LF 后为 32–4096 字节，使用安全随机源独立生成，例如将 32 个随机字节编码为 64 位十六进制文本。 |
| `PAPERASSIST_AUTH_TRUSTED_ORIGINS` | 生产须显式设置，多个完整 Origin 用逗号分隔，包括协议及非默认端口。 |
| `PAPERASSIST_AUTH_ABSOLUTE_SECONDS`、`PAPERASSIST_AUTH_IDLE_SECONDS` | 新会话绝对期限 `2592000` 秒，空闲期限 `86400` 秒，两项均为正整数。 |
| `PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS` | 升级到 0102 时由迁移进程读取，单位秒，已有自定义空闲策略时务必指定旧值。省略时遵循下节规则，不能传空字符串。 |

两个开关只有字面值 `1` 表示开启。将两个密钥保存在不同文件中，使用各进程可见的绝对路径。只允许 API 和获准执行邮箱恢复的运维进程读取。所有 API 实例使用相同的 OTP 密钥。轮换前先暂停相关请求并排空在途任务，分开轮换 SMTP 凭据与 OTP 密钥。更换 OTP 密钥会使原验证码和图形证明无法匹配，也会改变邮箱和 IP 指纹，影响历史限额关联与匿名记录清理。避免新旧密钥实例混用。

## 旧会话和迁移

先记录旧部署的实际空闲时限。迁移保留旧会话原有 `expires_at`，以 `last_seen_at` 初始化 `activity_at`，将旧空闲限制写入各行的 `legacy_idle_seconds`。旧会话无法作为近期密码证明。过期会话不会因新规则恢复有效。

- 显式传入 `PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS` 时以此值为准。未显式传入时，使用旧环境默认值与迁移进程可见的 `PAPERASSIST_AUTH_IDLE_SECONDS` 中较短者。旧生产及测试环境默认 1800 秒，开发环境默认 28800 秒。
- 例如旧部署自定义 600 秒，升级时必须给迁移进程显式传入 `PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS=600`。若迁移只看到新值 86400，无法自动还原曾用的 600 秒。在迁移后修改该变量不会重写已迁移的行。
- 新签发会话默认最长 30 天，连续 24 小时无操作失效。前台真实交互通过 `POST /api/v1/auth/activity` 节流更新，轮询不延长空闲期限。有效会话可在关闭浏览器后恢复。生产 Cookie 使用 Secure、HttpOnly 和 SameSite=Lax。

维护窗口内暂停写入并排空任务，先做备份和隔离恢复演练。确认迁移账户和运行账户指向同一个目标数据库与 schema，按现有流程隔离迁移凭据。下列命令适用于已配置专用数据库的本机，在 `backend` 目录运行。发布环境使用受控的 migration 和运行权检查流程。

```powershell
.\.venv\Scripts\python.exe -m app.db.database upgrade
.\.venv\Scripts\python.exe -m app.db.database check
```

核对目标版本、运行账号权限、历史用户 ID、角色、启停状态、密码哈希、项目归属、订单和额度。敏感字段仅在受控环境内做一致性比较，不输出原值。使用空库时先通过受控 CLI 初始化首位管理员。切换前验证仍有可用的管理员密码登录方式。

## 发布模板的可选接入

[compose.release.yml](../compose.release.yml) 已提供两个可选环境文件和一个 API 专用只读目录。**发布脚本默认不提供邮件配置，缺少配置或所需密钥时无法发信。** 本机用合成值验证了有、无环境文件两种 Compose 解析结果。实际挂载、出站连接和投递仍需在目标环境验证。

[release.py](../script/release/release.py) 的 `environment()` 过滤宿主进程的 `PAPERASSIST_*`、`COMPOSE_*` 和 `RELEASE_*`，再加入受控发布变量。[发布镜像](../infra/api/Dockerfile) 不复制 `backend/.env`。单独修改宿主机环境或本机开发配置无法完成接入。发布使用已校验的候选包快照，旧候选包不会自动获得新挂载。按发布流程构建包含新模板的候选包，勿编辑已冻结的候选文件。目标 Compose 必须能解析 `env_file` 的 `required: false`。

以下路径均相对于目标实例的 `${RELEASE_DIRECTORY}`。**仅允许受控运维管理员编辑私有环境文件。** Compose 会将文件中的变量传给目标进程，变量名没有按邮件或会话用途过滤，错误或恶意设置可能影响整个服务。两个环境文件均禁止存放明文密码、OTP 密钥、数据库连接凭据和其他秘密。

| 私有路径 | 使用方与内容 |
| --- | --- |
| `private/email.env` | 仅 API 加载，可选。只放下列 SMTP 连接信息、开关和必要的会话配置。 |
| `private/email/smtp-password` | API 内固定为 `/run/paperassist-email/smtp-password`，单独保存 SMTP 密码。 |
| `private/email/otp-secret` | API 内固定为 `/run/paperassist-email/otp-secret`，单独保存 HMAC 密钥。 |
| `private/session-migration.env` | 仅 migration 加载，可选。只建议放 `PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS`，不放邮件变量。 |

### 配置步骤

1. 创建或升级目标后，先核对发布目录归属、实例标识及访问权限。旧策略有自定义值时，在执行 0102 迁移前写好 `private/session-migration.env`。例如原空闲时限为 600 秒，仅写入一行 `PAPERASSIST_AUTH_LEGACY_IDLE_SECONDS=600`。API 的 `email.env` 不会传给 migration。
2. 在启用邮件前创建并保护 `private/email/`，仅放上表两份独立文件。该目录整体只读挂载到 API，检查容器内 `paperassist` 用户能遍历目录并读取文件。Worker、dispatcher、collector 和 migration 都不挂载此目录。不要将密钥写入镜像、普通备份或候选清单。
3. 创建 `private/email.env` 时先将两个开关都设为 `0`，再替换以下占位地址。两个 `*_FILE` 路径已在模板中固定，不能由该文件覆盖。现有模板还显式设置了 `PAPERASSIST_AUTH_TRUSTED_ORIGINS`，使用其他 HTTPS Origin 时应在发布源模板中单独核对并按流程构建候选。

```dotenv
PAPERASSIST_EMAIL_AUTH_ENABLED=0
PAPERASSIST_EMAIL_SIGNUP_ENABLED=0
PAPERASSIST_SMTP_HOST=smtp.example.invalid
PAPERASSIST_SMTP_PORT=465
PAPERASSIST_SMTP_USER=verify@notify.example.invalid
PAPERASSIST_AUTH_ABSOLUTE_SECONDS=2592000
PAPERASSIST_AUTH_IDLE_SECONDS=86400
```

4. 使用发布流程校验配置并重新创建 API 实例，核对所有副本。环境文件不会在运行中自动重载。现有开关在应用内缺省均为 `1`，请始终显式填写，避免接通传输后意外开放注册。不要输出包含实际环境值的完整 Compose 配置。
5. 按下节先验收测试邮件，再设 `PAPERASSIST_EMAIL_AUTH_ENABLED=1`，最后设 `PAPERASSIST_EMAIL_SIGNUP_ENABLED=1`。每次调整后都重新创建并核查 API。发现异常时按下文暂停对应功能。

## 启用和验收

1. 保持自动注册关闭。用已授权管理员的密码登录，从「运营工具 → 邮件服务」查看发件地址掩码、配置完整性和最近发送结果。SMTP 配置完整只表示本地配置检查通过。检查八种用途的中英文模板。主题使用纯文本，正文须含一次 `{code}`，可选 `{ttl}`。预览后按版本保存，冲突时刷新并核对，恢复上一版会追加版本。
2. 获准外发后才能点击「发送测试邮件」。仅发送给当前管理员，使用已保存的模板和示例值，每 60 秒一次，不产生认证凭证。分别记录 SMTP 结果、收件箱或垃圾箱、延迟和语言。此测试入口独立于邮箱认证开关，暂停全部外发时也要关闭传输配置并排空在途发送。
3. 开启邮箱认证，验证历史客户登录、内部账号首次绑定、忘记密码、改密和换绑后的会话撤销。历史管理员和分析员先用原密码登录并验证邮箱，超过 10 分钟或迁移前的会话需重输原密码。仅在至少一名启用的管理员可用后开放新注册，验证新用户成为普通客户，待审申请沿用原 ID 并清除原申请密码，驳回或停用账户仍被拦截。人工审核历史只读。
4. 核对验证码默认 6 位、300 秒有效、60 秒冷却、第 5 次错误失效、每邮箱每天 20 次（北京时间自然日）。同 IP 10 分钟第 6 次或同邮箱 15 分钟第 4 次起触发图形验证，同 IP 15 分钟最多 30 次。查看邮件服务中实际生效的版本。任务受理不代表已发信。匿名请求对不符合资格的账号也可能返回 202。
5. 验证三种角色、无密码账号、跨标签退出、旧会话、移动端及无障碍路径，并核对订单、计费与项目开通规则。真实投递须单独验收。本地测试库拒绝连接真实 SMTP。

## 管理员恢复

日常换绑由用户验证新旧邮箱。旧邮箱不可用时，另一名管理员在「账号管理 → 协助换绑」核验本人身份并填写核验说明，将申请编号通过已核实的渠道交本人。本人在登录页填写申请编号、新邮箱和收到的验证码，尚未验证邮箱的内部账号还需原密码。换绑完成后旧会话全部撤销。不得替用户输入或索要验证码。

以下为受控本机交互终端示例，在 `backend` 目录运行。第一条仅用于空账号库初始化，可能认领未归属的历史项目。第二条仅用于已核验身份的管理员恢复，两个场景独立。替换示例邮箱和操作者标识后按实际需要选择一条。

```powershell
.\.venv\Scripts\python.exe -m app.manage_users bootstrap --email admin@example.invalid --operator ops-01
.\.venv\Scripts\python.exe -m app.manage_users assist-email --email old-admin@example.invalid --operator ops-01
```

`assist-email` 在终端询问新邮箱，核验身份后输入 `YES`，只发起申请并返回编号。它同样受邮件认证开关、SMTP、限流及账号状态约束。另保留 `python -m app.manage_users issue-recovery --email <账号邮箱>` 本机受控恢复码流程，需交互确认，15 分钟内有效、仅显示一次。禁止把密码放入参数或重定向凭证输出。当前发布命令没有这些交互式子命令。执行环境须另行配置受控运行账户数据库连接，不能假设 CLI 会自动加载容器的数据库 secret。

## 故障与回滚

| 现象 | 处理 |
| --- | --- |
| 仅需暂停新用户 | 关闭 `PAPERASSIST_EMAIL_SIGNUP_ENABLED`，复查新建与待审激活均被阻止。已有账号的合规登录保留。 |
| 邮件服务异常 | 关闭 `PAPERASSIST_EMAIL_AUTH_ENABLED`，保留现有有效会话和密码登录。无密码用户需等待服务恢复或走受控恢复。该开关不会撤销历史会话或删除在途验证码。 |
| 需要停止全部 SMTP 外发 | 同时清空 SMTP 主机配置或撤销 API 可用的 SMTP 凭据并排空在途任务，确保所有副本和受控运维进程一致。核对测试发送也不可用。不要使用固定验证码或跳过验证。 |
| SMTP 凭据、TLS、配额或超时错误 | 在服务器核对路径权限、独立凭据、主机名、地域、CA、配额和网络。未知结果不自动重发。先查看发送记录和服务商回执，按冷却时间处理。 |
| 发现越权、错误归属或敏感信息泄露 | 进入维护模式，暂停相关入口并保全脱敏证据，核查安全事件和受影响会话，按事件范围处置。 |

邮件记录按业务与测试分别统计近 30 天。接受率为 SMTP 已接受次数除以已接受和明确失败次数之和，未知单列，无样本显示暂无数据。超过 2 分钟仍未完成的记录按未知展示。明细在后续发信时清理超期数据。实际到达、异步退信与垃圾邮件归类须另查服务商和收件人。

模板或限流误配可直接恢复上一版。若应用需要回退，优先部署兼容 0102 的版本，保留已注册、换绑和改密结果。数据库版本严格校验，直接换回 0101 应用可能无法启动。[0102 迁移](../backend/alembic/versions/0102_email_auth.py) 对无密码账号、邮箱验证、发送和安全记录等设置降级保护。不得清空记录以绕开保护。只有在明确受影响范围、核对切换后新增订单及用户数据、取得恢复授权且验证备份可恢复后，才可按既有流程恢复整套数据库、文件和匹配版本。验证失败时保留上一个可用版本、原始备份与失败现场。
