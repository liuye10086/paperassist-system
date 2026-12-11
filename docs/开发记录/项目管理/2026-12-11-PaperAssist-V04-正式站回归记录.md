# PaperAssist V04 正式站回归记录

2026-12-11 · [正式站](https://research.arvivatherap.com/) · [统一修复方案](2026-12-10-PaperAssist正式站统一修复方案.md) · [V03 复测](2026-12-11-PaperAssist-V03-统计与生信入口复测.md)

## 版本与验收状态

**V04 部分完成。正式站的公开注册和找回密码入口已复测。三角色登录后的复查待人工登录，B01–B05 和 R01–R05 仍待部署后回归。**

- 正式站首页及公开健康接口返回 HTTP 200，运行状态为 `normal`。本次下载的首页、JavaScript 和 CSS 哈希与 2026-12-10 的 `3f80010a5c0b` 发行回执全部一致。版本依据为公开交付的静态文件。健康接口只证明服务可达。
- 本地修复仍在工作区。旧版成功的页面、任务或文件可以作为对照，修复通过需要在获准上线的构建上验证。本轮未暂存、提交、推送或部署。
- [现网 HTTP 与资源哈希](../../../script/.runtime/v04-live-20261211/public-version.json) · [哈希比对结果](../../../script/.runtime/v04-live-20261211/release-match.json) · [已发布版本回执](C:/Users/86182/Desktop/PaperAssist-releases/production-feedback-3f80010a5c0b/public-verification.json)。

## 公开账号入口

| 编号 | 正式站实测 | 状态与边界 |
| --- | --- | --- |
| V04-P01 | 登录页 → 注册账号。核对审核说明、称呼、选填单位、邮箱、两处密码字段及返回登录。切换为 English 后，表单和审核说明显示英文。 | **公开入口通过。** 未提交真实申请、未修改账号。 |
| V04-P02 | 登录页 → Forgot password。核对恢复码、新密码及确认字段。页面说明恢复码由管理员核验后签发、一次使用且 15 分钟有效，密码更新后旧会话失效。返回中文登录页。 | **公开入口通过。** 未签发、输入或消耗实际恢复码，未修改密码。 |

使用同一个 Edge 标签页。当前停在正式站登录页，等待由用户用客户账号登录。凭据只在页面中输入。

## 三角色回归清单

以下功能中的历史入口可在当前正式版补验。涉及新版修复的行为在部署后追加。仅操作既有的明确验收项目。实际改动账号、权限、全站配置或对外发送先停在对应页面由用户处理。

| 编号 | 角色和入口 | 现场动作与通过条件 | 当前状态 |
| --- | --- | --- | --- |
| V04-C01 | 客户 · [毕业论文规范引用复测](https://research.arvivatherap.com/#customer-project=cffd67e9-9abd-4724-b2aa-1e0f7209478a&step=manuscripts) | 核对原项目已保存材料和稿件。部署后沿真实结果表预览、确认、任务回执、刷新恢复、完成正文走一遍，确认无重复任务。对应 B01 / PA-04。 | 历史状态待登录；修复回归阻塞。 |
| V04-C02 | 客户 · [SCI 综述与修订](https://research.arvivatherap.com/#customer-project=4fc604bb-9722-4d5c-89da-5ccadc94c18c&step=manuscripts&manuscript=4f474745-93ce-4014-8f55-f86838cc3dfe&revision=1&writingRequest=050afa94-792e-413b-8b48-c22b2fa6fa13&view=writing)、[Bulk 交付](https://research.arvivatherap.com/#customer-project=acacbf5c-5ba1-4ab6-bbc5-3834a20cb306&step=deliveries&snapshot=5210b12e-8103-51d9-aa24-a679fccbfd97)、[单细胞交付](https://research.arvivatherap.com/#customer-project=ae4922be-c7b2-4e0d-96be-7fa2625df2ee&step=deliveries&snapshot=fdea44ad-a5d5-56d0-98f3-90323375efa6) | 选明确的固定版本，点 Word、ZIP 或源表下载并打开。文件与页面标明的版本一致，ZIP 成员与单件一致。对应 B02 / PA-03、PA-11。 | 历史下载待登录；修复回归阻塞。 |
| V04-C03 | 客户 · [SCI 研究规范引用稿](https://research.arvivatherap.com/#customer-project=d6bd8162-07f0-4e90-ad1d-5684bcac6082&step=manuscripts) | 新版用原失败材料核对拦截定位。下载同一固定稿的 Word，以 Word 查看正文首次图引用、图页、分面图注和末页。毕业论文补验目录页码。对应 B03 / PA-01、PA-02。 | 修复回归阻塞。 |
| V04-C04 | 客户 · 登录后账号菜单、研究项目需求 | 打开修改密码入口，查看字段和提示，不填写旧密码。核对客户可见入口和建设中选项。 | 待客户登录。 |
| V04-A01 | 分析员 · [Excel 统计](https://research.arvivatherap.com/#project=21209235-5401-40ea-a71b-bf4e454131a4&section=analysis&view=statistics&file=97fdc8ab-1e1e-5b98-b3e6-e1a1469c6715) | 现版读取已保存统计和任务。新版核对批准前后状态、Pearson 与历史方法切换、箱线图终态、解释和 Word。对应 B04 / PA-05–PA-08。 | 历史状态待分析员登录；修复回归阻塞。 |
| V04-A02 | 分析员 · [Bulk GO 图](https://research.arvivatherap.com/#project=acacbf5c-5ba1-4ab6-bbc5-3834a20cb306&section=analysis&view=bio-insight-result&requirement=d9986342-c4e3-414b-a609-b7026dc09a77&scope=customer.type.bulk&intent=bulk_import&resultVersionId=5174d413-7813-53ae-975f-d53f43f13fa4&bulkView=functional)及单细胞固定注释 | 新版查资源命名空间的提示、2100 × 1500 GO 点图色标完整性和固定版本的人工标签名。走到真实结果和下载件。对应 B05 / PA-09、PA-10、PA-12。 | 历史状态待分析员登录；修复回归阻塞。 |
| V04-A03 | 分析员 · 单细胞验收项目 → 固定注释后的配对计数差异和组成差异 | 复用配对供者素材，提交 PyDESeq2 和 Propeller 各一条，分别等到终态并打开下载结果。核对方法版本和运行记录。对应 R05。 | 本地标准 Worker 复测通过，正式站待发布后验证。 |
| V04-M01 | 管理员 · 审核管理 → 注册审核、账号管理和操作审计 | 查看申请状态、筛选和账号治理控制。读已有审计的操作人、目标、变更及原因。真实审批、启停、改角色或签发恢复码由用户操作。 | 待管理员登录；实际账号变更未测。 |
| V04-M02 | 管理员 · 项目分配 → 既有 Excel/Bulk/单细胞验收项目 | 搜既有测试项目，核对当前分配。部署后打开“分配记录”，核对分析员、版本、操作人、时间和变更理由。若需要创建事件，停在相应界面由用户处理。 | 本地数据与前端复测通过。现网历史入口见下方问题记录，真实管理员验证待登录和部署。 |

## V04-M02 项目分配缺少历史入口

**P2 · 已在本地修复 · 待部署复验。**

- 角色和复现条件为管理员，项目已发生过分配、换人或撤回。进入“权限管理 → 项目分配”，搜索该项目并查看该行操作。
- 预期可在项目行读取该项目的分配审计。旧版只显示分配、更换或撤回，未接入已记录的历史事件。复用与现网哈希相同的发行文件，用合成管理员和已撤回项目在离线 Edge 重放，确认该行缺少入口。正式站管理员会话尚未复核。[现网同版离线复现截图](../../../script/.runtime/v04-live-20261211/assignment-before-deployed-build-fixture.png)。
- 在现有项目行补上只读“分配记录”。复用服务端既有的项目事件接口，按版本分页显示变更时间、操作人、变更前后的分析员和理由。撤回后记录仍可查看，从未分配的项目没有记录入口。中英文共用相同的记录，邮箱和管理员所填理由保留原文。未改分派、撤回或权限逻辑。

## 隔离环境复测

- **后端 9 项通过。** 使用独立 PostgreSQL 和合成账号，覆盖申请、审核、登录、重复申请、账号权限、修改密码、恢复码一次使用、会话失效及分配、换人、撤回的审计。
- **前端 83 项通过。** 新增用例在修复前因缺少入口失败。修复后确认选中项目才读取事件，撤回记录可打开、分页和切换语言，关闭后回到原按钮。只发起读取请求。也复测了账号和权限页面的既有操作。
- **本地 Edge 重放通过。** 同一组 11 条合成分配记录验证了两页历史、中英文、`Esc` 和关闭后焦点返回。记录较多时在表内滚动，翻页和关闭按钮仍可见。430 px 窄屏可横向查看变更理由。浏览器重放使用合成接口数据，未访问生产账号。
- TypeScript 检查与 Vite 构建通过。未在正式站改动账号、权限、配置或交付。无模型调用。

[后端复测](../../../script/.runtime/v04-live-20261211/local-account-backend.log) · [修复前组件测试](../../../script/.runtime/v04-live-20261211/assignment-history-before.log) · [前端复测](../../../script/.runtime/v04-live-20261211/local-account-frontend-verified.log) · [TypeScript 退出码](../../../script/.runtime/v04-live-20261211/frontend-typecheck.exit) · [构建日志](../../../script/.runtime/v04-live-20261211/frontend-build.log)。

[浏览器回执](../../../script/.runtime/v04-live-20261211/assignment-browser-replay.json) · [中文截图](../../../script/.runtime/v04-live-20261211/assignment-history-zh.png) · [英文截图](../../../script/.runtime/v04-live-20261211/assignment-history-en.png) · [窄屏截图](../../../script/.runtime/v04-live-20261211/assignment-history-narrow.png)。

## 下一批和剩余批次

V04 的已上线部分仍待三角色登录后复查。B01–B05、R01–R05 的正式站回归须待发布获准。R01–R05 已完成本地实施，无后续流程简化批次。

| 批次 | 本地状态 |
| --- | --- |
| R01 | [毕业论文用最少材料生成工作稿，完成本地复测](2026-12-11-PaperAssist-R01-毕业论文工作稿.md)。 |
| R02 | [本地完成一次确认并生成](2026-12-11-PaperAssist-R02-写作确认.md)。 |
| R03 | [本地完成 Bulk 核对、运行与结果下载](2026-12-11-PaperAssist-R03-Bulk核对与运行.md)。 |
| R04 | [本地走通工作稿、同页正式审核、采用和 Word 下载，复查 GS501 排版与 SCI 客户入口](2026-12-11-PaperAssist-R04-正式审核与Word.md)。 |
| R05 | [Worker 按任务加载依赖，PyDESeq2 和 Propeller 均完成本地标准队列复测](2026-12-11-PaperAssist-R05-Worker按任务加载依赖.md)。 |
