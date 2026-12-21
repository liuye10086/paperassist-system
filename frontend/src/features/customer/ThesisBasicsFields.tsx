import { useI18n } from '../../shared/i18n'
import PaperKeywordFields from './PaperKeywordFields'
import { useResearchRead } from '../research-results/api'
import ThesisLengthTarget from './ThesisLengthTarget'
import { educationLevels, thesisLanguages, thesisTypes, type ThesisType, type ThesisBasicsDraft,
  type ThesisRequirements, type ThesisLengthTarget as Target } from './thesisProjectRequirements'

export default function ThesisBasicsFields({ draft, saved, projectId, disabled, onChange, onError }: {
  draft: ThesisBasicsDraft; saved?:ThesisRequirements; projectId?:string; disabled: boolean; onChange: (draft: ThesisBasicsDraft) => void; onError: (message: string) => void
}) {
  const { t } = useI18n()
  const type = draft.thesis_type ?? 'empirical'
  const previous = saved?.length_default
  const applicable = previous && previous.language === draft.language &&
    saved?.education_level === draft.education_level && (saved.thesis_type ?? 'empirical') === type
  const query = new URLSearchParams({education_level:draft.education_level,thesis_type:type,language:draft.language})
  if (projectId) query.set('project_id',projectId)
  const suggestion = useResearchRead<Target>('/api/v1/projects/thesis-length-suggestion?' + query,
    !!draft.education_level && !!draft.language && !applicable)
  const target = applicable ? previous : suggestion.data
  const storedBounds = draft.length_override
  const unchangedOverride = storedBounds && JSON.stringify(storedBounds) === JSON.stringify(saved?.length_override)
  const outdated = target?.draft_body_maximum && unchangedOverride &&
    Math.max(storedBounds.minimum ?? 0,storedBounds.maximum ?? 0) > target.draft_body_maximum
  const bounds = outdated ? (applicable ? saved?.length_target : target) : storedBounds ?? target
  function changeBound(key:'minimum'|'maximum', text:string) {
    onChange({...draft,length_override:{minimum:bounds?.minimum ?? null, maximum:bounds?.maximum ?? null,
      [key]:text ? Number(text) : null}})
  }
  return <fieldset className="thesis-basics-fields" disabled={disabled}>
    <div className="thesis-basics-selects">
      <label><span className="customer-required-label">{t('学位层次')}</span><select required value={draft.education_level}
        onChange={event => onChange({ ...draft, education_level: event.target.value as ThesisBasicsDraft['education_level'] })}>
        <option value="" disabled hidden>{t('请选择学位层次')}</option>
        {educationLevels.map(level => <option key={level} value={level}>{t(level)}</option>)}
      </select></label>
      <label>{t('论文类型')}<select value={type}
        onChange={event => onChange({...draft, thesis_type:event.target.value as ThesisType})}>
        {Object.entries(thesisTypes).map(([key,label]) => <option key={key} value={key}>{t(label)}</option>)}
      </select></label>
      <label><span className="customer-required-label">{t('论文语种')}</span><select required value={draft.language}
        onChange={event => onChange({ ...draft, language: event.target.value as ThesisBasicsDraft['language'],
          ...(draft.length_override && {length_override:null}) })}>
        <option value="" disabled hidden>{t('请选择论文语种')}</option>
        {Object.entries(thesisLanguages).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></label>
    </div>
    <label className="thesis-school-field"><span className="customer-required-label">{t('学校名称')}</span><input required maxLength={300} value={draft.school}
      onChange={event => onChange({ ...draft, school: event.target.value })} /></label>
    <label><span className="customer-required-label">{t('论文题目')}</span><input required maxLength={200} value={draft.title}
      onChange={event => onChange({ ...draft, title: event.target.value })} /></label>
    <PaperKeywordFields draft={draft} onChange={value => onChange({ ...draft, ...value })} onError={onError} />
    {draft.education_level && draft.language && <fieldset><legend>{t('论文篇幅')}</legend>
      {target && <ThesisLengthTarget target={target}/>}
      {!applicable && suggestion.error && <p role="alert">{t('篇幅建议读取失败。')}{' '}
        <button type="button" onClick={suggestion.refresh}>{t('重试')}</button></p>}
      <div className="thesis-basics-selects">
        <label>{t('篇幅下限')}<input type="number" min={1} max={target?.draft_body_maximum} step={1} value={bounds?.minimum ?? ''}
          onChange={e => changeBound('minimum',e.target.value)}/></label>
        <label>{t('篇幅上限')}<input type="number" min={1} max={target?.draft_body_maximum} step={1} value={bounds?.maximum ?? ''}
          onChange={e => changeBound('maximum',e.target.value)}/></label>
      </div>
      {target?.draft_body_maximum && <p className="muted">{t(target.unit === 'words' ? '英文初稿正文最多 {count} 词。' : '中文初稿正文最多 {count} 个汉字。',{count:target.draft_body_maximum})}</p>}
      {draft.length_override && <button type="button" onClick={()=>onChange({...draft,length_override:null})}>{t('恢复建议范围')}</button>}
    </fieldset>}
  </fieldset>
}
