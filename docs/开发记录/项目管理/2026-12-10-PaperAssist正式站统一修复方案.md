# PaperAssist 正式站统一修复方案

2026-12-10 制定 · 2026-12-11 更新

B01 至 B04 已由用户验收通过。毕业论文补验的阻塞和排版差异见 [B03 复测记录](2026-12-11-PaperAssist-B03-材料定位与Word复测.md)。Excel 统计、绘图与解释见 [B04 复测记录](2026-12-11-PaperAssist-B04-Excel统计图表与解释复测.md)。B05 已完成本地修复与专项复测，待用户验收。正式站回归及剩余待验证事项见 [B05 复测记录](2026-12-11-PaperAssist-B05-Bulk富集与单细胞复测.md)。统一方案没有后续修复批次。

先单独修复毕业论文初稿提交，再按下载、稿件输入与排版、Excel 分析、生信分五批处理。范围对应原验收的问题编号和现场证据。每批用对应的测试项目独立验收，代码修改以本方案确认为前提，提交、推送和部署仍按此前约定分别确认。[正式站验收问题清单](2026-12-10-PaperAssist正式站验收问题清单.md)

## PA-04 毕业论文初稿无回执的根因

**已确认，前端拒绝了后端成功返回的结果表预览格式，流程在写作授权前中断。** 正式站版本为 `3f80010a5c0b`。诊断限于毕业论文规范引用复测项目的访问日志、只读数据库记录和当前前端校验器重放。[毕业论文规范引用复测项目](https://research.arvivatherap.com/#customer-project=cffd67e9-9abd-4724-b2aa-1e0f7209478a&step=manuscripts)

| 边界 | 已核对的证据 |
| --- | --- |
| 预览接口 | 北京时间 16:06:53、16:07:28、16:15:44，三次 `POST …/writing-previews` 分别返回 `201`、`200`、`200`。后两次回放了同一个冻结预览。 |
| 前端预览校验 | 后端把 XLSX 内两张结果表写成 `origin: source_table`，位置分别为 `s1.result_tables[0]` 和 `s1.result_tables[1]`，两张表共有 12 项固定数值。前端 `validNumericContext` 只接受 `user_provided` 和 `frozen_illustration`，表格路径也只识别 `illustrations[n].table_cells`。因此 `validBundle` 为假，`taskRequest` 把响应显示为通用的「暂时无法确定这次提交是否成功」。 |
| 只读重放 | 使用正式站保存的预览复原校验所需字段，外发正文以占位字符串替换，哈希和字节数在库内单独比对，均一致。实际格式被拒绝，去掉两条结果表上下文的对照通过。把两条记录的类型与位置同时替换成当前已支持的图表格式也通过，单改任一字段都仍被拒绝。这些对照只在内存中运行。 |
| 授权和任务 | 本项目有一版基础稿和一份预览。复测窗口内没有 `POST …/writing-authorizations` 或 `POST …/writing-requests`。库内写作授权、写作请求、写作任务和模型调用准入记录均为 0。 |

界面将上限改成 8,000 后，后台仍沿用最初的 15,000 字冻结预览，本轮没有跑到独立的 8,000 字写作请求。现有提交票据会复用准备好的稿件版本。这解释了调低上限后为什么仍出现相同提示，也说明该操作无法用于判断篇幅对生成的影响。历史页只展示成功且有正文的写作请求，任务是否创建需以提交回执或任务记录为准。[复用提交票据](../../../frontend/src/features/customer/SciDraftGenerator.tsx#L338) · [历史查询](../../../backend/app/domain/sci_draft_reader.py#L212)

现有前端基线三组共 63 个测试通过，生产格式的只读重放仍失败。B01 的回归用例将复用实际预览字段结构，使测试覆盖后端已支持的结果表形态。[后端结果表投影](../../../backend/app/domain/manuscript_writing/paper_context.py#L181) · [前端数值校验](../../../frontend/src/features/manuscripts/writingLiveTypes.ts#L103) · [提交顺序](../../../frontend/src/features/manuscripts/submitPaperDraft.ts#L180) · [通用提示来源](../../../frontend/src/features/tasks/taskApi.ts#L25)

## 批次与验收顺序

| 批次 | 问题 | 独立验收成果 |
| --- | --- | --- |
| B01 毕业论文提交 | PA-04（P1） | 结果表预览可确认，初稿有可恢复回执，任务到终态后正文可读 |
| B02 文件下载 | PA-03、PA-11（P2） | SCI 指定修订版、分析 Word、交付 ZIP 及相关表格可真实下载并打开 |
| B03 稿件输入与 Word 排版 | PA-01、PA-02（P2） | 写作材料拦截可定位，SCI 研究 Word 图文分页通过，毕业论文补验 Word |
| B04 Excel 统计、绘图与解释 | PA-05、PA-06（P3），PA-07、PA-08（P2） | 审批、统计方法、图表、事实核验和 Word 使用同一固定版本 |
| B05 Bulk 与单细胞 | PA-09、PA-12（P3），PA-10（P2） | 输入预检可修正，标准尺寸 GO 图可读，供者配对可按标签名选择 |

### B01 毕业论文初稿提交

已验收通过。详见[毕业论文初稿复测记录](2026-12-11-PaperAssist-B01-毕业论文初稿复测.md)。

- [ ] **PA-04 对齐前后端结果表契约。** 以 `paper_context.py` 已输出的格式为准，为 `writingLiveTypes.ts` 增加严格的 `source_table` 分支。核对来源别名、表索引和 `/columns/{i}`、`/rows/{r}/{c}`、`/raw_cells/{i}/value` 数值路径，区分原始结果表、入稿图表和用户提供的普通数值。保留哈希、字节数、固定来源和授权校验。同步确认材料预览及科学审核能识别同一结果表来源。
- [ ] **区分预览失败与写作回执待确认。** 在 `submitPaperDraft.ts` 用请求阶段区分错误。成功返回的预览结构无效时，明确提示预览失败、写作任务尚未提交。发出写作请求后回执丢失时，用原尝试标识查回任务，防止重复建任务或调用模型。在 `SciDraftGenerator.tsx` 明示继续原冻结版本或按当前材料重新预览的操作，查清原提交状态后再切换版本。
- [ ] **验收。** 先用后端格式的脱敏用例覆盖普通数字、结果表单元格和原始精度值，加入非法来源或路径的拒绝用例。确认预览和写作回执丢失分别进入正确分支。再用原 GS501 模板、真实 XLSX、图件、两条 PubMed 资料重走 C16。核对通用预览页显示结果表、确认后出现任务编号、刷新可恢复、无重复写作任务、成功后历史能打开正文。另从新冻结版本读回 8,000 字上限，再与 15,000 字设置分别核对。冒烟复测 SCI 研究和综述的生成入口。

优先回归 `submitPaperDraft.test.ts`、`WritingNumericContract.test.tsx`、`SciDraftGenerator.test.tsx`，再用隔离测试数据库跑 `test_thesis_selected_measurement_table.py` 和 `test_customer_thesis_to_word.py`。[预览契约测试](../../../frontend/src/features/manuscripts/WritingNumericContract.test.tsx) · [后端结果表测试](../../../backend/tests/api/test_thesis_selected_measurement_table.py)

### B02 文件下载与历史版本

用户于 2026-12-11 确认 B02 验收通过。修复后的正式站回归待部署后安排。详见[文件下载复测记录](2026-12-11-PaperAssist-B02-文件下载复测.md)。

只读访问日志补证，SCI 第二轮 Word 三次 GET 均为 `200`。客户侧单细胞第二版 Word、ZIP 和 Bulk 首版 Word 对应 GET 也为 `200`。原验收仍未核到本地文件，响应载荷、前端接收和浏览器落盘是本批需要区分的环节。其余 TSV 或说明包入口按各自的请求与产物核对。

- [ ] **PA-03 SCI 当前修订稿。** 按正文实际写作请求 ID 和基础版本核对 Word 路由，用两轮稿件比对响应头、二进制和建议文件名，再跟踪 `ProjectDownloadLink` 从字节读取到触发浏览器下载的步骤。用第二轮 TXT 意见中的新增句核对下载件，第一轮历史件也要保留原内容。
- [ ] **PA-11 分析报告与交付。** 分别追踪分析员报告成员、客户交付成员、ZIP 封包、差异 TSV 和图表说明包。用已成功的 UMAP PNG 作为对照，核对响应类型、长度、可用的校验值、文件名和下载事件。对确认的故障层修复，并在已存在的下载入口明确显示请求中、已发起或失败提示。
- [ ] **验收。** 分析员下载单细胞与 Bulk 报告 Word。客户分别下载 v1、v2 交付成员，打开指定版本 Word，解包 ZIP 并逐项核对成员名与字节，检查 TSV 表头及说明包。用单细胞二版保留原图、新增 Word 的样例复核版本归属。用授权角色验证可访问，未分配账号的权限用测试环境和隔离账号覆盖。

[公共下载组件与测试](../../../frontend/src/shared/components/ProjectDownloadLink.test.tsx) · [SCI Word 路由](../../../backend/app/api/sci_draft_reader.py#L63) · [客户交付入口](../../../frontend/src/features/customer/CustomerDeliveries.tsx) · [封包与成员路由](../../../backend/app/api/delivery_packages.py)

### B03 稿件输入与 Word 排版

- [x] **PA-01 精确定位材料拦截。** 沿 `bundle.py` 的 `safe_text` 回查进入写作预览的来源及抽取段落。沿用允许列表和凭据防护，返回安全的文件名、段落或字段位置、原因类别与可接受的引用写法。复验带公开数据主页链接的原 Word 和仅保留作者、出处及 DOI 的规范版，并用测试材料确认本地路径、凭据样式、非白名单链接仍按现行规则拦截。
- [x] **PA-02 解决 SCI 图件与分面图注分页。** 核对 `draft_word` 对首次正文引用的图件顺序和 `manuscript_docx.py` 的图注段落、缩放及分页约束。使用原双面板拼图生成 Word，检查首次引用附近的排版、A/B 说明与图注的关联、页码和末页参考文献。以 Microsoft Word 逐页核验，包括原第 2、3 页。
- [x] **补验毕业论文。** 已验证客户界面的初稿、意见回传、修改和 Word 下载。Word 16 首次打开目录 18 项全部对齐。正式逐段审核、采用及迁移的客户入口未找到，同一测试稿的采用受图件语言核验阻塞。另用同角色、独立合成稿验证正式后端链路。限制及复现证据见[补验记录](2026-12-11-PaperAssist-B03-材料定位与Word复测.md#毕业论文补验)。

[写作材料检查](../../../backend/app/domain/manuscript_writing/bundle.py#L71) · [SCI 正文导出](../../../backend/app/domain/sci_draft_reader.py#L532) · [Word 图件排版](../../../backend/app/adapters/manuscript_docx.py#L162) · [SCI Word 集成测试](../../../backend/tests/integration/test_customer_sci_to_word.py)

### B04 Excel 统计、绘图与解释

只读任务记录确认，箱线图在第三组几何计算超时，多次加载科学运行依赖累计用尽期限。图表解释的原响应在「研究目的」写入未绑定的数量表述，触发事实核验拒绝。复现与修复后的实际结果已写入 B04 复测记录。

- [x] **PA-05、PA-06 先对齐方案状态和执行入口。** 用已发布计划与固定数据版本驱动方法名、结果分栏和按钮。计划待批准时引导审批，实际来源不一致时标明需核对的版本。用 Welch 切换到 Pearson 的同一项目复测，旧结果保留在历史，当前入口显示 Pearson。极小 P 值用科学记数法显示，底层数值保留用于复算与导出。
- [x] **PA-07 再查箱线图。** 从已失败投影的节点收据定位是在取数、解析、计算或等待阶段使用完期限。在 342 行源数据上复现单一原因后解决超时，保留合理的运行上限。对外生成按钮绑定当前已确认图表与统计版本，来源冲突时指出需重新读取或确认的版本。
- [x] **PA-08 最后恢复解释和 Word。** 从原失败任务定位具体核验规则与事实类别，再决定是修复冻结事实装配、生成指引或核验契约。用正确引用、缺失引用和错误数字的用例验证核验结果。拒绝时显示可诊断的安全提示，成功后把同一份 Pearson 结果和散点图带入六节解释与 Word。
- [x] **验收。** 2026-12-11 用户确认通过。使用原公开数据核对 342 条有效观测。Welch 均值差约 1,375.35 g，Pearson `r = 0.871202`，OLS 斜率约 49.6856 g/mm，`R² = 0.758993`。箱线图与散点图可读，六节解释到成功终态，Word 实际打开后能核对数字、图和来源版本。

[统计工作台](../../../frontend/src/features/analysis/StatisticsResults.tsx) · [投影执行链](../../../backend/app/domain/figure_workbench/projection_execution.py) · [六节解释核验及测试](../../../backend/tests/domain/test_explanation_v5.py) · [图表工作台测试](../../../frontend/src/features/figure-workbench/FigureWorkbench.test.tsx)

### B05 Bulk RNA-seq 与单细胞

- [x] **PA-09 资源字段和基因 ID 口径。** 在 Bulk 资源表单及接口指出版本名中的不支持字符。矩阵导入与差异来源选择提前展示实际命名空间和富集要求。用同一 GMT 验证斜杠错误可定位，`unknown` 仍触发兼容性预检，显式正确登记 `entrez_gene_id` 后 ORA 和 GSEA 可跑通。
- [x] **PA-10 GO 点图导出。** 为色标及标签留足渲染空间，按默认 7×5 英寸、300 DPI、Top 15 重导出，实际打开 2100×1500 PNG 核对标题、刻度、色标、边距，再对照 9 英寸画布。用渲染测试验证标签边界落在画布内并核对富集数据与排序。
- [x] **PA-12 单细胞标签选择。** 从固定人工注释版本读取标签名并展示版本。重名可附短 ID，计算继续用已绑定的原标签 ID。用 GSE96583 选择 CD4 T cells，复核四个完整供者对与 213、216 个细胞的条件分组，再核对配对差异结果。
- [ ] **验收。** 本地验证结果和正式站回归边界见 B05 复测记录。当前待用户验收。

[Bulk 富集配置](../../../frontend/src/features/bio-insights/BulkEnrichmentSetup.tsx) · [富集画图](../../../backend/app/adapters/bio_insights_engine/figures.py#L161) · [生信图布局测试](../../../backend/tests/numeric/test_bio_enrichment_notice_layout.py) · [单细胞选标签](../../../frontend/src/features/bio-insights/SingleCellComparisonSetup.tsx#L21)

## 每批复验记录

- 用原测试项目和资料跑通业务入口，记录问题编号、使用角色、版本、任务或交付 ID、实际文件及截图。B01、B04 的异步任务跟到终态。下载项以实际打开的本地文件为准。
- 客户端和分析端的新增提示同时检查中英文。历史稿件、已发布交付与角色权限按原测试项目回归。涉及真实客户、账号权限、全站配置或发布操作沿用原验收约定。
