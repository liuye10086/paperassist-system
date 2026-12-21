import { useId, type ChangeEvent } from 'react'
import { useI18n } from '../../shared/i18n'
import PaperKeywordFields from './PaperKeywordFields'
import { LegacySciHistory } from './SciSettingsSummary'
import { articleTypes, journalPresetRows, type SciSettingsDraft } from './sciProjectSettings'

const journalRows = [...journalPresetRows, ['other']] as const
const bodyLengthBounds = [['min', '正文下限'], ['max', '正文上限']] as const
const bodyLengthPresets = ['3000', '5000', '8000', '10000', '15000']

type Props = {
  draft: SciSettingsDraft
  disabled: boolean
  mode?: 'create' | 'edit'
  onChange: (draft: SciSettingsDraft) => void
  onError: (message: string) => void
}

export default function SciSettingsFields({ draft, disabled, mode = 'edit', onChange, onError }: Props) {
  const { t, locale } = useI18n()
  const journalLabel = useId()
  const journal = draft.target_journal
  const customJournal = journal.selection === 'other'
  const findings = draft.figure_findings
  const isCreating = mode === 'create'
  const singleFindingLabel = !isCreating && locale === 'en'
    ? <span>{t('主要发现')}<br />{t('（可稍后补充）')}</span>
    : t('主要结果（可稍后补充）')
  const length = draft.body_length ?? {unit: 'words', min: '', max: ''}
  const bodyLengthFields = <fieldset><legend>{t('正文篇幅目标（可选）')}</legend>
    <div className={isCreating ? 'sci-body-length-controls' : 'sci-inline-controls'}>
      <label>{t('计数单位')}<select value={length.unit} onChange={e => onChange({...draft,
        body_length: {...length, unit: e.target.value as typeof length.unit}})}>
        <option value="words">{t('英文词数')}</option><option value="hanzi">{t('中文汉字数')}</option>
      </select></label>
      {bodyLengthBounds.map(([bound, label]) => {
        const value = length[bound]
        const changeBound = (event: ChangeEvent<HTMLSelectElement | HTMLInputElement>) =>
          onChange({ ...draft, body_length: { ...length, [bound]: event.target.value } })
        return <label key={bound}>{t(label)}
          {isCreating ? <select value={value} onChange={changeBound}>
            <option value="">{t('未设置')}</option>
            {value && !bodyLengthPresets.includes(value) && <option value={value} disabled hidden>{value}</option>}
            {bodyLengthPresets.map(preset => <option key={preset} value={preset}>{preset}</option>)}
          </select> : <input type="number" min={1} step={1} value={value} onChange={changeBound} />}
        </label>
      })}
    </div><p>{t('可只填一项。正文不含摘要、标题、图表、致谢和参考文献。')}</p>
  </fieldset>

  return <fieldset className="sci-settings-fields" disabled={disabled}>
    <label><span className="customer-required-label">{t('论文类型')}</span><select required value={draft.article_type}
      onChange={event => onChange({ ...draft, article_type: event.target.value as SciSettingsDraft['article_type'] })}>
      <option value="" disabled hidden>{t('请选择论文类型')}</option>
      {Object.entries(articleTypes).map(([value, name]) => <option key={value} value={value}>{t(name)}</option>)}
    </select></label>
    <label className="sci-settings-title"><span className="customer-required-label">{t('拟定论文题目')}</span><input required maxLength={200} value={draft.proposed_title}
      onChange={event => onChange({ ...draft, proposed_title: event.target.value })} /></label>
    <PaperKeywordFields draft={draft} onChange={value => onChange({ ...draft, ...value })} onError={onError} />
    {!isCreating && bodyLengthFields}
    <div className="sci-journal-field">
      <span id={journalLabel} className="customer-required-label">{t('目标期刊')}</span>
      <div className="sci-journal-options" role="group" aria-labelledby={journalLabel}>
        {journalRows.map(row => <div className="sci-inline-controls" key={row[0]}>
          {row.map(option => <div className="sci-journal-option" key={option}>
            <label>
              <input type="radio" name={journalLabel} value={option} checked={journal.selection === option} required
                onChange={() => onChange({ ...draft, target_journal: { ...journal, selection: option } })} />
              {option === 'other' ? t('其他期刊') : option}
            </label>
            {option === 'other' && <input className="sci-journal-name" aria-label={t('期刊名称')} placeholder={t('期刊名称')} maxLength={200}
              required={customJournal} disabled={!customJournal} value={customJournal ? journal.customName : ''}
              onChange={event => onChange({ ...draft, target_journal: { ...journal, customName: event.target.value } })} />}
          </div>)}
        </div>)}
      </div>
    </div>
    {isCreating && bodyLengthFields}
    {draft.article_type === 'research' && (findings.length ? findings : [null]).map((finding, index) =>
      <label key={index}>{findings.length > 1 ? t('发现 {number}', { number: index + 1 }) : singleFindingLabel}
        <textarea rows={3} maxLength={20000} value={finding?.finding ?? ''} onChange={event => {
          const text = event.target.value
          const rows = finding ? findings.map((row, i) => i === index ? { ...row, finding: text } : row)
            : [{ id: crypto.randomUUID(), finding: text }]
          onChange({ ...draft, figure_findings: rows })
        }} />
      </label>)}
    {draft.legacy_draft && <LegacySciHistory settings={draft.legacy_draft} heading="原建项草稿" />}
  </fieldset>
}
