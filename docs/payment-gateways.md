# PaperAssist 收款渠道配置与核查

本模块支持 Stripe 美元一次性 Checkout 和支付宝境内人民币支付。两者可独立切换人工核销或自动支付。首次启用前，请先确认商户的签约产品、收款主体和可用币种。

## 人工核销

在“付费管理”的“套餐与收款设置”中，按商品分别上传支付宝和 Stripe 收款码图片，可预览、替换或清除。系统只检查图片是否为有效的 PNG 或 JPEG，每张最大 **512 KiB**，宽度乘高度不超过 **900 万像素**。系统不解码二维码，不判断图片对应的支付渠道、测试或正式环境、收款账户和金额。

**启用前请逐项扫码核对。** 确认付款页可用，核对渠道、环境、实际收款账户、币种和金额。下表列出默认标价，调价后请按后台最新标价检查。

| 商品 | 支付宝默认标价 | Stripe 默认标价 |
| --- | --- | --- |
| Basic | ¥149 | $19 |
| Pro | ¥249 | $29 |
| 追加额度 | ¥79 | $10 |

同一张图片可用于多个商品，调价后也可继续使用。修改后台标价不会改变支付平台的收款金额。使用固定金额收款码时，请检查付款页是否仍显示旧金额。若需要客户输入金额，请提醒客户按订单所示币种和金额付款。调价、换图或清除图片后，已创建的人工收款订单仍保留下单时的图片、金额和项目额度。

人工订单只展示对应渠道的收款码图片，系统不会向图片写入每笔订单的核对编号。渠道支持备注时可填写核对编号，客户也可补交渠道交易号。请勿在备注中填写项目题目、客户邮箱或研究资料。管理员核销前须在商户后台按原订单核实收款账户、币种、实收金额、交易号、时间和交易成功状态。人工 Stripe 收款的通知不会触发自动发放。

### 占位订单

正式环境中，没有启用自动渠道且某商品的两张收款码图片均为空时，已启用的人工渠道可使用[占位订单](project-billing.md#占位期如何核销和切换)。客户无需转账，申报后照常获得项目额度。系统不创建商户会话，不接收占位回调，管理员核销后实收金额仍为零。

任一渠道保存图片就会关闭该商品的占位入口，即使图片无法扫码。另一人工渠道未上传图片时将不可选。启用任一自动渠道后，全部商品的占位入口均关闭。原来未申报且不再符合占位条件的订单会过期。若只想暂停营业，请禁用渠道，保留现有收款资料。

## 自动支付的服务端配置

使用与后端相同的 `local_config()` 配置来源，进程环境变量优先于本机 `.env`。服务端密钥建议挂载为独立的只读文件，使用绝对路径，限制为运行服务的账号可读。不要把真实密钥、完整支付链接、回调正文或账单提交到版本库、发送到聊天或写入日志。

| 配置 | 要求 |
| --- | --- |
| `PAPERASSIST_ENV` | `test` 和 `development` 只允许测试配置，`production` 只允许正式配置 |
| `PAPERASSIST_PAYMENT_BASE_URL` | 客户可访问的 HTTPS 站点根地址，不能带路径、账号、查询参数或片段。测试环境允许本机 HTTP 地址，但支付平台无法回调本机环回地址 |
| `PAPERASSIST_STRIPE_{SCOPE}_ACCOUNT_ID` | 直接收款商户的 Stripe 账号 ID，前缀为 `acct_` |
| `PAPERASSIST_STRIPE_{SCOPE}_SECRET_KEY_FILE` | 对应环境的服务端密钥文件。也支持 `SECRET_KEY` 后缀的变量。受限密钥需要读取当前账号及创建、读取 Checkout Session 的权限 |
| `PAPERASSIST_STRIPE_{SCOPE}_WEBHOOK_SECRET_FILE` | 该通知端点自己的签名密钥文件。也支持 `WEBHOOK_SECRET` 后缀的变量 |
| `PAPERASSIST_ALIPAY_{SCOPE}_APP_ID` | 已配置应用公钥的直签应用 ID |
| `PAPERASSIST_ALIPAY_{SCOPE}_SELLER_ID` | 与该应用对应的收款方支付宝用户 ID |
| `PAPERASSIST_ALIPAY_{SCOPE}_PRIVATE_KEY_FILE` | 应用 RSA 私钥的 PEM 文件，至少 2048 位，由服务端挂载，当前实现读取无口令 PEM |
| `PAPERASSIST_ALIPAY_{SCOPE}_PUBLIC_KEY_FILE` | 该环境的支付宝平台 RSA 公钥 PEM 文件，必须与商户应用公钥区分 |
| `PAPERASSIST_ALIPAY_{SCOPE}_PRODUCT` | 选填，默认 `page`。按下面的签约产品表选择 |

将 `{SCOPE}` 替换为大写 `TEST` 或 `LIVE`，不要保留花括号。Stripe 同时提供文件和变量时优先读取文件。管理员页面的配置状态只反映当前环境下本地参数可读取且格式正确，不能证明平台已授权或回调已送达。API 和运行查单任务的进程须使用同一套参数。

### 运行环境和入口

当前查单任务在 API 进程内执行。现有 `compose.release.yml` 的 API 环境和密钥挂载列表没有包含支付配置。在宿主机或本地 `.env` 写入变量不会自动注入发布容器。后续获准发布时，需按实际使用的渠道将上表变量显式传给 API，并将所需密钥文件只读挂载到相应容器路径。前端和科学计算 Worker 无需商户私钥。本次没有修改发布模板或线上环境。

反向代理须将以下 `/api/v1/billing/` 路径交给原 API。通知请求不得重写签名所需的请求体、签名头或表单内容。对通知、回跳和收银台关闭请求体、查询串、签名头及支付链接记录，核查 CDN、代理、APM 和错误追踪的实际日志格式。应用只能清理到达自身后的内容。

支付宝电脑和手机网站支付的同步回跳使用 `GET /api/v1/billing/return/alipay/{核对编号}`。API 丢弃查询串，用 303 跳转到同站点的 `/?billing_order={核对编号}`，并禁止缓存和发送来源地址。Stripe 直接返回同站点的订单恢复入口。前端读取编号后清除回跳参数。浏览器回跳不修改支付状态，后续恢复时仍要求登录、校验订单归属，并由服务端可信结果决定开通。

### Stripe

1. 在当前测试或正式商户下建立专用的快照事件通知端点，使用 `POST /api/v1/billing/webhooks/stripe/test` 或 `POST /api/v1/billing/webhooks/stripe/live`。绑定相应端点的签名密钥，保留原始请求体与 `Stripe-Signature` 请求头，并同步服务器时间。
2. 订阅 `checkout.session.completed`、`checkout.session.async_payment_succeeded`、`checkout.session.async_payment_failed`、`checkout.session.expired`。API 请求使用 `2026-11-18.endive` 版本，建议通知端点采用匹配的 Session 字段结构。
3. 支付和取消都返回 `/?billing_order=<核对编号>`。返回页只恢复订单。服务端核对当前商户、环境、Session ID、一次性支付模式、订单引用、美元分值及 PaymentIntent ID。仅 `status=complete` 且 `payment_status=paid` 确认到账。`complete` 但 `unpaid` 表示渠道已受理，订单进入 `processing`。此时隐藏付款入口、禁止取消换单，继续等待通知或查单。已验签的 `async_payment_failed` 允许重新选择渠道，迟到的旧待付事件不会重新开启已失败的会话。若失败通知缺失，主动查单会[展开关联 PaymentIntent](https://docs.stripe.com/api/checkout/sessions/object)。核对交易、环境、币种和金额后，只有实收为零且状态为 `canceled`，或实收为零且明确带有失败记录的 `requires_payment_method`，才将这笔已提交的未付会话判为失败。其余仍在处理的状态继续等待。参见 [Stripe 支付状态说明](https://docs.stripe.com/payments/paymentintents/lifecycle)。验签使用原始字节，接受 300 秒以内的签名时间偏差。
4. 创建请求使用订单级幂等键，已存 Session 只读取原会话。异常时先按原单查单，避免对同一笔支付发起第二次收款。Stripe 的 v1 幂等键保留至少 24 小时，超过该窗口且未能取得 Session ID 的订单应先去渠道后台核查。

仅支持直连 Stripe 账号和标准 `checkout.stripe.com` 托管收银台。未接入 Connect 子商户、定制域名或订阅。

### 支付宝

| 选项 | 接口及适用条件 |
| --- | --- |
| `page` | 默认选择 `alipay.trade.page.pay`，申请电脑网站支付，浏览器进入支付宝收银台扫码 |
| `wap` | 使用 `alipay.trade.wap.pay`，申请手机网站支付 |
| `auto` | 两个网站产品均已签约时，根据首次请求设备选择电脑或手机网站支付 |
| `precreate` | 仅在支付宝签约条件允许当前场景使用当面付时启用 `alipay.trade.precreate`。服务端验证响应后在本地生成 PNG 动态码，预下单超时设置为 30 分钟 |

采用开放平台 v2 协议、UTF-8 和 RSA2 普通公钥模式。测试请求只发往 `openapi-sandbox.dl.alipaydev.com`，正式请求只发往 `openapi.alipay.com`。系统在签名请求中传递 `POST /api/v1/billing/webhooks/alipay/test` 或 `POST /api/v1/billing/webhooks/alipay/live` 对应的完整通知地址。站点须允许支付宝以表单方式访问此地址，原样转发请求体。成功处理后响应纯文本 `success`。

网站支付由服务端生成签名跳转链接，浏览器访问后进入支付宝收银台。签名链接过期时先查单，未到账的原单可以用相同商户订单号刷新。商户订单号包含内部编号、产品标识以及环境和收款主体摘要，所以重签保留原产品。修改签约主体或应用 ID 前，应先核清旧单。当前适配器为每个环境选择一套直签商户配置。

异步通知核验支付宝签名、应用、卖家、订单号、总金额、币种和交易号。主动查询调用 `alipay.trade.query` 并按原始 JSON 响应对象验签。境内人民币交易可能不返回币种或卖家 ID，查询时使用原渠道应用签名和已绑定商户的订单号，凡返回相关字段均要匹配。仅 `TRADE_SUCCESS` 和 `TRADE_FINISHED` 确认到账。`WAIT_BUYER_PAY` 保留待付。电脑、手机和动态码下单均以订单创建时间起算 30 分钟，在签名内容中固定北京时间 `time_expire`。重进或重新签名不延长原有期限。渠道已签发会话时，超时后还需收到经验证的 `ACQ.TRADE_NOT_EXIST` 才清除付款入口并标记过期。过期前或仍属 `WAIT_BUYER_PAY` 时继续等待。`TRADE_CLOSED` 关闭未到账订单。已确认收款的旧通知不会重复开通或冲销权益。

绝对超时字段可在支付宝官方 SDK 的 [电脑网站支付](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/domain/AlipayTradePagePayModel.java)、[手机网站支付](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/domain/AlipayTradeWapPayModel.java)和[预下单](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/domain/AlipayTradePrecreateModel.java)参数中核查。

## 切换与排查

1. 保持另一个渠道的设置不变，只修改目标渠道的启用状态或模式。旧订单按订单快照继续处理。切回人工或停用某渠道时保留原商户凭证及通知端点，直至旧订单核清。
2. 网络异常或用户离开页面后，先查原单。自动订单需等待可信通知或经签名验证的查询结果。管理员无法用人工核销替代自动支付结果。金额、币种、收款主体或交易标识不符时停止开通，核对原商户与渠道账单。
3. 已核实到账但开通失败时，对原单重试发放。交易号只能认领一次，订单只能获得一次授予。无需再次付款。测试订单不计入实际销售额。
4. 若出现 `payment_not_configured` 或 `payment_environment_mismatch`，检查服务端配置和运行环境。出现 `invalid_payment_signature` 时，核对原始请求字节、端点签名密钥、平台公钥及服务器时间。检查时不要记录原始支付数据。

## 本地验证与官方参考

从 `backend` 目录运行以下命令。第一组只运行离线协议测试，第二组使用项目的隔离 PostgreSQL 测试库和 FastAPI TestClient。渠道 HTTP 请求全部由进程内传输层处理，RSA 密钥在测试时临时生成。测试不代表支付平台沙箱联调，仍需具备对应测试商户、签约权限和可访问的 HTTPS 回调地址。

```powershell
.venv/Scripts/python.exe -m pytest -q tests/test_payment_gateways.py
.venv/Scripts/python.exe -m pytest -q tests/test_payment_gateway_http.py
```

- Stripe 的 [Checkout 创建参数](https://docs.stripe.com/api/checkout/sessions/create)、[会话查询](https://docs.stripe.com/api/checkout/sessions/retrieve)、[支付履约与延迟到账](https://docs.stripe.com/checkout/fulfillment)、[通知验签实现](https://github.com/stripe/stripe-python/blob/master/stripe/_webhook.py)、[请求幂等](https://docs.stripe.com/api/idempotent_requests) 和 [Payment Links 订单引用](https://docs.stripe.com/payment-links/url-parameters)。
- 支付宝的 [网站支付与当面付区别](https://aipay.alipay.com/article/684)、[电脑网站支付接口](https://aipay.alipay.com/docs/vibe-pay/ai-web-app-payment-qianyi/api-list/alipay-trade-page-pay.html)、[手机网站支付参数](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/domain/AlipayTradeWapPayModel.java)、[预下单参数](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/domain/AlipayTradePrecreateModel.java)、[异步通知说明](https://aipay.alipay.com/article/2814)、[查单响应字段](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/response/AlipayTradeQueryResponse.java) 和 [官方 SDK 签验实现](https://github.com/alipay/alipay-sdk-java-all/blob/master/v2/src/main/java/com/alipay/api/internal/util/AlipaySignature.java)。
