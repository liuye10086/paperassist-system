# PaperAssist V02 Bulk 数值复现与单细胞 Worker 复测

沿用 A12 和 PA-12 的公开材料。正式站原项目、结果、账号和配置保持原状。完整 Bulk 流程在本机用正式发行镜像复测。数值对照另在正式主机上使用无网络的临时容器，仅载入公开素材和 A12 数值配置。该容器没有连接正式服务或数据库，也没有挂载正式目录。

## GSE60450 Bulk 数值复现

完整流程通过。原始 counts、样本表、NCBI Gene 注释和 GMT 全部重新上传，按正式版原配方走完导入核对、质控确认、DESeq2、ORA、GSEA 和下载。正式发行镜像为 `sha256:9266057b032c3d13169b31c176be47fc52f534b6cad9fa1fd7e239e4a57b442f`。

| 核对条件 | 有效 DESeq2 P 值 | GSEA 条目 | GSEA FDR ≤ 0.05 |
| --- | ---: | ---: | ---: |
| 正式站 A12 原保存件 | 16,874 | 1,870 | 17 |
| 正式主机，原镜像和默认 CPU 路径 | 16,874 | 1,870 | 17 |
| 正式主机，同镜像，仅将 OpenBLAS 切为 `Haswell` | 16,875 | 1,870 | 15 |
| 正式主机，同镜像，同时对齐 OpenBLAS 和 NumPy 指令路径 | 16,880 | 1,869 | 14 |
| 本机，正式镜像和原配方，完整流程 | 16,880 | 1,869 | 14 |
| 本机，B05 镜像和原配方，完整流程 | 16,880 | 1,869 | 14 |

- 正式保存件和本机两轮的样本、基因、注释、处理配方和原始整数矩阵一致。矩阵为 6 × 27,179，模型用其中 2 + 2 个样本。进入模型的 16,911 个基因完全一致。两个镜像在本机的 DESeq2、ORA、GSEA 数值逐项一致，B05 原下载件中的富集统计量也一致。
- 两台主机的原生数值库根据 CPU 选择执行路径。正式主机默认用 OpenBLAS `SkylakeX`，本机用 `Haswell`。在同一正式主机上，仅将 OpenBLAS 切为 `Haswell` 已经能改变拟合收敛。再停用 NumPy 额外启用的 `AVX512F`、`AVX512CD`、`AVX512_SKX`，模型不可计算原因、Wald 排名和 GSEA 条目数值与本机逐项一致。`exp`、`log`、`power` 是受这次指令切换影响的 NumPy 函数。
- 本机相对正式保存件有 16 个基因恢复有效 P 值，另有 10 个基因失去有效 P 值，净增 6 个。不可计算原因是逐基因或 MAP 离散度拟合未收敛。正式默认路径得到的 16,874 条 Wald 排名与原保存件逐项相同。将这份排名直接交给本机的 GSEA 后，1,870 个条目的 ES、NES、名义 P 值、FDR、FWER 与正式保存件逐项相同。ORA 两边显著条目均为同一组 98 项。
- 保留已有结果和计算代码。需要逐值复查 A12 时，可沿用原镜像、配方和数值执行环境。本次数据用于工程复测，GSEA 使用原设置的 100 次置换和种子 `0`。

正式站 A12 项目 `acacbf5c-5ba1-4ab6-bbc5-3834a20cb306`。本机复跑项目 `481c6667-94fe-4713-92c2-93eb31763366` 使用隔离测试库。

[原保存件清单与校验值](../../../script/.runtime/v02-local-20261211/reference/frozen-a12.json) · [正式镜像校验](../../../script/.runtime/v02-local-20261211/image/oci-import-receipt.json) · [本机完整流程回执](../../../script/.runtime/v02-local-20261211/bulk/local-a12-receipt.json) · [逐项比较](../../../script/.runtime/v02-local-20261211/bulk/comparison-local-old-probe.json) · [对齐 CPU 路径的结果校验](../../../script/.runtime/v02-local-20261211/bulk/matched-kernels-equality.json) · [固定排名 GSEA 回放](../../../script/.runtime/v02-local-20261211/bulk/frozen-gsea-replay.json)

## GSE96583 单细胞标准 Worker

**通过。** 本机使用完整发行镜像的依赖和当前工作区后端，启动隔离的 PostgreSQL、RabbitMQ、Dispatcher、Celery 和 HTTP API。使用测试客户、管理员和分析员账户复走提交需求、指派、导入确认、供者映射、质控确认、固定原作者标签和配对差异。保留原有 R/Propeller 初始化和科学子进程隔离。

- RabbitMQ 与 Dispatcher 回执确认了 5 次实际投递。导入和分析各从等待确认续跑到 `succeeded`，配对差异任务一次运行到 `succeeded`。
- 预检和下载件均确认 4 对供者、刺激组 213 个细胞、对照组 216 个细胞，共 8 个伪 Bulk 样本。用原矩阵独立重算并逐值核对了 285,080 条伪 Bulk 计数，全部一致。
- 实际下载并打开了 14 份 TSV 或 JSON 文件，大小和 SHA-256 均与下载清单吻合。差异表含 35,635 个基因，其中 4,335 个有有效 P 值。独立复算 BH 校正的最大绝对误差约为 `1.11e-16`。下载的模型为 `~ donor + condition`，秩为 5，残差自由度为 3。与 B05 保存件比较，逐基因效应值、P 值、q 值和检验状态均一致。
- 公开子集的捕获批次与条件完全混杂。这里用它复测配对工程流程和条件关联，无法区分捕获批次与条件的影响。

本机测试项目 `5b267127-6840-4cc0-a457-2930a2800f48`，配对任务 `272c9a5d-8f2b-5847-96be-411a923940c7`，结果 `5c4c274b-b3e2-56ac-977e-beef3d0fb42e`。项目在隔离测试库，复查使用下列保存件。

[复测日志](../../../script/.runtime/v02-local-20261211/single-cell/acceptance.log) · [Worker 尝试记录](../../../script/.runtime/v02-local-20261211/single-cell/comparison-worker-receipts.json) · [Dispatcher 投递记录](../../../script/.runtime/v02-local-20261211/single-cell/dispatcher-publications.json) · [配对结果下载清单](../../../script/.runtime/v02-local-20261211/single-cell/reference-result.json) · [差异结果 TSV](../../../script/.runtime/v02-local-20261211/single-cell/result-comparison_results.tsv) · [伪 Bulk 计数 TSV](../../../script/.runtime/v02-local-20261211/single-cell/result-pseudobulk_counts.tsv) · [下载件独立复核](../../../script/.runtime/v02-local-20261211/single-cell/paired-result-independent-verification.json)

复测准备时曾遇到两处脚本问题。发行凭证与 Windows 检出文件的字节哈希不一致，逐文件检查确认 32 个文件只差换行，已用本机实际代码重做运行验证和凭证。注释分页返回全部 1,200 个观测，其中 429 个已标为 CD4 T 细胞，已纠正脚本的条数断言。两处修正均在复测脚本中。[换行核对](../../../script/.runtime/v02-local-20261211/single-cell/code-receipt-line-endings.json)

## 后续批次

| 批次 | 待办 |
| --- | --- |
| **V03 下一批** | 补验 Logistic、ROC、生存分析，以及实际开放的轨迹、单细胞富集、多组学、qPCR、外部证据。关闭或建设中的入口检查提示和权限。 |
| V04 | 获准部署后在正式站回归 B01–B05 和已实施的简化项，补验注册、密码、管理员治理与分派审计。 |
| R01 | 毕业论文用最少材料生成工作稿。 |
| R02 | 合并重复确认，保留一次确认并生成。 |
| R03 | 简化分析流程，将核对完成与运行入口衔接起来。 |
| R04 | 简化 Word 和正式审核流程，复查 GS501 目录、长表、正式导出以及 SCI 客户入口。 |
| R05 | Worker 按任务加载实际需要的 Python 和 R 依赖。 |

本轮未修改业务代码，未调用大模型，未暂存、提交、推送或部署。正式站浏览器回归留在 V04。
