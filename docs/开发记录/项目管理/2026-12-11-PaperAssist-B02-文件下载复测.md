# PaperAssist B02 文件下载复测

2026-12-11 · PA-03、PA-11 · 客户与分析员

**用户已于 2026-12-11 确认通过。** 使用正式站原测试项目的固定文件重放下载。浏览器实际保存 13 个文件，全部与对应响应的字节及 SHA-256 一致。本轮未改动正式站数据，未提交、推送或部署代码。正式站上线后的回归验收待安排。

## 定位结果

- 原验收中，SCI 第二轮 Word、单细胞第二版 Word 和 ZIP、Bulk 首版客户 Word 已查到 HTTP 200，当时未核到落盘文件。只读重取各固定响应后，旧版在本地 Chrome 能落盘。内置浏览器对照旧版的 SCI 第二轮 Word 和单细胞第二版 ZIP，也获取了下载事件和本地路径。原验收缺件未能复现，目前无法确认当时停在哪一层。
- 已确认客户入口隐藏下载进度，点击后没有交给浏览器的提示，失败只展示三秒。SCI 三份固定稿件的建议文件名相同。客户 ZIP 原先使用交付标题拼接文件名，未采用服务器提供的封包名称。本次没有证据需要更换下载传输方式。

## 修改

- 客户和分析员的共用下载组件都显示接收进度。文件交给浏览器后提示查看下载记录，失败提示会留在对应链接旁，重试时清除。现有会话、项目归属、超时和取消行为保留。
- SCI 修订稿的普通点击下载名称包含「修订稿」及写作请求的前八位，用于区分同题的修订稿。原稿名称保留。请求仍绑定当前所读稿件的写作请求 ID 和基础版本。
- 客户交付 ZIP 使用相应响应的 `Content-Disposition` 文件名，保留封包的交付阶段及时间。单独下载的成员仍沿用交付中显示的名称。

## 文件复测

| 角色与操作 | 结果 | 核对内容 |
| --- | --- | --- |
| 客户 · SCI 综述原稿、第一轮及第二轮 Word | 通过 | 三份文件实际保存并打开。基础版本均为 `1`，对应写作请求分别为 `050afa94…`、`da5a467d…`、`b948643e…`。第一轮修订 Word 与 C12 原下载件完全一致。第二轮 Word 的 *Literature sources and inclusion scope* 小节包含 TXT 意见要求补写的句子，前两份没有该句。 |
| 分析员 · 单细胞和 Bulk 报告 Word | 通过 | 两份报告分别为 453,798 和 161,645 字节，各自与客户下载件完全一致。已读取正文并渲染首页核对题名。 |
| 客户 · 单细胞首版与第二版 PNG、Word 和 ZIP | 通过 | 首版包只有 UMAP PNG，第二版保留同一 PNG 并增加 Word。两个 ZIP 解包无错，成员名和每个成员的字节均与单独下载件一致。两个版本的 UMAP 与正式验收保存的分析员及客户原件一致。 |
| 客户 · Bulk 首版 Word | 通过 | 与分析员 Word 的字节和 SHA-256 一致，正文可读。本轮只读复查时，正式站原 Bulk 首版未提供就绪的 ZIP 下载地址。 |
| 分析员 · Bulk DESeq2 差异 TSV | 通过 | 下载并解析 `comparison_results.tsv`。共 27,179 行数据、34 列，核对了基因 ID、效应值、P 值、校正值和 Wald 统计量等字段。 |
| 分析员 · Palmer Penguins 散点图说明包 | 通过 | ZIP 含可打开的 2,400 × 1,600 PNG 和 `explanation.json`。说明中的图 ID、配置、标题及图件哈希与该固定图相符。 |
| 客户 · SCI Word 下载失败与重试 | 通过 | 模拟一次 HTTP 503。3.5 秒后失败提示仍可读，重试得到同一写作请求的 Word。切换英文后可看到对应的浏览器下载提示。 |
| 隔离环境 · 客户交付和分析员权限 | 通过 | 在完整前端和独立数据库中，客户登录打开已发布交付，实际保存成员和 ZIP 并核对字节。受分配分析员可读取项目文件，未分配分析员返回 404。分析员进入客户封包端点返回 403。 |

首版及第二版单细胞交付分别为 [6a408463…](https://research.arvivatherap.com/#customer-project=ae4922be-c7b2-4e0d-96be-7fa2625df2ee&step=deliveries&snapshot=6a408463-5d78-5cbb-adc4-b0cb9ac6e7ac) 和 [fdea44ad…](https://research.arvivatherap.com/#customer-project=ae4922be-c7b2-4e0d-96be-7fa2625df2ee&step=deliveries&snapshot=fdea44ad-a5d5-56d0-98f3-90323375efa6)。[Bulk 首版交付](https://research.arvivatherap.com/#customer-project=acacbf5c-5ba1-4ab6-bbc5-3834a20cb306&step=deliveries&snapshot=5210b12e-8103-51d9-aa24-a679fccbfd97)仅发布 Word 成员。

## 回归测试

- 前端 15 组定向测试共 186 项通过，`npm run build` 通过。
- 后端客户交付、报告导出和项目分配用例通过。SCI 修订流程的既有集成用例组合运行时，模拟「修改建议」任务曾进入 `model_submission_unknown`。单独复跑该用例通过，未改动这段后端逻辑。
- 原成果足够覆盖文件检查，未重新调用模型。Word 图文分页、目录页码、尾页和毕业论文格式留到 B03 检查。

## 复查材料

- [13 个下载文件](../../../script/.runtime/b02-local-20261211/patched/downloads) · [浏览器下载记录](../../../script/.runtime/b02-local-20261211/patched/downloads.json) · [文件内容与哈希核对](../../../script/.runtime/b02-local-20261211/patched/contents-check.json)
- [正式站固定响应的文件元数据](../../../script/.runtime/b02-local-20261211/sources.json) · [正式站原验收问题清单](2026-12-10-PaperAssist正式站验收问题清单.md)
- [交付包接收中](../../../script/.runtime/b02-local-20261211/patched/01-receiving-zip.png) · [交给浏览器后的提示](../../../script/.runtime/b02-local-20261211/patched/02-handed-off-zip.png) · [英文提示](../../../script/.runtime/b02-local-20261211/patched/03-sci-revision-en.png) · [可重试的失败提示](../../../script/.runtime/b02-local-20261211/patched/04-sci-download-failure.png)
- [隔离客户工作台下载](../../../script/.runtime/b02-local-20261211/patched/05-authenticated-portal-zip.png) · [交付与角色验证记录](../../../script/.runtime/b02-local-20261211/patched/authenticated-portal.json)
- [SCI 第二轮 Word](../../../script/.runtime/b02-local-20261211/patched/downloads/sci-3.docx) · [单细胞二版交付包](../../../script/.runtime/b02-local-20261211/patched/downloads/sc-v2-zip.zip) · [Bulk 首版 Word](../../../script/.runtime/b02-local-20261211/patched/downloads/bulk-v1-m1-docx.docx)

## 下一批

剩余三批。下一批是 **B03 稿件输入与 Word 排版**（PA-01、PA-02）。随后为 **B04 Excel 统计、绘图与解释**（PA-05 至 PA-08）和 **B05 Bulk RNA-seq 与单细胞**（PA-09、PA-10、PA-12）。
