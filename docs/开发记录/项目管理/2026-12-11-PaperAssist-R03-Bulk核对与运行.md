# PaperAssist R03 Bulk 核对与运行

记录日期 2026-12-11。范围为分析员的 Bulk 差异分析计划。

## 实施与验收方案

1. 打开「检查与运行」即预检当前来源、模型和样本分组。展示最终纳入样本、配对、比较方向、模型及阻断原因。相同来源、参数和计划版本沿用已取得的预检，修改设计后重新核对。
2. 点击「核对并运行」提交确认版及已核对设计的摘要，再用确认版创建后台运行。已确认的同版计划沿用原确认版。保留服务端校验、原任务回执和请求查询。
3. 保留「保存不可变草稿版本」。此操作只保存计划。配对、分组方向或基因 ID 有实际问题时，给出要核对的字段。
4. 用定向前端测试和本地 Chrome 复测预检、保存、排队和结果读取。正式环境另按 V04 跟踪。

## 已实施

- Bulk 差异分析进入「检查与运行」时自动预检。核对样本、方向和模型后，点击底部操作栏的「核对并运行」，一次完成保存确认版和提交后台任务。原有任务幂等、请求回查和服务端校验沿用。
- 每个项目的浏览器会话保留最近一份预检。计划范围、版本、分析参数和固定来源一致时复用。只切换界面语言可沿用这份设计，改比较方向会重新预检。
- 单独保存仍只建草稿版本。配对、分组和基因 ID 相关阻断显示待核对项。打开已被更新的历史计划可以查看原设计，运行需打开最新版本。
- 详细样本表和已核对设计散列适用于当前共享模型 `shared_wald_v1`。原有旧模型保留它的结果和校验规则。未改质控、富集、绘图、统计方法或角色权限。

## 定向复测

- [前端回归](../../../script/.runtime/r03-local-20261211/frontend-final.log) 37 个文件、176 项通过。包含单击确认、连续点击、同版预检复用、修改方向、历史版本刷新、单独保存、切换界面语言，以及模拟任务回执丢失后回查原请求。
- [后端回归](../../../script/.runtime/r03-local-20261211/api-linux-final.log) 17 项通过。核对了固定来源、样本配对、模型设计摘要、旧确认版拒绝运行及结果读取权限。最初的 Windows 和 Linux 后端测试环境缺少 `matplotlib`，失效用例使用现有 Linux 科学依赖复测通过。项目依赖未改。
- [TypeScript 检查](../../../script/.runtime/r03-local-20261211/typecheck-final.exit) 和 [Vite 构建](../../../script/.runtime/r03-local-20261211/build-final.log) 通过。[定向 lint](../../../script/.runtime/r03-local-20261211/lint-final.log) 无错误，保留一条既有 React lint 警告。Vite 仍提示入口包体积较大。

### Chrome 和实际计算

分析员在本地 Chrome 操作 `[QA-R03-LOCAL] Six-sample Bulk review`。使用隔离的 FastAPI、PostgreSQL 和 Linux 数值环境，以 6 个独立合成样本、80 个合成基因为输入，完成 `B vs A` 的 PyDESeq2 计算。

| 操作 | 复测结果 | 证据 |
| --- | --- | --- |
| 选择配对方式并进入检查页 | 配对键不匹配时提示检查固定配对字段，按钮禁用，没有保存计划或创建任务。 | [配对提示](../../../script/.runtime/r03-local-20261211/browser-complete/blocked-pairing.png) |
| 改为独立样本，返回、刷新并切换语言 | 自动预检展示 6 个样本及 `B vs A`。刷新同一草稿并切换中英文复用预检。 | [中文操作栏](../../../script/.runtime/r03-local-20261211/browser-complete/review-zh.png) · [英文检查页](../../../script/.runtime/r03-local-20261211/browser-complete/review-en.png) |
| 单独保存 | 只创建 1 个草稿版本，运行和任务均为 0。 | [保存结果](../../../script/.runtime/r03-local-20261211/browser-complete/saved-only.png) |
| 核对并运行，随后刷新并重新打开同一确认版 | 首次提交返回 `202`。刷新仍显示同一任务，重复运行返回 `200` 并复用原任务。最终共 2 个计划版本、1 次运行、1 条分析任务。 | [刷新后的回执](../../../script/.runtime/r03-local-20261211/browser-complete/queue-reloaded.png) · [完整回执](../../../script/.runtime/r03-local-20261211/browser-complete/browser-receipt.json) |
| 查看终态及下载 | 任务成功。页面显示 80 行，实际下载的 TSV 含 80 行数据，SHA-256 与服务端记录一致。 | [计算回执](../../../script/.runtime/r03-local-20261211/browser-complete/worker-receipt.json) · [结果页](../../../script/.runtime/r03-local-20261211/browser-complete/result.png) · [下载件](../../../script/.runtime/r03-local-20261211/browser-complete/r03-comparison-results.tsv) |

运行 ID 为 `d2a015c0-e24b-5cda-b005-b7eed8fa5ed7`，任务 ID 为 `2d126ee5-500d-5fb1-9d0e-f5d0274330dc`。[复测脚本](../../../script/.runtime/r03-local-20261211/test_r03_browser.py) 和 [联调日志](../../../script/.runtime/r03-local-20261211/browser-api-complete.log) 留在本地。临时数据库测试项目在复测结束后由测试清理，第 3 方网络请求和大模型调用均为 0。

此次验证从已排队回执直接调用现有任务执行函数，覆盖实际数值计算和下载。RabbitMQ 派发、正式站和大体量真实数据未在本批复测。

## 下一批与剩余批次

| 批次 | 范围 |
| --- | --- |
| **R04 下一批** | 工作稿直接下载。串联同一稿件的正式审核、采用和 Word 导出，复用同版检查。复查 GS501 在 Word、WPS 首次打开时的目录页码、长表、图文分页和尾页，并核对 SCI 客户入口。 |
| R05 | Worker 按任务加载实际需要的 Python 或 R 依赖。纯 Python 的 PyDESeq2 跳过 R/Propeller 预热，保留进程隔离和环境版本记录，并用标准 Worker 分别验证。 |

[V04 正式环境回归](2026-12-11-PaperAssist-V04-正式站回归记录.md) 继续单独跟踪。R03 未改变正式环境，未提交、推送或部署。

后续 R04 的改动和复测证据见 [正式审核与 Word](2026-12-11-PaperAssist-R04-正式审核与Word.md)。
