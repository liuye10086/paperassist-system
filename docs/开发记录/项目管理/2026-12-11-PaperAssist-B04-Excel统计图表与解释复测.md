# PaperAssist B04 Excel 统计、图表与解释复测

2026-12-11 · 分析员工作台 · [统一修复方案](2026-12-10-PaperAssist正式站统一修复方案.md)

本批处理 PA-05 至 PA-08。2026-12-11 用户确认 B04 验收通过。代码和复测均在本地。正式站只读取了原验收项目的任务回执与已完成散点图，未写入业务数据。未暂存、提交、推送或部署。

## PA-05 统计前的计划确认

整理数据已保存字段、尚未关联批准计划时，原页面允许执行统计。服务端会拒绝这次提交，原错误提示与真实来源冲突相同。现在「统计结果」页在这一状态禁用计算并提供「前往分析方案」。直接调用接口仍被拒绝，返回 `analysis_plan_required`。页面配置已过期时，页面显示正在使用的修订、已保存的修订以及重新载入入口。实际来源不一致仍按原有来源核验处理。直接绑定原始数据的描述统计沿用原有入口。

用原工作簿新建隔离项目，通过应用接口上传、质控、指派和审批。分析员在 Chrome 操作统计页，确认审批前的中英文提示及无统计提交。审批 Pearson 后，已有页面显示旧配置 v3 和已保存配置 v4，禁止继续按 v3 计算。用页面按钮载入 v4 后才可计算。

[中文待审批提示](../../../script/.runtime/b04-local-20261211/pa05-plan-pending-zh.png) · [英文待审批提示](../../../script/.runtime/b04-local-20261211/pa05-plan-pending-en.png) · [旧配置提示](../../../script/.runtime/b04-local-20261211/pa05-stale-revision.png)。

## PA-06 切换统计方法及显示小 P 值

方法名、执行按钮和空状态取决于当前配置。统计页可按固定版本重新打开旧统计表，图表、解释和报告页保留历史成果入口。重新载入配置也会更新同一工作表上的字段选择，使已发布的新计划能执行。

页面统一按最多六位有效数字格式化统计值。极小的非零值显示科学记数法，保存的 JSON、报告取值和统计计算保留原始精度。使用原验收的 `Palmer-Penguins-导入.xlsx`，工作表 `Penguins` 共 344 行，`flipper_length_mm` 和 `body_mass_g` 同时有效 342 行。

| 复算项目 | 原工作簿独立复算 |
| --- | --- |
| 描述统计有效分组 | Adelie 151、Chinstrap 68、Gentoo 123 |
| Welch | Gentoo − Adelie 均值差 1,375.354009 g，`t = 23.386028`，`P = 7.70982E-65` |
| Pearson | `n = 342`，`r = 0.871202`，`P = 4.37068E-107` |
| OLS | 斜率约 49.6856 g/mm，`R² = 0.758993`，斜率 `P = 4.37068E-107` |

同一隔离项目 `1a94a742-1616-447f-9cc5-17e9c7084d65` 中，分析员从浏览器分别执行描述统计、Welch、Pearson 和 OLS。四次请求均返回 202，实际 Linux 数值任务全部成功，依次绑定配置修订 v2 至 v5。Pearson 成功后刷新页面，当前结果仍为 Pearson。从历史选择 Welch 的固定版本，能在同一页重新读取 Welch 表，两个结果各自保留来源。

[Welch P 值](../../../script/.runtime/b04-local-20261211/pa06-welch.png) · [Pearson 结果](../../../script/.runtime/b04-local-20261211/pa06-pearson-result.png) · [刷新后的 Welch 历史表](../../../script/.runtime/b04-local-20261211/pa06-welch-history-after-reload.png) · [OLS 结果](../../../script/.runtime/b04-local-20261211/pa06-ols-result.png) · [浏览器任务回执](../../../script/.runtime/b04-local-20261211/statistics-browser-result.json) · [原工作簿独立复算回执](../../../script/.runtime/b04-local-20261211/independent-numeric.json)。

## PA-07 箱线图投影和外发来源

正式站失败任务 `40613c61-afeb-40e8-87dc-7d6aab46b36a` 实际执行约 60.08 秒。取数、解析和分组已结束。先执行了四次描述汇总，后面两组箱线几何有结果，第三组 Chinstrap 超时。回执的输入大小与原表逐组匹配。对照正式站成功的 Pearson 散点任务 `4878f32d-b77c-4443-8f5c-7d08fb50b455`，冷启动次数明显更少。

描述汇总和箱线几何走只加载自身依赖的隔离执行入口，计算公式、结果契约、CPU 和内存限制及 60 秒任务期限保持。图表外发按所选图表配置和统计修订读取并核对确认回执。来源冲突时提示核对哪一版，已有确认的历史图表仍可显式读取。超时可在同一来源和任务上明确重试。

对原工作簿在 0.25 CPU 的隔离容器中复跑，以前的入口约 60 秒超时。改后七次冷启动合计完成于约 5.29 秒，逐步骤核对输出字节一致。用客户、管理员和分析员账号在本地新建测试项目，从上传、质控和计划发布跑到投影、图表和下载。最后一轮投影检查 2.45 秒，确认发布 0.72 秒。绘图服务使用离线替身，任务实际成功，PNG 和 ZIP 均通过下载接口取得并打开。PNG 为 2400 × 1600，三组样本数与描述统计一致，图注记录有效 342 行及排除 2 行。投影绑定不一致时返回 409，无外发任务创建。审批新方法后尝试用旧配置外发仍返回 `task_source_conflict`，原图可以下载且字节不变。

[正式验收项目](https://research.arvivatherap.com/#project=21209235-5401-40ea-a71b-bf4e454131a4&section=analysis&view=statistics&file=97fdc8ab-1e1e-5b98-b3e6-e1a1469c6715) · [项目原任务只读回执](../../../script/.runtime/b04-local-20261211/production-project-receipts.json) · [隔离投影回执](../../../script/.runtime/b04-local-20261211/projection/pa07-xlsx-receipt.json) · [PNG](../../../script/.runtime/b04-local-20261211/projection/pa07-penguins-boxplot.png) · [ZIP](../../../script/.runtime/b04-local-20261211/projection/pa07-penguins-boxplot.zip)。

## PA-08 六节解释与 Word

正式站原解释任务 `b4a43a94-3d34-44e7-a6a3-f3134ce1f6e4` 的模型调用已完成。只读获取原响应并核对原输入摘要后，可重放到「研究目的」的未绑定数量“两个变量”。逐节重放还定位到未绑定数字、缺少完整句和缺乏统计依据的断言。原响应仍被拒绝，没有将修改过的内容记成原模型输出。

启用统计解释 Skills 的 Pearson 散点确认单给出六节可核验的写法，列明每节应绑定的事实。缺失引用、错误数字和无依据断言继续拒绝。任务详情和解释入口根据固定类别提供失败章节、核验规则和事实类型，界面不展示被拒的模型原文。重新读取历史调用沿用其冻结指引。

复用正式站已完成的 Pearson 结果、图表配置、投影和散点 PNG。一次新的 `gpt-6.2-sol` 请求返回完成回执，六节原样通过核验，输入 2,926 tokens，输出 400 tokens。原调用的 GET 和新回执轮询未创建重复请求。

先用集合报告编译器从真实回执生成 Word 并在 Microsoft Word 16 打开。该件共 11 页，第 6 页是原散点图，第 7 至 9 页保留六节解释，第 11 页是来源附录。

随后用原 XLSX 在隔离应用中重新完成质控、计划、Pearson 计算和成果保存。统计值以及纳入、排除行均与正式站原结果一致。应用解释请求的输入摘要与新真实回执相同，复跑只重放这份回执。Word 导出任务 `19774bd4-0b62-47a0-afec-190a4e6ea127` 达到 `succeeded`，分派分析员通过实际下载接口取得报告和复现包。DOCX 的图片像素与原散点图一致，复现包保留原 PNG 字节及六节解释原文。

应用下载件在 Microsoft Word 16 实际打开，共 4 页。原图及图注完整位于第 3 页，第 4 页有结果解释和复现资料说明，没有空白尾页。现有模板未设目录，原值核对表的长小数换行，图解局限前缀有重复。模板沿用现状，逐节原文仍可从复现包读取。

[原失败重放](../../../script/.runtime/b04-local-20261211/explanation/production-response-replay.json) · [新响应核验](../../../script/.runtime/b04-local-20261211/explanation/real-response-replay.json) · [应用下载的 Word](../../../script/.runtime/b04-local-20261211/explanation/Pearson-application-download.docx) · [复现包](../../../script/.runtime/b04-local-20261211/explanation/Pearson-application-reproduction.zip) · [来源和下载核对](../../../script/.runtime/b04-local-20261211/explanation/Pearson-application-download.assertions.json) · [首次本地编译的 Word](../../../script/.runtime/b04-local-20261211/explanation/Pearson-real-receipt.docx)。

[应用 Word 原图页](../../../script/.runtime/b04-local-20261211/explanation/word-application-render/page-3.png) · [应用 Word 尾页](../../../script/.runtime/b04-local-20261211/explanation/word-application-render/page-4.png) · [导出集成测试](../../../script/.runtime/b04-local-20261211/explanation/app-word-private-run.log)。

## 代码验证

- 前端构建成功，涉及统计、图表、任务详情和错误提示的定向测试 824 项通过。见 [构建日志](../../../script/.runtime/b04-local-20261211/frontend-build.log) 和 [前端测试](../../../script/.runtime/b04-local-20261211/frontend-all-b04.log)。
- Linux 下，分析计划与字段来源的 19 项集成测试通过，数值进程、图表来源及投影恢复的 94 项测试通过。最终版本另复测 4 项，覆盖原表、外发前的投影绑定、旧配置兼容及数值进程入口。见 [计划测试](../../../script/.runtime/b04-local-20261211/backend-stats.log)、[数值与投影测试](../../../script/.runtime/b04-local-20261211/projection/backend-projection-regression.log) 和 [最终绑定测试](../../../script/.runtime/b04-local-20261211/projection/pa07-bound-verification.log)。
- 解释事实核验与既有回执恢复 42 项通过，解释执行集成 24 项通过。原工作簿的浏览器统计流程和 Word 下载流程各通过 1 条端到端用例。见 [解释核验](../../../script/.runtime/b04-local-20261211/explanation/backend-linux-pure-final.log)、[解释执行](../../../script/.runtime/b04-local-20261211/explanation/backend-linux-private-execution-final.log)、[浏览器统计流程](../../../script/.runtime/b04-local-20261211/browser-server.log) 和 [Word 视觉复核](../../../script/.runtime/b04-local-20261211/explanation/Pearson-application-visual-review.json)。
- 正式站复测待部署授权。隔离环境计时用于判断修复是否消除了冷启动瓶颈，正式环境耗时仍需以发布后的实测为准。

## 下一批与剩余范围

B05 是唯一剩余批次，待用户确认再开始。PA-09 指出 Bulk 资源版本名的非法字符，提前展示基因 ID 命名空间和富集要求。PA-10 验证默认尺寸 GO 点图标签及色标完整。PA-12 从固定注释版本按可读标签选择单细胞供者配对。
