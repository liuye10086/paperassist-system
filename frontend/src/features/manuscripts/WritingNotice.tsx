import './writingNotice.css'
import type {ReactNode} from 'react'
import {useI18n} from '../../shared/i18n'
import {useCanViewModelUsage} from '../auth/AuthIdentityContext'
import {estimatedWritingCost} from './writingLiveTypes'

type Action = 'draft' | 'evidence' | 'rules' | 'continuation'
const scopes: Record<Action, string> = {
  draft: '写作材料、所选文献摘录和适用图件',
  evidence: '所选原句和文献摘录',
  rules: '所选规范说明和相关格式属性',
  continuation: '原写作材料和已完成的章节',
}

export default function WritingNotice({action, estimate, split, children, provider = 'OpenAI', id, total}: {
  id?: string
  provider?: string | null
  total?: boolean
  action: Action
  estimate?: number | null
  split?: boolean
  children?: ReactNode
}) {
  const {t} = useI18n()
  const internal = useCanViewModelUsage()
  const amount = internal && estimate != null && Number.isSafeInteger(estimate) && estimate >= 0 ? estimatedWritingCost(estimate) : null
  const fee = !internal ? t('新生成的内容使用本项目额度') : !amount ? t('按实际用量计费') : total ? t('预计费用 {amount}', {amount}) : action === 'continuation'
    ? t('剩余步骤预计 {amount}', {amount}) : t('单次调用预计最多 {amount}', {amount})
  const receiver = provider === 'OpenAI' || provider === 'https://api.openai.com/v1/responses' ? 'OpenAI' : t('外部写作服务')
  return <div className="writing-notice" id={id}>
    <p>{t('将{scope}发给 {provider}，{fee}。', {scope:t(scopes[action]),provider:receiver,fee})}</p>
    <details>
      <summary>{t('查看发送范围和费用说明')}</summary>
      <p>{t('点击提交后，服务商将保存生成记录。')}</p>
      {split && <p>{t('毕业论文可能分章生成，自动纠错不额外扣减项目额度。')}</p>}
      {children}
    </details>
  </div>
}
