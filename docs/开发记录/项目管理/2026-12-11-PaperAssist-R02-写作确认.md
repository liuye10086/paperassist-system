# PaperAssist R02 写作确认

## 范围与实施计划

SCI 研究和毕业论文客户入口先准备冻结预览。这一步免费。预览同屏显示材料、接收方、外部保存范围和预计费用。客户用一次「确认并生成」发起授权和写作。SCI 综述保留原有的一步提交。返修、续写、正式审核和 Word 排版不在本批范围内。

- 先复现旧确认页依赖复选框，以及不开启写作 Skills 时未向客户展示预览的情况。
- 统一 `SciDraftGenerator` 和 `CustomerWritingConfirm` 的文字与操作，检查取消后能否复用上次冻结材料。`submitPaperDraft` 沿用准确的预览 ID、SHA-256、授权和幂等键。
- 在本地浏览器分别复测 SCI 研究和毕业论文，从查看材料到实际提交及回执恢复。核对授权次数、冻结材料的绑定和任务终态。用定向测试验证 SCI 综述的一步提交。

实施范围为当前本地工作区。正式站、提交、推送和部署继续等待授权。

## 修改内容

- SCI 研究和毕业论文入口改为「核对写作材料」。核对页展示冻结版本、发送和未外发内容、适用的写作规则、服务商、保存范围和预计费用。删掉复选框。一次点击「确认并生成」即授权并提交。开启和关闭写作 Skills 时均使用同一流程。SCI 综述保留原有的一步提交。
- 取消时保留已准备的版本，下次可继续核对。只有实际发送写作请求时才记录回执待查询。提交结果未知时先查原回执，继续提交沿用原幂等键。
- 材料在授权后发生变更时，后端在创建任务前明确返回预览失效，页面允许按当前材料重新核对。旧版会话中的确认记录也可以在查无任务后返回修改。

## 本地复测

Chrome 使用本地前端构建、FastAPI 和隔离 PostgreSQL。写作任务真实入库，使用同一 Worker 处理器执行，模型响应由固定测试替身提供。未触发外部请求或实际计费。此前已做的 Word 下载和排版验证见 [R01 记录](2026-12-11-PaperAssist-R01-毕业论文工作稿.md)。本批未重跑 Word 排版、正式队列或正式站。

### 自动化回归

- [前端定向测试](../../../script/.runtime/r02-local-20261211/frontend-final.log) 10 个文件、761 项通过。包含取消、连续点击、冻结材料与授权不符、预览失效、未知回执及 SCI 综述的一步提交。
- [后端写作 API](../../../script/.runtime/r02-local-20261211/api-final.log) 38 项通过。包含冻结材料变更时拒绝创建任务、授权边界和已有回执恢复。
- [TypeScript 检查和 Vite 构建](../../../script/.runtime/r02-local-20261211/build-final.log) 通过。[定向 lint](../../../script/.runtime/r02-local-20261211/lint.log) 无错误。既有入口包体积警告和文献分页的 React lint 警告未纳入本批。

### 浏览器证据

| 路径 | 复测结果 | 证据 |
| --- | --- | --- |
| SCI 研究 | 核对上传文档的固定摘录及费用，在中英文界面均可看到唯一确认按钮。确认后只创建一条授权和一条写作任务。刷新保持同一任务，终态成功并可读正文。 | [中文](../../../script/.runtime/r02-local-20261211/sci-preview.png) · [English](../../../script/.runtime/r02-local-20261211/sci-preview-en.png) · [任务](../../../script/.runtime/r02-local-20261211/sci-receipt.json) · [正文](../../../script/.runtime/r02-local-20261211/sci-result.png) |
| 通用毕业论文 | 只填项目名称即可核对材料。取消和刷新后复用同一冻结预览。模拟回执响应丢失，刷新后找回原任务，没有重复写作。终态成功，原有待补提示仍可见。 | [回执未知](../../../script/.runtime/r02-local-20261211/general-lost-reply.png) · [恢复的回执](../../../script/.runtime/r02-local-20261211/general-receipt-reloaded.png) · [任务](../../../script/.runtime/r02-local-20261211/general-receipt.json) · [工作稿](../../../script/.runtime/r02-local-20261211/general-result.png) |
| GS501 校模稿 | 核对结果表、选中文献和冻结的写作规则。取消后复用原预览。一次确认启动原有分章计划，刷新仍显示同一任务，分章执行成功并可读正文。 | [确认页](../../../script/.runtime/r02-local-20261211/GS501-preview.png) · [回执](../../../script/.runtime/r02-local-20261211/GS501-receipt-reloaded.png) · [任务](../../../script/.runtime/r02-local-20261211/GS501-receipt.json) · [正文](../../../script/.runtime/r02-local-20261211/GS501-result.png) |
| 确认期间材料更新 | 预览显示与题目不同的研究主题。冻结后模拟从另一页更新稿件。确认时收到明确的预览失效提示，数据库没有写作任务或模型调用。刷新后可按新版本重新核对。 | [页面提示](../../../script/.runtime/r02-local-20261211/stale-rejected.png) · [版本及拒绝回执](../../../script/.runtime/r02-local-20261211/stale-receipt.json) |

[Chrome 日志](../../../script/.runtime/r02-local-20261211/browser-final.log) 4 条通过。[本地复测脚本](../../../script/.runtime/r02-local-20261211/test_r02_browser.py) 复用了 R01 留存的校模和测试数据，截图与回执保存在本地。

## 下一批与剩余批次

| 批次 | 范围 |
| --- | --- |
| R03 | [Bulk 核对、运行及单独保存已完成本地复测](2026-12-11-PaperAssist-R03-Bulk核对与运行.md)。 |
| **R04 下一批** | 工作稿直接下载，简化正式审核、采用及 Word 导出。复查 GS501 在 Word 和 WPS 首次打开时的目录、长表、图文分页和尾页，并核对 SCI 客户入口。 |
| R05 | Worker 按任务加载 Python 或 R 依赖，纯 Python 任务无需等待 R 预热。 |

[V04 正式回归](2026-12-11-PaperAssist-V04-正式站回归记录.md) 继续单独跟踪。本轮未提交、推送或部署。
