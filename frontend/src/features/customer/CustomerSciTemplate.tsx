import ActionToast from '../../shared/components/ActionToast'
import DelayedStatus from '../../shared/components/DelayedStatus'
import {useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {ReadPreviews} from '../../shared/hooks/useReadPreview'
import {safeError, useI18n, type Locale} from '../../shared/i18n'
import {isCustomSciSection, maxSciSections, validSciTemplate, type SciSection, type SciTemplate} from '../manuscripts/articleStructure'
import {WorkspaceIcon} from '../projects/WorkspaceShell'
import useDraftLeaveGuard, {type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {IntakeError, intakeRequest, projectBase} from '../research-intake/api'
import {useStepRead} from './useStepRead'
import {useSciListDrag} from './useSciListDrag'
import JournalCatalog from '../journals/JournalCatalog'
import type { SciSettings } from './sciProjectSettings'
import type {SciResources} from './CustomerSciResources'

type FormatField = Pick<SciSection, 'en' | 'zh'>
type FormatGuide = {
  title_fields: FormatField[]
  keywords: FormatField
  optional_sections: {after: string; section: SciSection}[]
}
type FormatRow = {id: string; field: FormatField; number: number; wordField?: true}
type ChapterGroup = {id: string; sections: SciSection[]; endIndex: number}

type TemplateSettings = {
  target_journal?: SciSettings['target_journal']
  revision: number
  article_type: SciTemplate['article_type'] | null
  selected_template_id: string | null
  selected_sections: SciSection[] | null
  templates: (SciTemplate & {format_guide?: FormatGuide})[]
  combine_review_topics?: boolean
  figure_workflow?: boolean
}

function defaultSectionLevel(id: string) {
  return id === 'title' ? 0 : 1
}

function sectionLevel(section: SciSection) {
  return section.id === 'title' ? 0 : section.level ?? 1
}

function groupChapters(sections: SciSection[]) {
  const groups: ChapterGroup[] = []
  for (const [index, section] of sections.entries()) {
    const previous = groups.at(-1)
    if (section.id !== 'references' && sectionLevel(section) > 1 && previous && previous.id !== 'title') {
      previous.sections.push(section)
      previous.endIndex = index + 1
    } else {
      groups.push({id: section.id, sections: [section], endIndex: index + 1})
    }
  }
  return groups
}

function sameSections(left: SciSection[], right: SciSection[]) {
  return left.length === right.length && left.every((section, index) => {
    const other = right[index]
    return section.id === other.id && section.en === other.en && section.zh === other.zh &&
      (section.level ?? defaultSectionLevel(section.id)) === (other.level ?? defaultSectionLevel(other.id))
  })
}

function DragHandle({heading, fixed, ...handle}: ComponentProps<'button'> & {
  heading: string; fixed: boolean
}) {
  const {t} = useI18n()
  const label = t(fixed ? '{heading}（固定位置）' : '拖动 {heading}', {heading})
  return <button type="button" className="button-quiet sci-template-grip" aria-label={label} {...handle}
    title={handle.disabled ? label : t('拖动排序，或按方向键 ↑/↓')} aria-keyshortcuts={handle.disabled ? undefined : 'ArrowUp ArrowDown'}>
    <WorkspaceIcon name="menu" />
  </button>
}

function FormatItem({en, zh, fields, number, children}: FormatField & {
  fields: readonly (keyof FormatField)[]; number: number; children?: ReactNode
}) {
  const {t} = useI18n()
  const titles = {en, zh}
  return <div className="sci-template-outline-row">
    <div className="sci-template-section-row sci-template-format-row">
      <span className="sci-template-number" aria-hidden="true">{number}.</span>
      {fields.map(field => <textarea key={field} className="sci-template-title" rows={1} readOnly
        aria-label={t(field === 'zh' ? '第 {number} 项中文标题' : '第 {number} 项英文标题', {number})}
        lang={field === 'zh' ? 'zh-CN' : 'en'} value={titles[field]}
        title={field === 'zh' ? t('第 {number} 项中文标题', {number}) : titles[field]} />)}
      {children}
    </div>
  </div>
}

// Called only from the explicit template action, never from opening a resource URL.
async function saveEmptySciResources(projectId:string, templateId:string, revision:number, signal:AbortSignal) {
  const path = projectBase(projectId) + '/sci-resources'
  const empty = (state:SciResources) => state?.template_id === templateId &&
    Array.isArray(state.chapters) && state.chapters.length > 0 &&
    Array.isArray(state.figures) && !state.figures.length &&
    Array.isArray(state.placements) && !state.placements.length
  try {
    const current = await intakeRequest<SciResources>(path, {signal})
    if (!empty(current) || current.revision !== revision || signal.aborted) return false
    const saved = await intakeRequest<SciResources>(path, {
      method:'PUT', headers:{'Content-Type':'application/json'}, signal,
      body:JSON.stringify({expected_revision:revision, placements:[]}),
    })
    return empty(saved) && (saved.revision === revision || saved.revision === revision + 1)
  } catch (cause) {
    // A stale catalogue, unavailable source or uncertain save opens the existing resource editor.
    if (signal.aborted || cause instanceof IntakeError && [401,403].includes(cause.status)) throw cause
    return false
  }
}

export default function CustomerSciTemplate({projectId, language, headingRef, registerLeaveGuard, onDetails, onContinue}: {
  projectId: string
  language: Locale
  headingRef: Ref<HTMLHeadingElement>
  registerLeaveGuard: RegisterLeaveGuard
  onDetails: () => void
  onContinue: (skipResources: boolean) => void
}) {
  const {t, locale} = useI18n()
  const url = projectBase(projectId) + '/sci-template'
  const previews = useContext(ReadPreviews)
  const read = useStepRead<TemplateSettings>(url, true)
  const [choice, setChoice] = useState<string | null>(null)
  const [showChinese, setShowChinese] = useState(false)
  const [editedSections, setEditedSections] = useState<{templateId: string; sections: SciSection[]} | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const focusNewSection = useRef<string | null>(null)
  const addChapterButton = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const abort = () => request.current?.abort()
    const unsubscribe = onApiSessionChanged(abort)
    return () => {abort(); unsubscribe()}
  }, [])

  const settings = read.data ?? read.preview
  const journal = settings?.target_journal
  const options = Array.isArray(settings?.templates)
    ? settings.templates.filter(template => validSciTemplate(template) && template.article_type === settings.article_type)
    : []
  const template = options.find(option => option.id === (choice ?? settings?.selected_template_id)) ?? options[0]
  const selected = !!template && template.id === settings?.selected_template_id
  const savedSections = (selected && settings?.selected_sections ? settings.selected_sections : template?.sections) ?? []
  const sections = editedSections && editedSections.templateId === template?.id ? editedSections.sections : savedSections
  const formatGuide = template?.format_guide
  const availableSections = formatGuide?.optional_sections.filter(option => !sections.some(row => row.id === option.section.id)) ?? []
  const chapterGroups = groupChapters(sections)
  let rowNumber = 1
  const chapterRows = chapterGroups.map(group => {
    const chapterNumber = rowNumber++
    const attachedRows: FormatRow[] = []
    const rows = group.sections.map((section, position) => {
      const number = position === 0 ? chapterNumber : `${chapterNumber}.${position}`
      if (section.id === 'title' && formatGuide) {
        for (const field of formatGuide.title_fields) attachedRows.push({id:field.en, field, number:rowNumber++, wordField:true})
      }
      if (section.id === 'abstract' && formatGuide) {
        attachedRows.push({id:'keywords', field:formatGuide.keywords, number:rowNumber++})
      }
      return {section, number}
    })
    const optionalRows = group.sections.flatMap(section => availableSections.filter(item => item.after === section.id))
      .map(({section}) => ({section, number: rowNumber++}))
    return {rows, attachedRows, optionalRows}
  })
  const review = template?.article_type === 'narrative_review'
  const dirty = !sameSections(sections, savedSections)
  const locked = saving || read.loading || !read.data || !read.valid
  useDraftLeaveGuard(registerLeaveGuard, dirty, saving)

  const outline = sections.map(section => {
    const {id, en, zh} = section
    const level = sectionLevel(section)
    return {id, en: en.trim(), zh: zh.trim(), ...(level !== defaultSectionLevel(id) ? {level} : {})}
  })
  const complete = outline.every(section => section.en && section.zh)
  const unique = new Set(outline.map(row => row.en)).size === outline.length && new Set(outline.map(row => row.zh)).size === outline.length
  const canSave = !!template && complete && unique && !locked && !read.error
  const updateSections = (value: SciSection[]) => {
    if (template) setEditedSections({templateId: template.id, sections: value})
    setError('')
  }
  const {listRef, sorting, row:dragRow, handle:dragHandle} = useSciListDrag({items:chapterGroups, id:group => group.id, locked, snapToSlot:true,
    onReorder: groups => updateSections(groups.flatMap(group => group.sections)),
    range:() => ({first:1, last:chapterGroups.length - 2})})

  function insertChapter(section: SciSection, index: number) {
    focusNewSection.current = section.id
    updateSections([...sections.slice(0, index), section, ...sections.slice(index)])
  }

  function addChapter(index: number, level = 1) {
    setShowChinese(true)
    insertChapter({id: 'sci-section-' + crypto.randomUUID().replaceAll('-', ''), en: '', zh: '', level}, index)
  }

  async function applyTemplate() {
    if (!settings || !template || !canSave || request.current) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    setError('')
    try {
      const response = await intakeRequest<TemplateSettings>(url, {
        method: 'PUT', headers: {'Content-Type': 'application/json'}, signal: controller.signal,
        body: JSON.stringify({expected_revision: settings.revision, template_id: template.id, sections: outline,
          combine_review_topics: review || undefined, figure_workflow:true}),
      })
      if (controller.signal.aborted) return
      if (response?.selected_template_id !== template.id || response.article_type !== template.article_type ||
          ![settings.revision, settings.revision + 1].includes(response.revision) ||
          !sameSections(response.selected_sections ?? [], outline) || response.figure_workflow === false ||
          review && response.combine_review_topics !== true) {
        throw new Error('模板保存结果待确认，请重试。')
      }
      previews?.set(url, response)
      const empty = await saveEmptySciResources(projectId, template.id, response.revision, controller.signal)
      if (!controller.signal.aborted) onContinue(empty)
    } catch (cause) {
      if (controller.signal.aborted) return
      setError(safeError(cause, 'SCI 模板保存失败，请重试。'))
      if (cause instanceof IntakeError && cause.status === 409) read.refresh()
    } finally {
      request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  const english = language === 'en'
  const canCollapse = english && locale === 'en'
  const collapsed = canCollapse && !showChinese && complete && unique && !error
  const fields = collapsed ? (['en'] as const) : english ? (['en', 'zh'] as const) : (['zh', 'en'] as const)
  const interfaceHeadingField = locale === 'en' ? 'en' : 'zh'
  const outlineLabel = t(formatGuide ? '稿件结构' : '初稿章节')
  return <section className="customer-section sci-template-step">
    <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">{t('论文模板与配图')}</h1>
    <JournalCatalog projectId={projectId} initialQuery={journal?.name ?? (journal?.choice === 'science' ? 'Science' : '')} />
    <div className="sci-template-panel">
      {read.error ? <p role="alert" className="error-panel">{t(read.error)}{' '}
        <button type="button" onClick={read.refresh}>{t('重试')}</button></p>
        : !settings ? <DelayedStatus>{t('正在读取 SCI 模板……')}</DelayedStatus>
        : !settings.article_type ? <div>
          <p>{t('请先在项目资料中选择论文类型。')}</p>
          <button type="button" onClick={onDetails}>{t('补充 SCI 建项资料')}</button>
        </div> : !template ? <p role="alert">{t('当前论文类型没有可用模板。')}</p> : <>
          <label>{t('SCI 模板')}
            <select value={template.id} disabled={locked} onChange={event => {
              setChoice(event.target.value)
              setEditedSections(null)
              setError('')
            }}>
              {options.map(option => <option key={option.id} value={option.id}>{t(option.name)}</option>)}
            </select>
          </label>
          <div className="sci-template-outline" data-english-only={collapsed || undefined}>
            <div className="sci-template-outline-heading">
              <h2>{outlineLabel}</h2>
              {canCollapse && <button type="button" className="button-quiet" aria-expanded={!collapsed}
                disabled={!complete || !unique || !!error || locked} onClick={() => setShowChinese(collapsed)}>
                {t(collapsed ? '显示中文标题' : '隐藏中文标题')}
              </button>}
              <button ref={addChapterButton} type="button" className="button-accent sci-template-add"
                onClick={() => addChapter(sections.length - 1)} disabled={locked || sections.length >= maxSciSections}>
                <WorkspaceIcon name="plus" />{t('添加章节')}
              </button>
            </div>
            <ol className="sci-sortable-list" role="list" aria-label={outlineLabel}
              ref={listRef} data-sorting={sorting || undefined}>
              {chapterGroups.map((group, index) => <li key={group.id} {...dragRow(index)}>
                {chapterRows[index].rows.map(({section, number}, position) => {
                  const level = sectionLevel(section)
                  const fixed = section.id === 'title' || section.id === 'references'
                  const heading = section[interfaceHeadingField] || t('第 {number} 章', {number})
                  const addLabel = t('为“{heading}”添加副标题', {heading})
                  const next = group.sections[position + 1]
                  const hasSubheadings = next && sectionLevel(next) > level
                  return <div key={section.id} className={`sci-template-outline-row${level > 1 ? ' sci-template-subheading' : ''}`}>
                    <div className="sci-template-section-row">
                      {position === 0 && <DragHandle {...dragHandle(index)} fixed={fixed} heading={heading} />}
                      <span className="sci-template-number" aria-hidden="true">{position === 0 ? `${number}.` : number}</span>
                      {fields.map(field => <textarea key={field} className="sci-template-title" rows={1} maxLength={200} disabled={locked}
                        ref={field === fields[0] ? input => {
                          if (input && focusNewSection.current === section.id) {
                            input.focus()
                            focusNewSection.current = null
                          }
                        } : undefined}
                        aria-label={t(field === 'zh' ? '第 {number} 项中文标题' : '第 {number} 项英文标题', {number})}
                        lang={field === 'zh' ? 'zh-CN' : 'en'} value={section[field]}
                        title={field === 'zh' ? t('第 {number} 项中文标题', {number}) : section[field]}
                        onChange={event => {
                          const text = event.target.value.replace(/[\r\n]/g, '')
                          updateSections(sections.map(row => row.id === section.id ? {...row, [field]: text} : row))
                        }} />)}
                      {!fixed && level === 1 ? <button type="button" className="button-accent sci-template-action sci-template-add-subheading"
                        aria-label={addLabel} title={addLabel} disabled={locked || sections.length >= maxSciSections}
                        onClick={() => addChapter(group.endIndex, 2)}><WorkspaceIcon name="plus" /></button>
                        : section.id === 'title' && <span className="sci-template-action sci-template-level">{t('论文标题样式')}</span>}
                      {isCustomSciSection(section.id) && <button type="button" className="button-quiet sci-template-remove"
                        disabled={locked || hasSubheadings} title={hasSubheadings ? t('请先移除下级标题') : undefined}
                        aria-label={t('删除第 {number} 章', {number})} onClick={event => {
                          const chapter = level > 1 ? event.currentTarget.closest('li') : null
                          const focusTarget = chapter?.querySelector<HTMLButtonElement>('.sci-template-add-subheading:not(:disabled)')
                            ?? chapter?.querySelector<HTMLTextAreaElement>('.sci-template-title') ?? addChapterButton.current
                          updateSections(sections.filter(row => row.id !== section.id))
                          focusTarget?.focus({preventScroll:true})
                        }}>×</button>}
                    </div>
                  </div>
                })}
                {chapterRows[index].attachedRows.map(({id, field, number, wordField}) =>
                  <FormatItem key={id} {...field} fields={fields} number={number}>
                    {wordField && <span className="sci-template-action sci-template-level">{t('在 Word 填写')}</span>}
                  </FormatItem>)}
                {chapterRows[index].optionalRows.map(({section, number}) =>
                  <FormatItem key={section.id} {...section} fields={fields} number={number}>
                    <button type="button" className="button-quiet sci-template-action" disabled={locked || sections.length >= maxSciSections}
                      onClick={() => insertChapter(section, group.endIndex)}>{t('添加 {heading}', {heading: section[interfaceHeadingField]})}</button>
                  </FormatItem>)}
              </li>)}
            </ol>
          </div>
          {(!complete || !unique) && <p role="alert" className="error-panel">{t('章节标题不能为空，主章节标题不得重复。')}</p>}
        </>}
      {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    </div>
    {template && <footer className="customer-step-actions">
      <button type="button" className="button-primary" disabled={!canSave} onClick={() => void applyTemplate()}>
        {t(saving ? '正在保存……' : '使用模板并继续')}
      </button>
    </footer>}
  </section>
}
