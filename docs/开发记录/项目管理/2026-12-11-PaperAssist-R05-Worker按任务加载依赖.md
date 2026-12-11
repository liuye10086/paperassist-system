# PaperAssist R05 Worker 按任务加载依赖

记录日期 2026-12-11。R05 本地修改和两条标准 Worker 任务复测完成。未操作正式环境。

## 改动

- 单细胞计数差异只预热 PyDESeq2 所需依赖，跳过 R、Propeller、GSEA 预热和造数拟合。描述性组成及从固定结果出图也使用 Python 路径。供者组成推断加载 Propeller，轨迹、调控和细胞通讯分别加载所选 R 方法。
- 提交端和 Worker 共用同一份任务运行环境选择规则。固定版本继续校验代码、依赖锁和实际加载的原生库。R 任务仍需原有的方法检查及版本记录。完整发布门禁继续检查整套安装中的 Python 与 R 方法。
- 旧的候选、热图、资源和特征入口仍可读取所需模块。计算子进程的文件、网络、进程及资源限制保持原状。运行清单记录依赖类型、预热耗时和子进程峰值内存。
- R 或微生物组计算的复现包保留原计算凭证。只用固定结果出图时使用对应的 Python 凭证。新归档可恢复两种凭证，旧归档仍使用原有脚本和凭证。

## 验证范围

本地标准 Worker 使用隔离 PostgreSQL、RabbitMQ 和真实任务派发。两类主验收共用 V02 留存的 GSE96583 冻结数据、供者设计和注释。记录用于验证软件运行和结果交付。大模型调用为零。

### 标准 Worker 结果

项目 `93a1dd33-bd40-45fd-b2a8-b072ba14e800`。两条任务均由真实队列派发，各一次成功。通过接口下载全部 25 个结果成员并逐件核对大小和 SHA-256。耗时为本轮任务尝试实测，预热和峰值内存取自结果清单。

| 任务 | 任务 ID | 尝试耗时 | 预热 | 子进程峰值内存 | 下载 |
| --- | --- | ---: | ---: | ---: | --- |
| 配对 PyDESeq2 | `9e628e1e-e7e0-5089-9060-550483a9936c` | 34.759 秒 | 3.839 秒 | 537,184 KiB | 14 个成员 |
| 配对 Propeller | `3f9abd57-0115-5cf9-8314-e761cf066513` | 21.725 秒 | 13.252 秒 | 1,083,640 KiB | 11 个成员 |

- PyDESeq2 的 109 次可读进程映射采样未发现 R 库。结果有 35,635 行，4,335 个基因进入检验。效应、统计量、P 值和 q 值等 12 列与 V02 结果逐行一致。本案子进程峰值内存低于 [V02 同样本的 1,464,236 KiB](../../../script/.runtime/v02-local-20261211/single-cell/reference-result.json)。
- Propeller 实际映射 `libR`，记录 `R 4.4.3`、`speckle 1.6.0`、`limma 3.62.1` 和 `statmod 1.5.2`。逐单元核对了 4 对供者的 1,200 个细胞及固定标签。CD4 T 细胞两条件平均比例分别为 0.360 和 0.355，P 值约 0.950。组成结果与直接调用 `speckle` 的对照最大绝对差约为 `4.90e-15`。

[队列、任务和结果回执](../../../script/.runtime/r05-local-20261211/attempt6/verification-summary.json) · [差异结果表](../../../script/.runtime/r05-local-20261211/attempt6/count-comparison_results.tsv) · [V02 逐行对照](../../../script/.runtime/r05-local-20261211/attempt6/count-v02-comparison.json) · [组成结果表](../../../script/.runtime/r05-local-20261211/attempt6/composition-composition_results.tsv) · [组成图](../../../script/.runtime/r05-local-20261211/attempt6/composition-composition_plot.png) · [组成独立核对](../../../script/.runtime/r05-local-20261211/attempt6/composition-input-and-values.json)。

复用同一冻结输入再次导出[组成复现包](../../../script/.runtime/r05-local-20261211/attempt7/composition-reproduction.zip)。包内 `reproduce.py verify` 按下载响应的清单 SHA 核验了 223 个成员。在断网并遮蔽 R 安装目录的锁定 Python 环境中，`reproduce.py render` 以成功终态生成了 [840 × 600 中文 PNG](../../../script/.runtime/r05-local-20261211/attempt7/offline-composition-render/artifacts/figure_png.png)。本次绘图读取固定结果，未重新计算。早期实包复测发现渲染子进程清理文件描述符时缺少一个导入，已修正并补上回归用例。[包校验](../../../script/.runtime/r05-local-20261211/attempt7/composition-reproduction-verification.json) · [离线出图回执](../../../script/.runtime/r05-local-20261211/attempt7/composition-render-proof.json)。

### 定向回归

本地复测在已锁定依赖的 Linux 镜像中挂载本轮代码。[标准运行门禁](../../../script/.runtime/r05-local-20261211/gate4/bio-insights-runtime.json)确认网络、未声明文件、派生进程和执行外部程序的限制仍生效。[遮蔽 R 目录的固定对照](../../../script/.runtime/r05-local-20261211/gate4/masked-attempt6/no-r-control.json)完成 80 个合成基因的 PyDESeq2 检验。门禁检查还包括 Propeller、Slingshot、GENIE3 和 CellChat 的既有运行用例。

[运行时 14 项](../../../script/.runtime/r05-local-20261211/linux-runtime-r05.log) · [科学流程 35 项](../../../script/.runtime/r05-local-20261211/linux-transport-r05.log) · [后端定向 75 项](../../../script/.runtime/r05-local-20261211/domain-final.log) · [复现协议 15 项](../../../script/.runtime/r05-local-20261211/portable-tests.log)。

[相邻入口的隔离探针](../../../script/.runtime/r05-local-20261211/neighbor-final.json)通过。覆盖定量比较、qPCR、微生物组、特征提取、整合及相应的普通父进程结果校验，并复查 Bulk 模型、固定值出图和离线富集。[接口定向 17 项](../../../script/.runtime/r05-local-20261211/api-regression.log)通过。特征提取和整合另有两项旧宿主生命周期用例受测试进程的 Docker 管道权限阻塞，参见[诊断日志](../../../script/.runtime/r05-local-20261211/api-host-traced.log)。这两个入口的隔离科学探针和父进程校验通过。

## 下一批和剩余批次

R05 是原计划最后一批流程简化，无 R06。[V04 正式站回归](2026-12-11-PaperAssist-V04-正式站回归记录.md)继续跟踪三角色登录后的复查，以及获准发布后对 B01–B05、R01–R05 的正式环境回归。正式发布时使用与该次代码匹配的运行凭证。本轮未暂存、提交、推送或部署。
