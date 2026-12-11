# PaperAssist R04 正式审核与 Word

记录日期 2026-12-11。本批按已确认的 R04 方案实施。

## 实施与复测范围

1. 从客户「文献与初稿」直接下载选中工作稿。可采用的固定稿件在同页进入正式审核，沿用现有科学审核、语言审核、采用和 Word 导出。采用后留在当前稿件，刷新恢复已保存结果。
2. 同一写作请求复用服务端已封存的审核。改动语言清单时，原字句、位置、目标语言和所用图件一致的核对项继续沿用，改动项重新确认。旧模板、未完成工作稿、不同版本和权限继续由服务端核对。
3. 复用 V01 资料和锁定的校模渲染器。实际下载 GS501 Word，复查 Word 和 WPS 首次打开的目录页码、图文、跨页表格和尾页，核对 SCI 客户入口和现有限制。

## 本次改动

- 毕业论文「文献与初稿」保留所选版本的直接 Word 下载。完成稿可在同页进入科学核对和语言核对，采用后自动准备本版 Word。失败和待处理状态仍显示在本页。
- 同一写作请求可从服务端恢复已封存科学、语言审核。科学审核已完成时默认收起细节，仍可展开修改。工作稿已有的英文题名和各摘要关键词进入语言核对时直接带入。部分项改变后，只有位置、文字、目标语言和所用图片等信息均匹配的语言决定才可沿用。跨科学审核记录复用时，仍需按新记录封存并明确采用。
- 采用后按固定版本读取 Word。学校审核已固定文件时省去客户侧额外的导出预览，继续走现有服务端校模、来源和任务核验。已生成的交付文件按原版本回读。
- 简化流程的工作稿和新制正式稿都按已固定的 GS501 校模原件选择版式，保留学校确认记录。统一正文行高、结果表宽度和表内行高。满宽图的显示宽度上限为正文宽度的 96%。经 Word 和 WPS 对照，为宽横图及图注预留合适的合计高度，必要时等比缩小横图。竖图和配长图注的图件保留原有分页方式。图片字节和图注保持原样。语言核对只读取目录条目的标题文字，Word 保留自动生成的页码。官方封面、声明、审批表、签名和留空栏目依旧保留。新正式稿使用 `bsu_gs501_pagination_v4`，旧审校件继续读取原文件。
- SCI 客户的原稿 Word 下载保留。正式审核及采用、期刊适配、独立审稿回复沿用已有权限。

## 已有复测证据

| 检查 | 结果 |
| --- | --- |
| 客户与稿件前端 | 84 个测试文件、852 项通过，包含同版恢复、慢网络下手动恢复已保存记录、失去回执后的继续入口、只复用未变项、带入工作稿标题和关键词，以及采用后不重复预览。TypeScript 与前端构建通过。 |
| 初稿读取接口 | 11 项通过，包含 SCI 原稿可下载及正式审核入口的权限边界。 |
| 排版与缓存后端回归 | 121 项通过，1 项 Linux 专属解析隔离用例在 Windows 跳过。 |
| 学校写作及版式选择 | 33 项通过，覆盖同一模板原件用于新正式稿、其它模板保持原路径，以及旧通用审校结果读取原版式。 |
| SCI 客户实际浏览器 | 中英文界面均显示初稿下载，已打开本地下载件并核对正文和图。期刊适配、独立审稿回复以及 SCI 正式审核保持原权限。 |
| 已冻结 Word | 用同输入分别验证旧、新正式渲染标识和缓存键。关闭渲染后，两份已固定文件仍能原样读回。 |
| GS501 85 行 × 6 列长表样稿 | 工作稿与正式稿在 Word、WPS 各为 20 页，首次打开目录 12 项均匹配。结果表跨页重复表头，85 行完整，尾页无空白。用最终版渲染器重新生成的两份样稿分别与实机检查文件逐字节一致。 |

[前端日志](../../../script/.runtime/r04-local-20261211/frontend-final-v4.log) · [构建日志](../../../script/.runtime/r04-local-20261211/frontend-build-final-label.log) · [初稿接口日志](../../../script/.runtime/r04-local-20261211/api-draft-final.log) · [校模选择回归](../../../script/.runtime/r04-local-20261211/gs501-profile-verified.log) · [SCI 浏览器回执](../../../script/.runtime/r04-local-20261211/sci-customer-receipt.json) · [SCI 下载件](../../../script/.runtime/r04-local-20261211/sci-customer-working.docx) · [长表正式样稿 Word 报告](../../../script/.runtime/r04-layout-20261211/reports/gs501-stress-v2-formal-word.json) · [长表正式样稿 WPS 报告](../../../script/.runtime/r04-layout-20261211/reports/gs501-stress-v2-formal-wps.json) · [85 行核对记录](../../../script/.runtime/r04-layout-20261211/reports/gs501-stress-v2-formal-table-markers.json)

[排版核对摘要](../../../script/.runtime/r04-layout-20261211/reports/layout-summary.md) · [排版回归日志](../../../script/.runtime/r04-layout-20261211/pytest-v4-final.log) · [长表样稿与旧冻结稿字节核对](../../../script/.runtime/r04-layout-20261211/reports/stress-v4-cache-readback.txt)

## GS501 本地浏览器复测

本地测试项目「【本地复测】企鹅体重比较」使用已留档的 GS501 校方原件、Palmer Penguins 公开结果表和资料。项目 ID 为 `6ae7c427-c2f3-41fa-8797-29751ff71299`。客户从「文献与初稿」确认生成，刷新找回原任务，等待 15 个写作步骤完成。随后上传意见 Word，按该意见只修订引言。直接下载的工作稿含对应修订，其余章节保持一致。

同一稿件页完成 39 段科学核对，清空会话草稿并刷新后可从服务器恢复。语言核对带入英文题名和关键词，选用同一公开数据绘制的中文图，逐项核对清单。校方原表的 `UDC` 缩写通过现有局部例外功能保留。语言审核保存后，再次清空会话草稿并刷新，继续采用第 2 版并下载 Word。刷新重下的文件逐字节相同。整条流程只保存一次科学审核、一次语言审核，采用和导出各一次，额外导出预览为零。两次语言清单预览分别核对原图和中文图。

本地验证使用 Chrome、隔离的 PostgreSQL 和 FastAPI。写作复用离线回执，排队后调用现有任务执行函数并检查终态，实际大模型调用为零。RabbitMQ 派发和正式环境留待回归。旧合成图若没有可核对的语言记录，采用前仍需补相符的图件版本。本批样例用于核对版式和工作流。

[浏览器测试日志](../../../script/.runtime/r04-local-20261211/browser-r04-8.log) · [任务和下载回执](../../../script/.runtime/r04-local-20261211/browser-receipt.json) · [采用后页面](../../../script/.runtime/r04-local-20261211/06-adopted-and-word.png) · [实际工作稿](../../../script/.runtime/r04-local-20261211/03-customer-draft.docx) · [实际正式稿](../../../script/.runtime/r04-local-20261211/07-gs501-adopted.docx) · [刷新后下载件](../../../script/.runtime/r04-local-20261211/08-gs501-reloaded.docx)

## 实际下载件的排版

工作稿和正式稿在 Word 16.0.20625.20174、WPS 12.1.0.29690 和锁定的 LibreOffice 7.4.7 中均为 19 页。Word 和 WPS 首次打开、重排和手动更新后，18 项目录页码都对应实际章节。复查了前四页校方表单和空白签名栏、第 8 页图和图注、第 18 页结论及第 19 页参考文献区。图注、页脚完整，未发现空白物理页。部分章尾仅余少量正文，校模另起下一章的规则照旧。

这个实际案例没有选入已核实引文。工作稿尾页保留参考文献标题和页码，正式稿另显示待补充提示。跨页长表、带内容的参考文献和附录等尾页由独立工程样稿覆盖。

[工作稿排版核对](../../../script/.runtime/r04-layout-20261211/reports/browser-r04-v4-downloaded-working-exact-download.json) · [正式稿排版核对](../../../script/.runtime/r04-layout-20261211/reports/browser-r04-final-adopted-exact-download.json) · [正式稿 Word 图页](../../../script/.runtime/r04-layout-20261211/page-renders/browser-r04-final-adopted-word/page-08.png) · [正式稿 WPS 目录](../../../script/.runtime/r04-layout-20261211/page-renders/browser-r04-final-adopted-wps/page-07.png) · [正式稿 WPS 尾页](../../../script/.runtime/r04-layout-20261211/page-renders/browser-r04-final-adopted-wps/page-19.png)

## 下一批与正式环境回归

- **R05 是最后一批流程简化。** Worker 按实际任务加载 Python 或 R 依赖，纯 Python 的 PyDESeq2 跳过 R/Propeller 预热。保留进程隔离和环境版本记录，并在标准 Worker 分别复测两类任务。
- [R05 本地实现和标准 Worker 复测记录](2026-12-11-PaperAssist-R05-Worker按任务加载依赖.md)已补齐。
- [V04 正式环境回归](2026-12-11-PaperAssist-V04-正式站回归记录.md) 继续单独跟踪。本批未在正式站执行，未暂存、提交、推送或部署。
