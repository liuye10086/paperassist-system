# PaperAssist V03 统计与生信入口复测

复测日期为 2026-12-11。V03-01 至 V03-07 本地通过。V03-08 的内部计算通过，受指派分析员在新客户项目的登记到发布流程仍阻塞。三项现场修复已完成复测。正式站未改动。

## 复测环境

- 在当前工作区执行。隔离环境复用 V02 校验过的正式发行镜像 sha256:9266057b032c3d13169b31c176be47fc52f534b6cad9fa1fd7e239e4a57b442f，使用当前工作树的后端和本轮重建的前端。
- 新建测试项目、测试账号和各自的数据库模式。可计算的项目经 HTTP 提交，跟踪 RabbitMQ、分发器、Celery Worker 和数值子进程，终态确认后实下成员文件。
- 本地浏览器实走了三角色入口、Slingshot 和 ORA。其余计算使用真实 HTTP、Worker、下载件和前端定向测试。真实下载件和本地 ID 均留档。测试项目的本地临时实例已关闭，留存的 ID 用于在记录中追溯。
- 本轮未访问或修改正式站的客户数据、账号和配置。母计划见 [V02 复测与后续批次](2026-12-11-PaperAssist-V02-Bulk数值复现与单细胞Worker复测.md)。[复测素材来源及上传件](<C:/Users/86182/Desktop/PaperAssist 测试素材/2026-12-10 正式站验收/V03-复测素材来源.md>)。

## 逐项复测

普通统计从分析员“执行分析”进入，上传工作簿并完成解析、质控，再选择方法和来源。确认分析计划后从“统计结果”执行。结果可以作为图表工作台和研究单图的固定来源。[三种方法的界面及测试](../../../script/.runtime/v03-local-20261211/statistics/frontend-checks.md) · [统计输入与独立复算口径](../../../script/.runtime/v03-local-20261211/statistics/inputs.md)。

### V03-01 二元 Logistic 回归

**通过本地 HTTP、Worker 和下载复测。** 公开 Palmer Penguins 工作簿共 344 行。核对原件及质控后纳入 333 行，其中正类 168。按物种校正后，体重每增加 1 克的 OR 为 1.00740009，95% CI 为 1.00579386–1.00900888，AIC 为 220.09328。回归系数、协方差、诊断和排除行与独立似然计算一致。工程结论限于这组观察数据。

- 本地项目 `dbe1437f-2b3e-48ac-963b-974d84c83fb9`，统计运行 `4b8a8e2a-047d-4207-8691-3e384a7987c2`。[统计结果](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic/result-from-api.json) · [独立复算](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic/independent-recalculation.json) · [图表工作台投影](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic/workbench-projection.json)。
- 报告绑定固定运行后，事实和表格预览可取。缺已保存正文时，正式导出按当前规则返回 HTTP 409 `reader_report_narrative_required`，未发布文件。[报告预览和导出检查](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic/report-preview-and-export-gate.json)。V03 未重生成模型正文，未通关正式统计报告下载。

**本轮修复。** 分析员在“研究单图与组图”用固定 Logistic 运行生成中文森林图，实际下载中对数刻度的负号显示成方框。原来对全图使用的中文字体缺 U+2212。修复后数学刻度保留 Matplotlib 的字体，含中文的文字仍用原中文字体。基于同一统计运行重新生成图件 `a1ff4930-b0cf-5ec4-bbb5-4f8bccff5cfe`，下载 PNG、TIFF、SVG 核对，原图和统计版本均保留。版本化回归先失败后通过，相关测试 41 项通过。

[原始缺字图](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic/original-statistics-panel.png) · [修复后 PNG](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic-font-fixed/local-figure.png) · [TIFF](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic-font-fixed/local-figure.tiff) · [SVG](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic-font-fixed/local-figure.svg) · [图件版本回执](../../../script/.runtime/v03-local-20261211/statistics/e2e/logistic-font-fixed/verification.json)。

### V03-02 ROC / AUC

**公开样例通过本地 HTTP、Worker 和下载复测。** 用同一工作簿的体重原值作评分。333 条有效观察中正类 168、负类 165。按配对排序独立复算，261 对同分计为 0.5，AUC 为 0.75200216。94 个阈值点的灵敏度和特异度一致，探索模式不显示 DeLong 区间，返回 `evaluation_role_not_independent`。打开实下的 ROC 图，核对曲线方向、两轴和参考对角线。AUC 精确值在统计表中查看。

- 本地项目沿用 Logistic，运行 `f947ee8d-c240-49e8-a8b5-b349adb32041`，图件 `a645789e-e9ce-5dad-870f-5cd25beb59d0`。[统计结果](../../../script/.runtime/v03-local-20261211/statistics/e2e/roc/result-from-api.json) · [ROC PNG](../../../script/.runtime/v03-local-20261211/statistics/e2e/roc/local-figure.png) · [独立复算](../../../script/.runtime/v03-local-20261211/statistics/e2e/roc/independent-recalculation.json)。
- 独立评估分支另以 6 正、6 负的合成工作簿实跑。AUC 为 0.81944444，DeLong 95% CI 为 0.57054798–1.00000000，10 个阈值点与独立复算一致。结果只作为计算分支的验证。运行 `692567f0-2a2b-4c23-a0dd-f170111b3cbd`。[合成样例统计结果](../../../script/.runtime/v03-local-20261211/statistics/e2e/roc-delong-synthetic/result-from-api.json) · [合成样例独立复算](../../../script/.runtime/v03-local-20261211/statistics/e2e/roc-delong-synthetic/independent-recalculation.json)。

### V03-03 Kaplan–Meier 生存分析

**通过本地 HTTP、Worker 和下载复测。** 用无患者资料的固定合成工作簿检验右删失、同一时间事件及删失和未达到中位数。每组 6 条。A 组 3 事件、3 删失，中位数 3 天，期末生存率 0.30。B 组 1 事件、5 删失，观察期内未达到中位数，期末生存率 0.75。风险人数、事件、删失和 Greenwood log–log 区间逐时点与独立复算一致。

- 本地项目 `be4fb207-6117-4ebf-9a13-2b3003a0297c`，运行 `68d8422c-5440-43c5-9ea0-93d657289326`，图件 `6bae8024-7717-561a-996c-d124defcb9f8`。打开下载件确认两组阶梯线、天数和组样本量。风险集、删失数和区间保留在统计表。本轮范围为分组描述，无 log-rank 或 Cox 结论。
- [统计结果](../../../script/.runtime/v03-local-20261211/statistics/e2e/kaplan-meier/result-from-api.json) · [KM PNG](../../../script/.runtime/v03-local-20261211/statistics/e2e/kaplan-meier/local-figure.png) · [独立复算](../../../script/.runtime/v03-local-20261211/statistics/e2e/kaplan-meier/independent-recalculation.json) · [三种统计的图件和报告记录](../../../script/.runtime/v03-local-20261211/statistics/acceptance.md)。

### V03-04 Slingshot 拟时

**通过本地浏览器、Worker 和下载复测。** 分析员进入已提交的“拟时分析”任务，打开固定单细胞处理结果，再从“配置 Slingshot 拟时分析”选择 PCA、根聚类和依据。客户提交 MTX 原件，分析员确认导入和质控。当前运行能力可用，错误根聚类预检以 `trajectory_root_missing` 阻止执行。

- 用 [GSE72857](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE72857) 的 [Paul15](https://doi.org/10.1016/j.cell.2015.11.013) 原始整数计数，保留原 1Ery–6Ery 和 7MEP 标签共 1,262 个细胞、3,451 个基因。经固定 PCA 和重新聚类得到 8 个聚类。按预定的参考标签比例规则选簇 `1` 为根，簇内有 44/178 个 7MEP。模型拟时仅作相对坐标。
- 首次运行用实际分析员页面提交返回 HTTP 202。R 4.4.3、Slingshot 2.14.0 已完成，产出 3 条分支、3,786 行细胞与分支记录、450 个曲线点。每个细胞至少在一条分支有拟时和有效权重。独立打开轨迹表、曲线表、原始 R 结果和 1440 × 900 PNG，11 个下载成员均核对哈希。
- [首次计算回执](../../../script/.runtime/v03-local-20261211/single-cell/trajectory/verification-summary.json) · [轨迹表](../../../script/.runtime/v03-local-20261211/single-cell/trajectory/slingshot-trajectory_results.tsv) · [轨迹 PNG](../../../script/.runtime/v03-local-20261211/single-cell/trajectory/slingshot-topic_plot.png) · [独立下载检查](../../../script/.runtime/v03-local-20261211/single-cell/trajectory/download-independent-checks.json)。

**本轮修复。** 在分析员的 Slingshot 配置或结果页切换 English，公共配置标题、根聚类字段和相对拟时说明仍有中文。期望文案随界面语言变化且保留所选根、运行参数和下载数据。修复使用现有翻译字典，范围为通用专题配置控件及 Slingshot 专属配置与结果说明。算法、权限和数据保存逻辑保持原样。两个用例先在原代码复现，再用修订代码通过。含相邻入口的定向测试 38 项通过，证据见 [修复前测试](../../../script/.runtime/v03-local-20261211/browser/slingshot-i18n-before.log) 和 [修复后测试](../../../script/.runtime/v03-local-20261211/browser/slingshot-i18n-after.log)。

- 用修订界面重新提交，刷新后恢复原任务回执，打开成功版本并从页面下载轨迹表。下载哈希 `06183541593263683f736c9e88cd4b0036d2123cb39a64eb1f6bbfa778f7d522` 与结果清单一致。本地项目 `fa263e38-6970-46d9-a225-d9ecb49eae72`，结果 `3e7eb16a-dfcd-5a64-ab4e-c0fa9a7ee542`。[真实浏览器回执](../../../script/.runtime/v03-local-20261211/browser/trajectory-result.json) · [英文配置截图](../../../script/.runtime/v03-local-20261211/browser/trajectory-setup-en.png) · [重新计算及下载回执](../../../script/.runtime/v03-local-20261211/single-cell/trajectory-retest/verification-summary.json)。

### V03-05 单细胞富集

**通过。** 分析员从已确认的单细胞富集需求进入供者差异结果，选择“配置本地 ORA 富集”，加入已发布的本地基因集，预检并提交。回到固定计划回执刷新，打开已发布结果，在浏览器下载 TSV。GSEA 排序富集另外通过真实 HTTP 和 Worker 完成，使用同一个固定差异结果和基因集版本。

- 复用 [GSE96583](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE96583) 的配对子集和原作者 CD4 T 标签。4 个完整供者对，共 429 个细胞和 4,335 个受检基因。基因集取 [Reactome 官方 GMT](https://reactome.org/download-data) 预定的六条通路，用原 features 中唯一对应的 HGNC 名称映射 Ensembl ID。映射和许可见 [素材来源](<C:/Users/86182/Desktop/PaperAssist 测试素材/2026-12-10 正式站验收/06 单细胞 RNA-seq/V03-单细胞素材来源.md>)。
- ORA 检验 6 个条目，背景为 4,335 个受检基因，前景为 74 个过阈值基因。独立从原表重建基因集合、计算超几何右尾 P 和 BH q，逐行一致。GSEA 下载的 4,335 个基因有符号排序逐项与原差异表一致。两种条件与捕获混杂，本轮不给出因果结论。
- 本地项目 `d5932114-dee2-463c-931c-02666e6fab30`，差异版本 `d0231f6a-bb6c-56cb-8520-864c0fca90b7`，ORA 结果 `d1223d03-5894-57b2-95c9-8cc8095b26bf`，GSEA 结果 `a498c815-37e1-5db3-8144-9ab394b02627`。
- [浏览器结果截图](../../../script/.runtime/v03-local-20261211/browser/ora-result.png) · [浏览器下载回执](../../../script/.runtime/v03-local-20261211/browser/ora-result.json) · [ORA TSV](../../../script/.runtime/v03-local-20261211/single-cell/enrichment/ora-enrichment_results.tsv) · [GSEA 完整排序 TSV](../../../script/.runtime/v03-local-20261211/single-cell/enrichment/gsea_prerank-gsea_ranking.tsv) · [独立复算](../../../script/.runtime/v03-local-20261211/single-cell/enrichment/download-independent-checks.json) · [队列和结果回执](../../../script/.runtime/v03-local-20261211/single-cell/enrichment/verification-summary.json)。

**本轮修复。** 已发布 ORA 页把已知的 `derived` 推断范围显示成“推断范围待核对”。ORA 和 GSEA 现在标为“基于上游固定结果”。同时补齐结果页标题、范围提醒和完整结果表的中英文显示，原始列名和值保持不变。原浏览器截图保留旧表现。最后用已保存的真实结果响应和已校验哈希的下载表，在重建后的浏览器页面复核 Slingshot 和 ORA 显示。这一步复用了结果，没有重新计算。

[修复前测试](../../../script/.runtime/v03-local-20261211/browser/enrichment-scope-before.log) · [结果表修复前测试](../../../script/.runtime/v03-local-20261211/browser/result-table-i18n-before.log) · [修复后测试](../../../script/.runtime/v03-local-20261211/browser/targeted-verified.log) · [保存结果的浏览器复查](../../../script/.runtime/v03-local-20261211/browser/saved-result-replay.json) · [英文 ORA 范围](../../../script/.runtime/v03-local-20261211/browser/ora-scope-verified-en.png) · [英文 Slingshot 表格](../../../script/.runtime/v03-local-20261211/browser/trajectory-table-verified-en.png)。

### V03-06 多组学整合

**通过本地 HTTP 和 Worker 复测。** 分析员从项目的“执行分析”进入“差异、通路与候选筛选”，在“新计划类型”选“多组学与跨数据整合”。先分别导入两层数据和样本标签，再确认两个对应表和分析计划，执行并下载固定结果。分析员入口有定向组件测试，客户自助需求菜单里的多组学仍为建设中。

- 复用 [Xia 等人的公开酵母数据](https://doi.org/10.1038/s41467-022-30513-2)，项目编号 `PRJNA523289` 和 `PXD012891`。mRNA 和蛋白分别导入 1,429 个对象和 9 个生长条件，两个版本合计 25,722 个数值与来源逐格一致。发布 18 行样本对应及 3 行对象对应。
- 按原生长条件对齐三对对象，27 行下载配对值与原数据一致。`YHR056C`、`YAL060W`、`YAL054C` 的 Pearson r 分别为 −0.38485688、0.78842924、0.98994740，与独立计算一致。每对 9 个条件，独立样本数、P 和 BH q 均为空，没有将生长条件当作同一批生物个体。
- 未确认映射的预检提示 `mapping_confirmation_required`。所传信息无法证明独立样本时，推断模式被 `independent_units_not_resolved` 阻止。客户的计算预检为 HTTP 403，未确认计划的运行请求为 HTTP 422。
- 本地项目 `19a56b11-c172-4d01-afc5-4b612078591f`，描述结果 `687d16cd-13f3-5e05-9afb-2e631fb86989`。[完整回执](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144618/integration/receipt.json) · [相关表](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144618/integration/integration-descriptive-integration_correlations.tsv) · [原始配对值](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144618/integration/integration-descriptive-integration_input_rows.tsv) · [来源及处理](../../../script/.runtime/v03-local-20261211/bio-validation/inputs/input-provenance.json)。
- 从同一固定结果生成图件 `22222657-b87b-549f-a0bc-ed2e4a869e2f`，核对 16 个节点、24 条边，三条相关边均无方向。打开下载 [PNG](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144618/integration/integration-network-figure_png.png) 并验证 [SVG](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144618/integration/integration-network-figure_svg.svg)。共核对 [40 个下载成员](../../../script/.runtime/v03-local-20261211/bio-validation/integration-evidence-verification.json) 的响应、字节和哈希。公开资料未验证供体层推断，正向推断分支另以合成测试覆盖。

### V03-07 qPCR 验证

**通过本地 HTTP 和 Worker 复测。** 分析员从项目的“执行分析”进入“差异、通路与候选筛选”，在“固定设计差异比较”选择“qPCR 逐孔长表”。已有 qPCR 范围的需求可以从任务清单直接打开配置。本轮用公开长表核对上传、解析版本、比较预检、保存、确认、计算、结果表和固定图件。入口另有定向组件测试。

- 来源为 [Figshare RDML](https://doi.org/10.5522/04/29064815.v1) 的已核对逐孔长表。84 孔中纳入 32 孔，52 孔在审计表有明确排除记录。8 个样本组成 4 对，都是同一细胞系统的不同诱导批次。逐孔用量及配对演算独立核对，log2FC 为 0.07591425，FC 为 1.05402877，P 和 BH q 均为 0.01392990。结论限于该公开数据的工程对照。
- 客户提交计算预检返回 HTTP 403，分析员未确认的计划提交运行返回 HTTP 422。原 SASqPCR 文件缺逐孔必需列，预检返回 HTTP 422，作为负例保留。
- 下载 21 个成员，逐项验证 HTTP 状态、大小和 SHA-256。交付证据包含 [逐孔审计 TSV](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144510/qpcr/qpcr-comparison-qpcr_well_audit.tsv)、[比较 TSV](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144510/qpcr/qpcr-comparison-comparison_results.tsv)、[PNG](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144510/qpcr/qpcr-figure-figure_png.png) 和 [完整回执](../../../script/.runtime/v03-local-20261211/bio-validation/runs/20261211T144510/qpcr/receipt.json)。
- 本地项目 `f0eaa8c1-8625-41f7-9495-070573e5929b`，计算结果 `fb77e904-5a34-5a70-897f-d65595ec68a8`，图件结果 `ab5a0622-3f77-5b24-b11f-9db43af789ab`。

### V03-08 固定外部证据与候选矩阵

**受指派分析员闭环阻塞。** 现有外部证据需求条目可以打开“固定候选与类型化外部证据”。受指派分析员能上传和下载原文，能读取候选来源目录。新项目的来源目录为空，当前页面不显示登记入口，登记、版本目录、原文定位预览均返回 HTTP 404。客户需求没有独立外部证据选项，客户登记和发起候选运行返回 HTTP 403。管理员的运营入口没有这些客户项目的业务读取权限。维持现有权限，未将内部验证作受指派分析员通关依据。

**内部所有者的固定来源计算通过。** 用隔离项目登记 2 个来源快照、3 个证据版本，校验 15 段原文定位，固定两层数据后提交候选矩阵。任务完成后实际下载并打开 4 个结果成员。矩阵 6 行与 API 返回逐行一致，其中 3 行仅为背景、3 行原文未提及，无独立支持、系统验证或评分。保存为研究发现时继续标记 `external_result/unverified`。本地项目 `351e15b0-fc6d-46a2-993a-8a03fa3ad006`，结果 `85a3564f-4358-5617-ae41-ca0330923650`。

[角色及入口盘点](../../../script/.runtime/v03-local-20261211/external-evidence/entry-inventory.md) · [来源与许可](../../../script/.runtime/v03-local-20261211/external-evidence/source-provenance.md) · [候选证据表](../../../script/.runtime/v03-local-20261211/external-evidence/runs/pa_test_da6b284ae99048dcac4387051a14d4a4/candidate_evidence.tsv) · [独立下载检查](../../../script/.runtime/v03-local-20261211/external-evidence/download-verification.json) · [运行及角色回执](../../../script/.runtime/v03-local-20261211/external-evidence/runs/pa_test_da6b284ae99048dcac4387051a14d4a4/receipt.json)。PubMed 属于文献模块。隔离环境没有启用在线检索，本轮未验证生产配置或在线结果。

## 关闭入口、角色与语言

| 角色 | 页面与操作 | 状态 | 观察 |
| --- | --- | --- | --- |
| 客户 | 研究项目 → 选择需求，检查空间转录组、代谢组、基因组、多组学联合、肠道菌群 16S-rRNA | 通过 | 五项禁用并显示“建设中”。中文 → English → 中文，英文提示显示 Under construction，禁用状态一致。 |
| 客户 | 登录后读取同一测试项目的分析能力 | 通过 | 业务分析入口未开放给客户，能力读取返回 HTTP 403。 |
| 受指派分析员 | 分配给我的项目 → 打开 GSE96583 复测项目，读取分析能力 | 通过 | 项目能打开，能力请求 HTTP 200，Slingshot 在本地凭证下可用。 |
| 管理员 | 审核管理及项目分派，核对同一测试项目 | 通过 | 管理台可见，分派列表 HTTP 200。业务项目分析能力读取 HTTP 404。 |

[三角色浏览器回执](../../../script/.runtime/v03-local-20261211/browser/roles-result.json) · [客户中文截图](../../../script/.runtime/v03-local-20261211/browser/customer-closed-zh.png) · [客户英文截图](../../../script/.runtime/v03-local-20261211/browser/customer-closed-en.png) · [分析员截图](../../../script/.runtime/v03-local-20261211/browser/analyst-open-insights.png) · [管理员截图](../../../script/.runtime/v03-local-20261211/browser/admin-operations.png)。

## 复测收尾

- 前端定向测试 50 项通过，TypeScript 和 Vite 构建通过。普通统计界面另外通过 85 项组件测试，字体回归和相邻后端测试 41 项通过。qPCR 与多组学的数值和合同补测 38 项通过。
- 统计报告完成三个固定上下文的表格预览。目前没有匹配的已保存解释或详细解读，正式 Word、XLSX 和 ZIP 未生成。本轮无模型调用。
- V03 本地镜像未部署。停止本轮独有的接口、数据库与队列服务，保留下载件、截图、任务回执和测试日志。未暂存、提交、推送或修改生产权限。

[前端构建日志](../../../script/.runtime/v03-local-20261211/browser/frontend-build-verified.log) · [统计实际执行汇总](../../../script/.runtime/v03-local-20261211/statistics/e2e/summary.json) · [qPCR 和多组学索引](../../../script/.runtime/v03-local-20261211/bio-validation/README.md) · [隔离服务关闭记录](../../../script/.runtime/v03-local-20261211/receipts/owned-fixture-shutdown.log)。

## 下一批与剩余批次

| 批次 | 待做事项 |
| --- | --- |
| **V04 下一批** | 获准部署后，在正式站回归 B01–B05 和届时已实施的简化项，补验注册、密码、管理员治理和项目分派审计。用正式环境角色和正式站下载件确认。 |
| R01 | 毕业论文支持用最少材料生成工作稿，区分可选补充资料。 |
| R02 | 合并重复确认，保留一次确认并生成。 |
| R03 | 将分析核对完成与运行入口衔接起来。 |
| R04 | 简化 Word 和正式审核流程，复核 GS501 首开目录、长表、正式导出与 SCI 客户入口。 |
| R05 | Worker 按任务加载实际需要的 Python 和 R 依赖。 |

V04 和 R01–R05 未启动。外部证据若后续纳入常规交付，先明确证据登记的负责角色，再从新客户项目实测。提交、推送、部署和正式站实测按已约定的授权顺序执行。
