# PaperAssist B03 材料定位与 Word 复测

2026-12-11 · 客户工作台 · [统一修复方案](2026-12-10-PaperAssist正式站统一修复方案.md)

本批处理 PA-01、PA-02，并衔接 B01 补验毕业论文。2026-12-11 用户确认 B03 的两项修复验收通过。毕业论文补验的排版差异和盖章版验证限制仍按下文记录。沿用正式站验收的公开材料和已保存稿件。本地修改未暂存、提交、推送或部署。修复后的正式站回归待部署后安排。

## PA-01 写作材料拦截

两份原 DOCX 的可读正文包含 Palmer Penguins 数据主页链接。毕业论文原件同段还有学校模板下载页链接。写作预览只接收现有白名单内的引用链接，这些公开主页会在生成任务之前被拦截。SCI 原件定位到第 10 段，毕业论文原件定位到第 12 段。

预览拒绝时返回安全文件名、段落或可定位的表单字段，以及原因类别。客户页面在中英文界面给出可接受的引用写法。去除被拦截内容后，可保留作者、出处与 DOI，或使用 DOI、PubMed、PMC 的正式引用链接。正文和文件说明都沿用现有安全规则。提示不回显被拦截的链接、本地路径、疑似凭据片段或文档内部路径。

回归覆盖非白名单链接、本地路径、凭据样式、跨段匹配、字段定位、敏感文件名和旧版通用提示。正文按解析段落编号定位，表内文字按资料预览项定位，图题、图注与分面按图号和字段定位。已通过的材料保持原有抽取顺序、长度上限和冻结内容。

使用本地 Chrome、实际构建的前端和隔离 PostgreSQL，走客户「文献与初稿」入口。四份 DOCX 均用原验收素材上传及解析。规范版的预览显示后取消。没有写作授权、写作任务或付费调用。

| 资料 | 实际结果 | 证据 |
| --- | --- | --- |
| SCI 研究原件 | HTTP 422。中英文均定位到文件和第 10 段，显示原因和写法 | [中文](../../../script/.runtime/b03-local-20261211/pa01/sci-original-zh.png) · [英文](../../../script/.runtime/b03-local-20261211/pa01/sci-original-en.png) |
| SCI 研究规范引用版 | HTTP 201。客户看到生成正文确认，DOI 仍在固定材料中 | [确认页](../../../script/.runtime/b03-local-20261211/pa01/sci-citation-zh.png) |
| 毕业论文原件 | HTTP 422。中英文均定位到文件和第 12 段，显示原因和写法 | [中文](../../../script/.runtime/b03-local-20261211/pa01/thesis-original-zh.png) · [英文](../../../script/.runtime/b03-local-20261211/pa01/thesis-original-en.png) |
| 毕业论文规范引用版 | HTTP 201。客户看到生成正文确认，DOI 仍在固定材料中 | [确认页](../../../script/.runtime/b03-local-20261211/pa01/thesis-citation-zh.png) |

[SCI 浏览器回执](../../../script/.runtime/b03-local-20261211/pa01/sci-browser-receipt.json) · [毕业论文浏览器回执](../../../script/.runtime/b03-local-20261211/pa01/thesis-browser-receipt.json)。回执保留隔离测试项目、预览编号、材料 SHA-256 和浏览器发出的 POST。

## PA-02 SCI Word 图文分页

使用正式站测试项目 `d6bd8162-07f0-4e90-ad1d-5684bcac6082` 的首稿 `0bfe9f44-dbef-4b9d-bc7d-e11be52018b2`、固定双面板图和参考文献。原文件和读回的冻结稿保持不变。

原 Word 的图已排在正文首次讨论后。432 磅高的原图加图题超出第 2 页余量，Word 将它们排到第 3 页。A、B 两行来自空分面说明。SCI 草稿导出按可用页高的一半限制高图，保持长宽比，省去空说明，有内容的图题、图例和分面说明随图分页。学校和已发布稿件共用的默认排版规则保持原样。

| Microsoft Word 16.0 实测 | 首次讨论 | 图与图注 | 参考文献 |
| --- | --- | --- | --- |
| 原件，共 4 页 | 第 2 页 | 第 3 页，有两行空 A、B 标签 | 第 4 页 |
| 修复版，共 3 页 | 第 2 页 | 第 2 页，图内 A/B 保留 | 第 3 页 |
| 有文字说明的补充测试样例，共 4 页 | 第 2 页 | 图、题注和两条说明同在相邻第 3 页 | 第 4 页 |

三份 Word 已逐页检查，页码连续，无空白页。修复版的正文、嵌入图片、引用和参考文献与原稿一致。6 组默认渲染器对照的导出字节一致。仅验证本机 Microsoft Word，WPS 和其他 Word 版本未测。

[修复版 Word](../../../script/.runtime/b03-local-20261211/sci-word/after-frozen.docx) · [原第 2 页](../../../script/.runtime/b03-local-20261211/sci-word/original-page-2.png) · [原第 3 页](../../../script/.runtime/b03-local-20261211/sci-word/original-page-3.png) · [修复版第 2 页](../../../script/.runtime/b03-local-20261211/sci-word/after-frozen-page-2.png) · [修复版第 3 页](../../../script/.runtime/b03-local-20261211/sci-word/after-frozen-page-3.png) · [完整复测回执](../../../script/.runtime/b03-local-20261211/sci-word/receipt.md)

## 毕业论文补验

沿用 C16 的 GS501 校方模板、规范引用资料、Palmer Penguins 结果表与图件，以及 PMID 24599330、31843914。测试项目 `2e6024b4-726a-483b-af79-159cb68b0336` 位于隔离测试库。写作任务使用离线正文夹具验证工作流，未新增付费调用。

客户浏览器打开 39 段初稿，上传 Word 修改意见，选择「1 引言」并发送。修改任务到成功终态，页面显示新文字和修改差异，原稿、未选章节和冻结图件保留。从同一修改稿实下的 Word 为 239,007 字节。

[初稿](../../../script/.runtime/b03-local-20261211/thesis/01-initial-draft.png) · [意见与修改差异](../../../script/.runtime/b03-local-20261211/thesis/02-feedback-return-and-diff.png) · [客户实下 Word](../../../script/.runtime/b03-local-20261211/thesis/03-customer-draft.docx) · [浏览器与任务回执](../../../script/.runtime/b03-local-20261211/thesis/browser-receipt.json)

### GS501 实下 Word

| 检查 | Microsoft Word 16.0.20625 实测 |
| --- | --- |
| 目录页码 | 首次只读打开时，18 项页码与目标章节的页脚页码全部一致。重新分页和固定版式导出后结果相同。 |
| 图文与表格 | 正文图、图题和图注同在物理第 16 页、正文第 9 页。原校模的三个表格分别完整位于物理第 1、2、3 页。这份稿件未插入研究结果表，结果表跨页未验。 |
| 尾页与空白页 | 共 19 个物理页，无完全空白页。物理第 10 页只有综述尾部两行。物理第 19 页有参考文献标题，离线稿没有引文锚点，本样例未验到参考文献条目。 |
| 声明和签名 | 答辩页年月、原创性声明及使用授权完整。签字盖章区域保持空白。 |

下载文件中有 8 个页码缓存值比本机 Word 实排小 1。现有渲染链用锁定 LibreOffice 写入这些缓存。Word 首次打开已正确计算并显示目录。锁定 LibreOffice 的排版为 20 页，前置的年月及原创性页末内容溢出，原校模在同一 LibreOffice 环境也复现。Microsoft Word 下原校模和下载件均没有该前置溢出。其他阅读器未测，保留这项跨软件差异供后续复查。

[目录页](../../../script/.runtime/b03-local-20261211/thesis/word-customer/page-07.png) · [图文页](../../../script/.runtime/b03-local-20261211/thesis/word-customer/page-16.png) · [末页](../../../script/.runtime/b03-local-20261211/thesis/word-customer/page-19.png) · [Word 首次打开的字段值](../../../script/.runtime/b03-local-20261211/thesis/toc-on-open.json) · [分页与缓存对照](../../../script/.runtime/b03-local-20261211/thesis/pagination-comparison.json)

### 正式审核、采用与模板迁移

- **客户界面阻塞。** 当前五步客户工作台能看初稿、回传意见、查看修订并下载。实际浏览器查找时未发现逐段正式审核、采用或模板迁移入口。新版稿件路由接入草稿与历史工作台。旧审核和迁移组件仍在仓库。未改动这部分入口。
- **同一 C16 稿件未完成采用及迁移。** 用同角色在本地调用逐段审核接口，39 段审核创建返回 HTTP 201。采用返回 HTTP 409 `manuscript_writing_language_required`。该样例里组合图没有可绑定的已知语言清单，语言校验复现需先核验图件语言或换用合格版本。
- **独立合成稿的正式后端链路通过。** 用同一客户角色和实际锁定渲染器完成科学、语言审核，采用为第 2 版，再迁移为第 3 版。旧版本保留，第 3 版可生成导出预览。第 2 版下载件内有一条合成参考文献，已核文件内容。该组结果单独记录。

[旧迁移路由在客户界面的实测](../../../script/.runtime/b03-local-20261211/thesis/04-legacy-migration-route.png) · [C16 图件语言校验](../../../script/.runtime/b03-local-20261211/thesis/language-gate-proof.json) · [正式采用与迁移测试](../../../script/.runtime/b03-local-20261211/thesis/formal-api-run.log) · [独立合成稿下载证明](../../../script/.runtime/b03-local-20261211/thesis/formal-api-download-proof.json)

## 定向回归

- 后端材料投影、安全检查、学校写作和旧契约共 180 项通过。
- 前端错误提示、初稿入口和提交路径共 620 项通过，`npm.cmd run build` 成功。构建仍有包体大小提示。
- SCI 图文分页 12 项定向测试和 2 项客户 Word 下载集成通过。5 个新增用例已在旧实现上复现失败。
- 本轮按变更点复测。全量回归和修复后的正式站操作未执行。

## 后续批次

| 批次 | 范围 | 跟进顺序 |
| --- | --- | --- |
| B04 | PA-05 至 PA-08，Excel 统计、绘图与解释 | 先对齐当前分析方案及结果入口，再查箱线图超时，最后核验六节解释和 Word |
| B05 | PA-09、PA-10、PA-12，Bulk RNA-seq 与单细胞 | 处理基因命名空间与资源字段、GO 点图裁切、单细胞配对标签显示 |

剩余两批。下一批 B04 待用户确认后开始。
