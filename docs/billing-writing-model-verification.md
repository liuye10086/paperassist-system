# 客户 SCI 写作扣费验证

2026-12-15 在本机一次性 PostgreSQL 测试 schema 中，普通客户通过人工测试订单开通 SCI Basic 项目。客户声明付款后订单待核销，项目先获得 8 美元内部额度。测试没有接入支付网络，没有实际付款或核销。

客户准备的材料只描述一场虚构课堂练习。学生按形状给图卡分类。没有真实学生、学校或研究资料，没有上传文件、图片或参考文献。系统创建本地基础稿，核对外发预览并获得本次写作授权。这些准备操作没有调用外部模型。真实写作只提交一次，得到待审候选稿。

## 运行结果

| 核对项 | 实测 |
| --- | --- |
| 模型 | `gpt-6.2-sol`，未使用工具 |
| 调用和结果 | 1 次提交，同一响应续查 2 次，任务成功，生成 7 节候选稿，未正式发布 |
| 调用前预估上限 | 158,775 微美元 |
| 冻结单价版本 | `openai-standard-2026-12-10-gpt-6.2-sol` |
| 供应商用量 | 输入 2,202 Token，缓存命中和写入均为 0，输出 579 Token |
| 项目扣减 | 10,194 微美元，等于按用量估算的 **$0.010194**，平台承担 0 |
| 余额 | 8,000,000 → 7,989,806 微美元，客户视图由 100% 变为 99% |
| 归属和重放 | 所有人与操作者均为新购项目的客户。仅一条结算流水，使用同一请求键重放后仍为同一任务，模型调用数和余额不变 |
| 可见性 | 客户访问管理员用量接口返回 403，已核对项目、订单及可访问的任务视图未泄露内部用量或费用 |

按调用时的单价，普通输入每 Token 为 2 微美元，输出每 Token 为 10 微美元。计算得到 `2,202 × 2 + 579 × 10 = 10,194` 微美元。供应商回执包含用量，费用状态为 `estimated`。最终账单尚未核实。

## 证据范围

普通测试 Worker 仅允许注入合成响应。本项显式启用的集成测试在隔离测试配置中领取真实任务租约，通过 `execute_live`、官方 `OpenAIResponsesProvider` 和统一模型网关执行写作，沿用冻结输入、授权检查、回执、候选稿解析与计费。没有改动常规 Worker 的开关和启动配置。

本次同时检查了真实响应存在、调用完成、任务成功，以及 `model_calls.provider_state.submission_provenance` 中的 `openai_live`、`official_default`、`openai_responses` 和 `frozen_writing`。隔离环境对写作候选稿及管理员用量列表保留 `synthetic_fixture` 标记，因此这次测试写作不进入正式经营统计。报告只保留汇总，不记录密钥、正文、身份信息或供应商响应号。本次没有验证生产环境任务调度、稿件学术质量或正式投稿。

## 复现

测试文件为 `backend/tests/integration/test_billing_writing_live.py`。按项目既有方式配置独立本地测试库和迁移账号，在 `backend` 目录中执行。普通运行时跳过该测试。仅 `live` 模式需要本机服务端已授权的 `OPENAI_API_KEY`，通过应用的服务端配置读取。

| 模式 | 结果 | 发往模型服务的请求 |
| --- | --- | --- |
| 未启用 | 跳过 1 项 | 无 |
| `prepare` | 通过 1 项，33.20 秒 | 无。核对订单、授权、材料及预算后停止 |
| `fixture` | 通过 1 项，34.14 秒 | 无。模拟模型响应验证生成和重放 |
| `live` | 通过 1 项，48.68 秒 | 一次写作提交，仅对已保存的同一响应续查 |

以下命令默认只检查准备阶段。切换到 `fixture` 时可离线校验全流程。每次显式切换到 `live` 重新运行将产生新的模型费用。测试在预计单次费用高于 $0.50 或存在工具调用时停止。业务失败或提交结果未知时不重新提交。

```powershell
$env:PAPERASSIST_BILLING_WRITING_CHECK = 'prepare'
try {
    .venv/Scripts/python.exe -m pytest -q -s --tb=no --show-capture=no -p no:logging tests/integration/test_billing_writing_live.py |
        Select-String -Pattern '^BILLING_WRITING_CHECK |^\d+ (passed|failed|skipped)'
} finally {
    Remove-Item -LiteralPath Env:PAPERASSIST_BILLING_WRITING_CHECK -ErrorAction SilentlyContinue
}
```
