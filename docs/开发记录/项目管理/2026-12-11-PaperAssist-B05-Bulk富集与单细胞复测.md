# PaperAssist B05 Bulk 富集与单细胞复测

2026-12-11 · 分析员工作台 · [统一修复方案](2026-12-10-PaperAssist正式站统一修复方案.md) · [原验收问题清单](2026-12-10-PaperAssist正式站验收问题清单.md)

本批处理 PA-09、PA-10、PA-12，已完成本地专项复测，待用户验收。沿用原验收的公开资料，修复和复算在本地隔离环境进行。正式站的原 Bulk 验收结果仅用于只读对照。没有新增模型调用，未暂存、提交、推送或部署。

## PA-09 资源版本名与基因 ID

资源版本名中的斜杠原本由接口拒绝，页面只能收到通用格式错误。现在表单在版本名旁标明不支持的字符并禁用预检。资源预检、新建资源与新增版本接口返回固定的 HTTP 422 和 `bio_insight_resource_release_characters`，错误响应不回显填写的值。其它字段的验证规则保持。

矩阵导入把特征 ID 命名空间、参考版本、物种与上游处理方法摆在基本配置中。固定样本和差异结果入口展示已保存的命名空间及物种，选择基因集时也显示其命名空间。来源为 `unknown` 时，界面提示按原始资料核对后重新导入。差异计算和富集兼容性规则保持，仍可进入富集预检查看具体原因。

原项目 `acacbf5c-5ba1-4ab6-bbc5-3834a20cb306` 的只读记录保留了 GSE60450 的 `unknown` 与 `entrez_gene_id` 两份固定差异结果，以及正式验收当天的 ORA 和 GSEA 回执。复测使用原验收材料目录中的 `GSE60450-luminal-counts.tsv`、`GSE60450-luminal-samples.tsv` 和 `Mouse-GO-BP-entrez.gmt`。

本地隔离项目 `f9434c48-a0ef-47e5-8514-46a26ece11ce` 使用同一份 GMT。以含斜杠的版本名预检返回指定 422。改用连字符后资源任务成功。登记为 `unknown` 时，原始 counts 导入、质控和 DESeq2 均成功，ORA 和 GSEA 预检均返回 `namespace_mapping_required`。

按资料登记 `entrez_gene_id` 后，DESeq2、ORA 和 100 次置换的 GSEA 均成功。双方原始 counts、样本表、GMT 的 SHA256 完全相同。两份富集 TSV 已通过应用接口下载，已解析并核对文件哈希。

| 结果 | 本地重算 | 原正式验收 |
| --- | --- | --- |
| DESeq2 可计算行 | 16,880 | 16,874 |
| ORA（q ≤ 0.05） | 1,869 项中 98 项 | 1,870 项中 98 项 |
| GSEA（FDR ≤ 0.05） | 1,869 项中 14 项 | 1,870 项中 17 项 |

GSEA 排名输入的差异已出现在上游 DESeq2。原项目额外附了基因注释，并用了 `display_library_size` 展示归一化。本地使用默认处理配方。两轮 DESeq2 都读取原始计数层，运行环境摘要也不同。尚未在同一镜像、同一配方下厘清数值差异。此次复测确认流程、兼容性和结果下载。

[原项目固定结果回执](../../../script/.runtime/b05-local-20261211/pa09/production-a12.json) · [原输入与模型口径](../../../script/.runtime/b05-local-20261211/pa09/production-a12-basis.json) · [本地 A12 回执](../../../script/.runtime/b05-local-20261211/pa09/local-a12-receipt.json) · [ORA TSV](../../../script/.runtime/b05-local-20261211/pa09/local-ora-results.tsv) · [GSEA TSV](../../../script/.runtime/b05-local-20261211/pa09/local-gsea_prerank-results.tsv)

## PA-10 GO 富集点图

带色条的点图使用 Matplotlib 的约束布局。长词条、标题、坐标刻度和色条共同参与排版。画布尺寸、数据筛选、排序、点大小与配色口径保持。

用正式站 A12 的固定 ORA 表重绘。旧代码重绘的两张 PNG 与正式原件逐字节相同。修复版由 Linux 科学 Worker 重绘，两张 PNG 都已实际打开，标题、Top 15 长词条、GeneRatio 刻度和 `-log10(q_value)` 色条标题完整。保持 `q ≤ 0.05`、Top 15、300 DPI。

| 宽高 | 画布 | 实际结果 |
| --- | --- | --- |
| 7×5 英寸 | 2100×1500 | 旧版色条标题超出约 29.60 像素。修复版右侧实际留白 14 像素 |
| 9×5 英寸 | 2700×1500 | 修复版右侧实际留白 16 像素 |

1,870 条绘图数据的 SHA256 与正式原件一致，所选 15 项的顺序、横坐标、颜色数值和点大小逐项一致。TIFF 可解码，SVG 画布尺寸已核对。

同一隔离项目也用本地重算的 ORA 表分别提交两种尺寸的导出任务。两次任务都成功，PNG 和绘图数据通过应用接口下载并打开校验。右侧实际留白同为 14 和 16 像素。[应用下载回执](../../../script/.runtime/b05-local-20261211/pa09/local-a12-plots/a12-download-receipt.json)

[7×5 英寸 PNG](../../../script/.runtime/b05-local-20261211/pa10/a12-worker-7/figure_png.png) · [9×5 英寸 PNG](../../../script/.runtime/b05-local-20261211/pa10/a12-worker-9/figure_png.png) · [边界、排序和哈希回执](../../../script/.runtime/b05-local-20261211/pa10/a12-layout-verification.json) · [最终代码的 Worker 回执](../../../script/.runtime/b05-local-20261211/pa10/a12-worker-final-receipt.json)

## PA-12 固定人工注释标签

单细胞供者差异配置从选定的固定人工注释读取版本与标签名称。重名时显示 ID 片段，片段仍重合时显示完整 ID。表单提交及配对计算继续使用原标签 ID。读取新注释版本时，页面使用该版本的标签，历史版本仍可按原名复查。

在隔离项目 `4cb5d3b2-3e00-44ea-8c57-47983bd1ec53` 复用 GSE96583 原验收子集。原始矩阵与两次公开捕获对应的 1,200 列、35,635 个特征逐项相符。客户确认两组八样本后，分派分析员固定研究设计、供者表、处理结果及「GSE96583 原作者细胞类型」v1。选择 `CD4 T cells` 时服务端预检确认 4 个完整供者对，`stim` 213 个细胞、`ctrl` 216 个细胞。

配对任务 `d509cb8a-5654-5c59-9d0a-7fa5ee433365` 成功，结果 `1cf5034c-cde0-5a14-a028-251ba5aa72da`。下载表保留 35,635 个特征，4,335 个进入检验且都有合法 P 值。按 8 个供者×条件分组从原计数独立重聚合，285,080 个整数值完全一致。BH 校正误差小于 `1e-12`。计算采用 `~ donor + condition`，设计秩 5，残差自由度 3。

已在指派分析员的本地浏览器会话中按名称勾选 `CD4 T cells`，看到第 1 版和两组细胞数。预检提交了原标签 ID、固定注释版本和选中的原条形码。用显示名或未绑定的合法 UUID 替换原标签 ID 时，预检返回 `annotation_label_unknown`。随后打开同一份已成功结果并核对页面，无重复计算。

本地旧镜像缺少 R 接口，专项复测只在测试子进程省去本任务未用的 Propeller 预热。保留真实 PyDESeq2 运算、隔离执行、产物校验和发布。正式 Worker 的完整启动与门证仍待发布环境复核。
原数据的捕获批次与条件完全混杂，配对结果用于验证平台行为。

[原始输入核对](../../../script/.runtime/b05-local-20261211/pa12/original-source-verification.json) · [配对预检](../../../script/.runtime/b05-local-20261211/pa12/comparison-api-preview.json) · [任务回执](../../../script/.runtime/b05-local-20261211/pa12/comparison-worker-receipts.json) · [下载 TSV](../../../script/.runtime/b05-local-20261211/pa12/result-comparison_results.tsv) · [独立复算回执](../../../script/.runtime/b05-local-20261211/pa12/paired-result-independent-verification.json) · [浏览器回执](../../../script/.runtime/b05-local-20261211/pa12/browser-result.json) · [选标签截图](../../../script/.runtime/b05-local-20261211/pa12/pa12-analyst-label.png) · [预检截图](../../../script/.runtime/b05-local-20261211/pa12/pa12-analyst-design.png) · [结果截图](../../../script/.runtime/b05-local-20261211/pa12/pa12-analyst-result.png)

## 自动化复测

- 前端 602 条通过，覆盖资源字段、固定差异和富集配置、矩阵导入、单细胞标签、错误码及中英文提示。TypeScript 与 Vite 构建通过。[测试记录](../../../script/.runtime/b05-local-20261211/pa09/frontend-final.log) · [构建记录](../../../script/.runtime/b05-local-20261211/pa09/frontend-verified-build.log)
- Linux 的 46 条资源、定量生命周期、Bulk 富集及布局测试通过。定量导入、Bulk 模型、Bulk 展示与富集的运行回执均由本次源码生成。[后端测试](../../../script/.runtime/b05-local-20261211/pa09/backend-final.log) · [定量导入](../../../script/.runtime/b05-local-20261211/pa09/tabular-runtime.json) · [Bulk 模型](../../../script/.runtime/b05-local-20261211/pa09/bulk-model-runtime.json) · [Bulk 展示与富集](../../../script/.runtime/b05-local-20261211/pa09/bulk-display-runtime.json)
- 单细胞的 40 条后端测试通过，包含固定注释版本和旧版本读取。[测试记录](../../../script/.runtime/b05-local-20261211/pa12/backend-green.log)

## 剩余待验证事项

- **修复版上线后的正式站回归。** 重新生成与发布代码一致的生信运行回执。用原验收资料验证分析员可见的预检、任务终态、单细胞固定版本和导出下载。沿用 B01 至 B04 的验收记录复查对应入口。由用户另行确认提交、推送和部署。
- **Bulk 数值复现。** 用与正式站相同的镜像和处理配方复查 6 条 DESeq2 可计算记录差异及 GSEA 显著项数量。保留原已发布结果和绘图数据。
- **前轮验收留项。** 毕业论文盖章版入口及跨阅读器目录、分页差异见 [B03 记录](2026-12-11-PaperAssist-B03-材料定位与Word复测.md)。期刊适配 Word、单独审稿回复 Word、其它统计模型、高级分析及管理员写操作见[原验收问题清单](2026-12-10-PaperAssist正式站验收问题清单.md)。本批未扩大这些范围。
