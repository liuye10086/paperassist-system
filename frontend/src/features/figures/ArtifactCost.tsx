import {useI18n} from '../../shared/i18n'

import {useCanViewModelUsage} from '../auth/AuthIdentityContext'

export type ArtifactModel = {
  configured: boolean
  model: string | null
  message: string
  message_code?: string
  message_params?: Record<string, string | number>
  token_cost_limit_micro_usd?: number
}

export default function ArtifactCost({config, plot=false}: {config:ArtifactModel; plot?:boolean}) {
  const {t,locale} = useI18n()
  if (!useCanViewModelUsage()) return <p className="muted">
    {t('外部模型')} · {config.model || 'OpenAI'} · {t('新生成的内容使用本项目额度，读取已有成果不消耗额度。')}
  </p>
  const estimate = config.token_cost_limit_micro_usd
  const amount = estimate != null && Number.isSafeInteger(estimate) && estimate >= 0
    ? new Intl.NumberFormat(locale, {style:'currency', currency:'USD', maximumFractionDigits:6}).format(estimate / 1_000_000)
    : t('待核对')
  return <p className="muted">
    {t('模型 {model} · Token 费用估算上限 {amount}。', {model:config.model || 'OpenAI', amount})}
    {t(plot ? '绘图工具另计，按实际用量收费。' : '按实际用量收费。')}
  </p>
}
