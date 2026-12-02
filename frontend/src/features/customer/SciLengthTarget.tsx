import {useI18n} from '../../shared/i18n'
import type {BodyLength, LengthRequirement} from './sciProjectSettings'

export default function SciLengthTarget({target}: {target: BodyLength | LengthRequirement}) {
  const {t} = useI18n()
  if ('text' in target) return <>{target.text}</>
  const unit = t(target.unit === 'words' ? '英文词数' : '中文汉字数')
  const {min, max} = target
  if (min !== undefined && max !== undefined) return <>{t('{min}–{max}（{unit}）', {min, max, unit})}</>
  return <>{min !== undefined ? t('至少 {count}（{unit}）', {count:min, unit}) :
    t('最多 {count}（{unit}）', {count:max!, unit})}</>
}
