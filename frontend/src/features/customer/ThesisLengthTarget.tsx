import {useI18n} from '../../shared/i18n'
import SciLengthTarget from './SciLengthTarget'
import type {ThesisLengthTarget as Target, ThesisLengthRule} from './thesisProjectRequirements'

export default function ThesisLengthTarget({target}: {target:Target}) {
  const {t} = useI18n()
  const source = {school:'学校要求', product:'产品建议', customer:'客户自定', draft:'初稿上限'} as const
  function range(rule:ThesisLengthRule) {
    return <SciLengthTarget target={{unit:rule.unit === 'words' ? 'words' : 'hanzi',
      min:rule.minimum ?? undefined, max:rule.maximum ?? undefined}}/>
  }
  const references = target.reference_requirements?.filter(rule=>rule.source_kind==='school')
  return <>
    <p className="thesis-length-target"><strong>{t(target.scope === 'whole' ? '初稿全文篇幅' : '初稿正文篇幅')}</strong>{' · '}
      {range(target)}{' · '}{t(target.source_kind === 'school' && target.draft_body_maximum
        ? '按校规及初稿上限' : source[target.source_kind])}
      {!references?.length && target.source_kind === 'school' && t('（{source}）',{source:target.source})}
    </p>
    {target.additional_requirements?.map(rule=><p key={rule.scope}>{t(rule.scope==='whole' ? '初稿全文篇幅':'初稿正文篇幅')}{' · '}{range(rule)}</p>)}
    {references?.map((rule,index)=><p key={index} className="muted"><strong>{t('学校完整论文要求')}</strong>{' · '}
      {t(rule.scope==='whole' ? '全文':'正文')}{' · '}{range(rule)}{t('（{source}）',{source:rule.source})}</p>)}
  </>
}
