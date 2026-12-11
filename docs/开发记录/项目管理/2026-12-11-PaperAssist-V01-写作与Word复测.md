# PaperAssist V01 写作与 Word 复测

2026-12-11 · 本地隔离复测

**毕业论文初稿、任务回执、刷新恢复和 Word 下载通过。** 修复了 PLOS ONE 正文双倍行距未能写入期刊适配 Word 的问题。WPS 首次打开 GS501 下载件仍有 8 个目录页码偏差。毕业论文正式审核、采用、盖章版及 SCI 两项导出仍缺客户入口，分别记录如下。

沿用 [B03 材料与 Word 复测](2026-12-11-PaperAssist-B03-材料定位与Word复测.md)的 GS501 校模、Palmer Penguins 结果表和图件、PMID 24599330 与 31843914。客户操作由本地浏览器访问本次构建，任务在隔离数据库中执行。模型正文和审稿意见使用明确标记的工程样例，本轮不评价真实模型写作质量。没有新增付费模型调用，没有改动正式站、正式账号或角色权限。

## 毕业论文

| 检查项 | 结果 | 实际复测 |
| --- | --- | --- |
| 客户提交、任务回执、刷新恢复 | 通过 | 在「第 5 步 文献与初稿」提交。任务排队时刷新，恢复同一任务，继续跟到成功和 39 段正文。 |
| 回传意见、只改指定章节、客户下载 | 通过 | 上传 Word 意见，指定「1 引言」。任务成功，页面显示前后差异，非目标章节及冻结结果组保留。实际下载 239,008 字节。 |
| GS501 在 Microsoft Word 16.0.20625 打开 | 通过 | 19 页。首次打开的目录页码与 18 个目标页脚全部相符。 |
| GS501 在 WPS 12.1.0.29690 打开 | 失败，手动更新后通过 | 19 页。首次打开时有 8 项比实际页码小 1。更新目录后，18 项页码与跳转目标全部相符。已在上轮归档件和本轮新下载件分别复现。 |
| 图文、表格、签章栏和尾页 | 部分通过 | 两个阅读器实排均无全空白页。第 16 个物理页（正文第 9 页）的图、图题和图注同页，三个校模表格完整。答辩、原创声明和授权表单保留，未填的签章和签名区域保持空白。第 10 个物理页正文只有两行。第 19 个物理页为参考文献页，GS501 工程正文没有引用锚点，只有参考文献标题。毕业论文正文长结果表跨页和带条目的 GS501 参考文献页未测。 |
| 客户正式审核、采用、模板迁移和盖章版 | 阻塞 | 在客户稿件页及旧 `view=school` 入口查找，实际进入稿件和修改对话，未出现逐段审核、采用、模板迁移或单独盖章版的入口。本轮未对这些入口恢复访问，未生成真实签章文件。 |
| 毕业论文正式审核、采用和模板迁移的后台链路 | 独立样例通过 | 用客户身份和锁定渲染器，在另一工程稿完成科学及语言审核、采用第 2 版、迁移第 3 版，保留原版。第 2 版实下件在 Word、WPS 均为 10 页，6 个目录页码相符，结果图与图题同页，参考文献末页可读。原 GS501 项目仅通过科学审核接口，组合图没有已知语言清单，未完成同一稿件的采用。提前采用返回 `409 manuscript_writing_language_required`。 |

本地项目 `947ced5d-91f7-470a-8bf2-b174ac83cace`，稿件 `89264155-c366-4339-a02e-2f063476229d`。初稿任务 `9f33c821-ce53-42e5-9cec-8cf634915100`，修改任务 `34912a6b-43e0-4a2b-b88a-e8ba3e95a24b`。

[刷新后任务](../../../script/.runtime/v01-local-20261211/thesis/00-reloaded-task.png) · [初稿](../../../script/.runtime/v01-local-20261211/thesis/01-initial-draft.png) · [回传及修订](../../../script/.runtime/v01-local-20261211/thesis/02-feedback-return-and-diff.png) · [旧迁移入口](../../../script/.runtime/v01-local-20261211/thesis/04-legacy-migration-route.png) · [任务与下载回执](../../../script/.runtime/v01-local-20261211/thesis/browser-receipt.json) · [GS501 客户下载件](../../../script/.runtime/v01-local-20261211/thesis/03-customer-draft.docx) · [正式采用工程下载件](../../../script/.runtime/v01-local-20261211/thesis/adopted-school-fixture.docx)

### WPS 目录偏差复现

1. 以客户生成并下载上述 GS501 Word。在 WPS 打开文件，查看目录，先不更新目录。
2. 目录的「3 研究设计」显示正文第 3 页，「参考文献」显示正文第 11 页。预期为第 4 页和第 12 页，与目标页脚一致。
3. 在 WPS 更新目录。两处恢复为第 4 页和第 12 页，其余 6 项偏差也消失。全篇仍为 19 页。

下载件带有锁定 LibreOffice 预排生成的目录缓存。该样例里 LibreOffice 与 Word、WPS 的分节分页有差异。原件已经设置打开时更新字段，另用只改外层目录字段更新标记的副本试验，WPS 首次打开仍使用同一缓存。本轮保留 Word 可更新目录和原有导出方式。建议在 R04 一并处理跨阅读器首次打开的校模兼容性。

[WPS 更新前截图](../../../script/.runtime/v01-local-20261211/native-office/wps/c16-new/before-toc-update.png) · [更新后截图](../../../script/.runtime/v01-local-20261211/native-office/wps/c16-new/after-toc-update.png) · [字段实测](../../../script/.runtime/v01-local-20261211/native-office/wps/c16-new/evidence.json) · [更新标记对照](../../../script/.runtime/v01-local-20261211/native-office/wps/c16-dirty-probe/evidence.json) · [Word 实排](../../../script/.runtime/v01-local-20261211/native-office/word/c16-new/pages/contact-sheet.png) · [WPS 实排](../../../script/.runtime/v01-local-20261211/native-office/wps/c16-new/pages/contact-sheet.png)

## SCI 期刊适配与独立审稿回复

| 检查项 | 客户入口 | 后台导出及下载件 |
| --- | --- | --- |
| C11 期刊适配 Word | **阻塞**。SCI 客户项目可读取期刊目录。打开旧期刊适配链接会回到「第 5 步 文献与初稿」，无适配按钮。适配接口返回 `403 customer_operation_forbidden`。 | **单条规则通过**。登记 [PLOS ONE 投稿指南](https://journals.plos.org/plosone/s/submission-guidelines)明确提出的正文双倍行距，经检查、适配、发布和下载，Word 正文行距为 2.0。原章节、结果组、参考文献和来源不变。实排 4 页，结果表跨第 1–2 页，图和图题同在第 3 页，尾页可读。其他投稿规则未验。 |
| C12 单独审稿回复 Word | **阻塞**。SCI 客户项目打开旧审稿回复链接会回到稿件页，无独立回复下载入口。旧多轮审稿输入接口返回 `403 customer_project_type_forbidden`。 | **内部旧链路通过**。验证轮次、修订、独立文档确认、导出任务成功及实下文件的 SHA-256。Word 实排 1 页，保留两条原意见、已完成改动和待补材料项。内部样件含审计字段，客户交付样式仍待复验。 |

SCI 客户入口复测项目 `446ba306-6833-4c03-8149-a6b8e41709a3`。用已有初稿的客户项目打开两种旧链接，等正文和修改对话显示后检查入口。C12 内部导出任务 `b768c157-e4ea-4f50-ae26-9b77b3749550`，文档 `f76c64e8-4dde-44d5-9832-7fe4501f73ac`。期刊适配样件 40,008 字节，独立审稿回复样件 38,084 字节。两者使用工程稿件和合成意见。

[C11 客户截图](../../../script/.runtime/v01-local-20261211/sci-journal-customer-route.png) · [C12 客户截图](../../../script/.runtime/v01-local-20261211/sci-reply-customer-route.png) · [入口与权限回执](../../../script/.runtime/v01-local-20261211/sci-customer-receipt.json) · [期刊适配 DOCX](../../../script/.runtime/v01-local-20261211/plos-one-adapted.docx) · [期刊适配 Word 实排](../../../script/.runtime/v01-local-20261211/native-office/word/plos-one/pages/contact-sheet.png) · [独立回复 DOCX](../../../script/.runtime/v01-local-20261211/sci-review-reply.docx) · [独立回复 Word 实排](../../../script/.runtime/v01-local-20261211/native-office/word/sci-reply-final/pages/contact-sheet.png) · [独立回复任务回执](../../../script/.runtime/v01-local-20261211/sci-reply-receipt.json)

## 修改与验证

- 期刊规则提取和确认支持 PLOS ONE 的正文双倍行距原句，保留原文、来源和部位。此前只识别带数值和单位的固定格式行。测试同时验证用同一句原文登记单倍行距或标题行距会被拒绝。[修复前复现](../../../script/.runtime/v01-local-20261211/plos-red.log) · [修复后测试](../../../script/.runtime/v01-local-20261211/plos-final.log)
- 更新旧返修集成测试里已移除的引用和写作夹具，保留毕业论文返修、Word、继续下一轮、模板迁移和隔离检查。按现行入口验证 SCI 客户访问旧审稿服务受限。[返修回归](../../../script/.runtime/v01-local-20261211/review-regression-final.log)
- [毕业论文客户浏览器](../../../script/.runtime/v01-local-20261211/thesis/browser-run.log) · [采用和迁移后台复测](../../../script/.runtime/v01-local-20261211/thesis/formal-api-final.log) · [SCI 客户浏览器](../../../script/.runtime/v01-local-20261211/sci-browser-final.log) · [SCI 内部回复及重试](../../../script/.runtime/v01-local-20261211/sci-reply-final.log)

本轮保持原客户入口和权限，未修改毕业论文起稿前置条件。完成定向复测，未跑全量回归。未暂存、提交、推送或部署。

## 后续批次

| 批次 | 待做事项 |
| --- | --- |
| **V02 下一批** | 用原矩阵、样本表和 GMT，在同镜像同配方下定位 Bulk DESeq2 6 行差异及 GSEA 显著项 14 对 17 的来源。用标准 Worker 跑单细胞配对至终态并检查实下结果，保留原发布数据。 |
| V03 | 补验 Logistic、ROC、生存分析和实际开放的轨迹、单细胞富集、多组学、qPCR、外部证据入口。对关闭或建设中的入口核对显示和权限。 |
| V04 | 获准部署后用正式站回归 B01–B05 和已实施的简化项，并补验注册、密码、管理员治理与分派审计。 |

流程简化 R01–R05 仍待实施。依次是毕业论文最少材料工作稿、一次确认并生成、分析核对并运行、Word 与正式审核、Worker 按任务加载依赖。建议 R04 同时复查 GS501 首开目录、长结果表和正式审核导出入口，并确认 SCI 期刊适配及独立审稿回复的客户入口安排。
