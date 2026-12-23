import ActionToast from '../../shared/components/ActionToast'
import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import LocalizedFilePicker from '../files/LocalizedFilePicker'
import { useOperationsRead } from '../operations/operationsApi'
import useDraftLeaveGuard from '../projects/useDraftLeaveGuard'
import { IntakeError } from '../research-intake/api'
import { adminBase, useBillingAction } from './api'
import { channelNames, modeNames, productNames, type ChannelCode, type Mode } from './contracts'
import { minorUnits, priceLabels, type AdminProps, type Price, type Settings } from './adminContracts'
import { ReadResult } from './OrderDetails'
import { AccountAudit } from './AdminOrders'

type SetupProduct = Settings['products'][number]
type ProductInput = Pick<SetupProduct, 'qr_image' | 'stripe_qr_image'> & { usd: string; cny: string; grant: string }
type SetupDraft = { base: Settings; products: ProductInput[]; channels: Settings['channels'] }

function editProduct(product: SetupProduct): ProductInput {
  return {
    usd: String(product.usd_cents / 100), cny: String(product.cny_fen / 100),
    grant: String(product.grant_micro_usd / 1_000_000),
    qr_image: product.qr_image, stripe_qr_image: product.stripe_qr_image,
  }
}

function prepareProduct(value: ProductInput, original: SetupProduct) {
  return {
    code: original.code, cny_fen: minorUnits(value.cny, 2), usd_cents: minorUnits(value.usd, 2),
    grant_micro_usd: minorUnits(value.grant, 6), qr_image: value.qr_image, stripe_qr_image: value.stripe_qr_image,
  }
}

function FixedQr({ plan, channel, image, change, reading }: {
  plan: string; channel: ChannelCode; image: string | null; change: (image: string | null) => void; reading: (busy: boolean) => void
}) {
  const { t } = useI18n()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const imageName = t(channel === 'stripe' ? 'Stripe 收款图片' : '支付宝收款图片')
  const label = plan + ' ' + imageName
  function upload(file: File) {
    setError('')
    if (!['image/png', 'image/jpeg'].includes(file.type) || !file.size || file.size > 512 * 1024) {
      setError('请选择不超过 512 KB 的 PNG 或 JPEG 图片。')
      return
    }
    const reader = new FileReader()
    reading(true)
    setLoading(true)
    reader.onload = () => change(String(reader.result))
    reader.onerror = () => setError('无法读取图片，请重试。')
    reader.onloadend = () => { setLoading(false); reading(false) }
    reader.readAsDataURL(file)
  }
  return <div className="admin-billing-qr" aria-busy={loading}>
    <div className="billing-row">
      <LocalizedFilePicker label={label} accept="image/png,image/jpeg" disabled={loading}
        buttonLabel={t(image ? '更换 {image}' : '上传 {image}', { image: imageName })}
        onSelect={files => { if (files[0]) upload(files[0]) }} />
      {image && <button type="button" className="button-quiet" disabled={loading} aria-label={t('清除 {image}', { image: label })}
        onClick={() => { setError(''); change(null) }}>{t('清除图片')}</button>}
    </div>
    {image && <img src={image} alt={t('{image}预览', { image: label })} />}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
  </div>
}

function FixedProduct({ original, value, change, reading }: {
  original: SetupProduct; value: ProductInput; change: (value: Partial<ProductInput>) => void; reading: (busy: boolean) => void
}) {
  const { t } = useI18n()
  const plan = t(productNames[original.code])
  return <fieldset className="admin-billing-product">
    <legend>{plan}</legend>
    <label>{t('{plan} Stripe 价格（美元）', { plan })}
      <input inputMode="decimal" required value={value.usd} onChange={event => change({ usd: event.target.value })} /></label>
    <label>{t('{plan} 支付宝价格（元）', { plan })}
      <input inputMode="decimal" required value={value.cny} onChange={event => change({ cny: event.target.value })} /></label>
    <label>{t('{plan} 项目额度（美元）', { plan })}
      <input inputMode="decimal" required value={value.grant} onChange={event => change({ grant: event.target.value })} /></label>
    <FixedQr plan={plan} channel="stripe" image={value.stripe_qr_image} change={stripe_qr_image => change({ stripe_qr_image })} reading={reading} />
    <FixedQr plan={plan} channel="alipay" image={value.qr_image} change={qr_image => change({ qr_image })} reading={reading} />
  </fieldset>
}

function SettingsForm({ original, onForbidden, registerLeaveGuard, saved, reload, readError }: Pick<AdminProps, 'onForbidden' | 'registerLeaveGuard'> & {
  original: Settings | null; readError: string; saved: () => void; reload: () => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<SetupDraft | null>(null)
  const [pendingReads, setPendingReads] = useState(0)
  const reading = pendingReads > 0
  const [conflict, setConflict] = useState(false)
  const { busy, run, error, setError } = useBillingAction(onForbidden)
  useDraftLeaveGuard(registerLeaveGuard, !!draft, busy || reading, false)
  // Keep the first version and its price book together until the operator discards the edits.
  const base = draft?.base ?? original
  if (!base) return <ReadResult error={readError} retry={reload} />
  const stale = conflict || !!original && base.revision !== original.revision
  const current = draft ?? { base, products: base.products.map(editProduct), channels: base.channels }
  const products = current.products.map((value, i) => prepareProduct(value, base.products[i]))
  const invalid = products.some(item => !item.usd_cents || !item.cny_fen || !item.grant_micro_usd)
  function trackRead(start: boolean) {
    // Pin the revision before a file read can race a settings refresh.
    if (start) setDraft(previous => previous ?? current)
    setPendingReads(count => count + (start ? 1 : -1))
  }
  function changeProduct(index: number, patch: Partial<ProductInput>) {
    // The two QR readers may finish in either order, interleaved with price edits.
    setDraft(previous => {
      const latest = previous ?? current
      return { ...latest, products: latest.products.map((v, i) => i === index ? { ...v, ...patch } : v) }
    })
  }
  function changeChannel(code: string, patch: { enabled?: boolean; mode?: Mode }) {
    setDraft(previous => {
      const latest = previous ?? current
      return { ...latest, channels: latest.channels.map(channel => channel.code === code ? { ...channel, ...patch } : channel) }
    })
  }
  return <form onSubmit={event => {
    event.preventDefault()
    if (invalid || !draft || reading || stale || !original) return
    const channels = draft.channels.map(({ code, enabled, mode, test }) => ({ code, enabled, mode, test }))
    void run<Settings>(adminBase + '/settings', { revision: draft.base.revision, products, channels }, () => {
      setDraft(null)
      saved()
    }, { method: 'PUT', onError: cause => {
      if (cause instanceof IntakeError && cause.status === 409 && cause.code === 'billing_settings_changed') {
        setConflict(true)
      }
    } })
  }}>
    <p className="operations-note">{t('新价格仅适用于新订单。收款环境和密钥由服务器管理。')}</p>
    {base.channels.some(channel => channel.placeholder_products?.length) &&
      <p className="billing-warning">{t('仅当商品未配置支付宝和 Stripe 收款图片，且未启用自动支付时，新订单才可使用占位方式。客户确认后即可开通，不收款，不计入收入。')}
        {' '}{t('保存设置后，不再符合条件且未确认的占位订单将过期。已开通项目的额度不变。')}</p>}
    <fieldset className="admin-billing-edit" disabled={busy || stale || !original}>
      <legend className="visually-hidden">{t('支付渠道')}</legend>
      <div className="admin-billing-channels">{current.channels.map(channel => {
        const label = t(channelNames[channel.code])
        const configured = channel.test ? channel.test_configured : channel.live_configured
        return <div key={channel.code} className="admin-billing-item">
          <div className="billing-row"><h3>{label}</h3><span className="billing-chip">{t(channel.test ? '测试环境' : '正式环境')}</span></div>
          {!!channel.placeholder_products?.length && <p>{t('当前占位商品为 {products}。', {
            products: channel.placeholder_products.map(code => t(productNames[code])).join(' / '),
          })}</p>}
          <label><input type="checkbox" checked={channel.enabled}
            onChange={event => changeChannel(channel.code, { enabled: event.target.checked })} />{t('启用 {channel}', { channel: label })}</label>
          <label>{t('{channel} 核对方式', { channel: label })}<select value={channel.mode}
            onChange={event => changeChannel(channel.code, { mode: event.target.value as Mode })}>
            {Object.entries(modeNames).map(([code, name]) => <option key={code} value={code}>{t(name)}</option>)}
          </select></label>
          <small>{t('自动支付配置')} · {t('测试环境')} {t(channel.test_configured ? '已配置' : '未配置')}
            {' / '}{t('正式环境')} {t(channel.live_configured ? '已配置' : '未配置')}</small>
          {channel.enabled && channel.mode === 'automatic' && !configured && <p className="billing-warning">{t('当前环境尚未配置自动支付。')}</p>}
        </div>
      })}</div>
      <p className="muted admin-pricing-note">{t('人工收款可复用同一张图片，请自行核对收款渠道和金额。支持 PNG 或 JPEG，单张不超过 512 KB 和 900 万像素。')}</p>
      <div className="admin-billing-products">
        {base.products.map((original, i) => <FixedProduct key={original.code} value={current.products[i]} original={original}
          change={patch => changeProduct(i, patch)} reading={trackRead} />)}
      </div>
      {invalid && <p role="alert" className="billing-warning">{t('价格和额度须大于零。价格最多两位小数，额度最多六位小数。')}</p>}
      {error && !stale && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
      <div className="billing-row">
        <button type="submit" className="button-primary" disabled={!draft || reading || invalid || stale || !original}>{t('保存收款设置')}</button>
        {!stale && <button type="button" disabled={!draft || reading} onClick={() => { setDraft(null); setError('') }}>{t('放弃修改')}</button>}
      </div>
    </fieldset>
    {stale ? <div className="billing-row error-panel" role="alert">
      <span>{t(conflict ? error : '收款设置已更新。本页修改尚未保存，请重新加载后再编辑。')}</span>
      <button type="button" disabled={busy || reading} onClick={() => {
        setDraft(null)
        setConflict(false)
        setError('')
        reload()
      }}>{t('放弃修改并重新加载')}</button>
    </div> : !original && <ReadResult error={readError} retry={reload} />}
  </form>
}

type PriceKey = keyof typeof priceLabels
const priceKeys = Object.keys(priceLabels) as PriceKey[]
const priceInputs = { model: '', input_micro_usd_per_million: '', cached_input_micro_usd_per_million: '',
  output_micro_usd_per_million: '', cache_write_micro_usd_per_million: '', tool_micro_usd: '' }

function ModelPrices({ active, onForbidden, registerLeaveGuard }: AdminProps) {
  const { t } = useI18n()
  const read = useOperationsRead<{ items: Price[] }>(adminBase + '/prices', onForbidden, active)
  const [draft, setDraft] = useState(priceInputs)
  const [saved, setSaved] = useState(false)
  const { busy, error, run, setError } = useBillingAction(onForbidden)
  useDraftLeaveGuard(registerLeaveGuard, draft !== priceInputs, busy, false)
  return <section>
    <h3>{t('模型与工具单价')}</h3>
    <p className="muted admin-pricing-note">{t('模型单价按每百万 Token 的微美元数填写，工具单价按每次调用的微美元数填写。留空表示未知。新版只影响后续调用。')}</p>
    <form className="admin-billing-form" onChange={() => setSaved(false)} onSubmit={event => {
      event.preventDefault()
      const prices = Object.fromEntries(priceKeys.map(key => [key, draft[key] === '' ? null : Number(draft[key])]))
      if (!draft.model.trim() || Object.values(prices).some(v => v !== null && (!Number.isSafeInteger(v) || v < 0))) {
        setError('请填写模型名称和非负整数单价。')
        return
      }
      void run(adminBase + '/prices', { model: draft.model.trim(), ...prices }, () => {
        setSaved(true)
        setDraft(priceInputs)
        read.reload()
      })
    }}>
      <label>{t('模型名称')}<input required disabled={busy} value={draft.model} maxLength={128}
        onChange={event => setDraft({ ...draft, model: event.target.value })} /></label>
      {priceKeys.map(key => <label key={key}>{t(priceLabels[key])}
        <input disabled={busy} type="number" min={0} step={1} value={draft[key]}
          required={key !== 'cache_write_micro_usd_per_million' && key !== 'tool_micro_usd'}
          onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
      <button type="submit" className="button-primary" disabled={busy}>{t('保存新版单价')}</button>
    </form>
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    {saved && <ActionToast onDismiss={() => setSaved(false)}>{t('已保存新版单价。')}</ActionToast>}
    {!read.data ? <ReadResult error={read.error} retry={read.reload} /> : read.data.items.map(item =>
      <details key={item.model + ':' + item.version}><summary>{item.model}</summary>
        <dl className="operations-facts">{priceKeys.map(key => <div key={key}><dt>{t(priceLabels[key])}</dt><dd>{item[key] ?? t('未知')}</dd></div>)}</dl>
        <button type="button" disabled={busy} onClick={() => {
          const values = { ...priceInputs, model: item.model }
          for (const key of priceKeys) values[key] = String(item[key] ?? '')
          setSaved(false)
          setDraft(values)
        }}>{t('用此版本填写')}</button>
      </details>)}
  </section>
}

export default function AdminSettings(props: AdminProps) {
  const { t } = useI18n()
  const [saved, setSaved] = useState(0)
  const [showReceipt, setShowReceipt] = useState(false)
  const read = useOperationsRead<Settings>(adminBase + '/settings', props.onForbidden, props.active)
  const invalidVersion = read.data && (!Number.isSafeInteger(read.data.revision) || read.data.revision < 0)
  return <>
    <h2 className="visually-hidden">{t('套餐与收款设置')}</h2>
    {showReceipt && <ActionToast onDismiss={() => setShowReceipt(false)}>{t('收款设置已保存。')}</ActionToast>}
    <SettingsForm original={invalidVersion ? null : read.data} {...props}
      readError={invalidVersion ? '无法核实收款设置版本，请重新加载。' : read.error}
      saved={() => { setShowReceipt(true); setSaved(n => n + 1); read.reload() }} reload={() => { setSaved(0); read.reload() }} />
    <ModelPrices {...props} />
    <AccountAudit key={saved} {...props} />
  </>
}
