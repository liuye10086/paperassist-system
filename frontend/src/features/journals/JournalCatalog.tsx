import ActionToast from '../../shared/components/ActionToast'
import {useEffect, useRef, useState} from 'react'
import {onApiSessionChanged} from '../../shared/api/client'
import {useI18n} from '../../shared/i18n'
import {intakeRequest, jsonRequest, projectBase} from '../research-intake/api'
import {useResearchRead} from '../research-results/api'
import './journals.css'

type Journal = {
  id: string; name: string; publisher: string; issns: string[]; topics: string[]; disciplines: string[]
  languages: string[]; homepage: string; guide_url: string; source_url: string
}
type CatalogProfile = {
  id: string; project_id: string; name: string
  open_catalog: {
    journal: Journal; retrieved_on: string
    statistic: {year: number; count: number | null; issn: string | null; source_url: string; method: string}
  }
}

function JournalIdentity({journal}: {journal: Journal}) {
  return <p>{[journal.publisher, journal.issns.join(' / '), journal.disciplines.join(' / ')].filter(Boolean).join(' · ')}</p>
}

function CatalogSource({profile}: {profile: CatalogProfile}) {
  const {t} = useI18n()
  const {journal, statistic, retrieved_on} = profile.open_catalog
  return <article className="journal-profile">
    <h4>{journal.name}</h4>
    <JournalIdentity journal={journal} />
    <p>{t('Crossref 期刊文章记录数')}</p>
    <strong>{statistic.count === null ? t('{year} 年 · 数据未取得', {year:statistic.year})
      : t('{year} 年 · {count} 条', {year:statistic.year, count:statistic.count})}</strong>
    <p>{t('按发表日期统计 Crossref 已登记 DOI、类型为期刊文章的记录。')}</p>
    <p>{t('统计使用的 ISSN')} · {statistic.issn || t('未注明')} · {t('获取日期')} · {retrieved_on}</p>
    <p><a href={journal.source_url} target="_blank" rel="noreferrer">{t('DOAJ 期刊记录')}</a>
      {statistic.source_url && <> · <a href={statistic.source_url} target="_blank" rel="noreferrer">{t('Crossref 统计来源')}</a></>}
      {journal.guide_url && <> · <a href={journal.guide_url} target="_blank" rel="noreferrer">{t('投稿指南')}</a></>}</p>
  </article>
}

type CatalogProps = {projectId: string; initialQuery?: string}

function OpenCatalog({projectId, initialQuery = ''}: CatalogProps) {
  const {t} = useI18n()
  const base = projectBase(projectId) + '/journals/catalog'
  const saved = useResearchRead<{items: CatalogProfile[]}>(base + '/profiles', true)
  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState(String(currentYear - 1))
  const [draft, setQuery] = useState<string | null>(null)
  const query = draft ?? (initialQuery.length <= 140 ? initialQuery : '')
  const [results, setResults] = useState<Journal[] | null>(null)
  const [active, setActive] = useState<CatalogProfile | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const replay = useRef(new Map<string,string>())

  useEffect(() => {
    const cancel = () => pending.current?.abort()
    const unsubscribe = onApiSessionChanged(cancel)
    return () => { cancel(); unsubscribe() }
  }, [])

  async function act(operation: (signal: AbortSignal) => Promise<void>, failure: string) {
    if(pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setError(''); setBusy(true)
    try {
      await operation(controller.signal)
    } catch {
      if(!controller.signal.aborted) setError(failure)
    } finally {
      pending.current = null
      if(!controller.signal.aborted) setBusy(false)
    }
  }

  function search() {
    setResults(null); setActive(null)
    void act(async signal => {
      const response = await intakeRequest<{items: Journal[]}>(base + '/search?' + new URLSearchParams({q:query.trim()}), {signal})
      if(!signal.aborted) setResults(response.items)
    }, 'DOAJ 检索暂不可用，请稍后重试。')
  }

  function save(journal: Journal) {
    const identity = journal.id + '/' + year
    const key = replay.current.get(identity) ?? crypto.randomUUID()
    replay.current.set(identity, key)
    void act(async signal => {
      const profile = await intakeRequest<CatalogProfile>(base + '/profiles',
        {...jsonRequest({doaj_id:journal.id, year:Number(year)}, key), signal})
      if(signal.aborted) return
      replay.current.delete(identity)
      setActive(profile); setResults(null); saved.refresh()
    }, '期刊资料保存失败，请重试。')
  }

  const validYear = /^\d{4}$/.test(year) && Number(year) >= 1600 && Number(year) <= currentYear
  return <div className="journal-panel">
    <form className="journal-field-grid" onSubmit={event => {event.preventDefault(); if(query.trim().length >= 2) search()}}>
      <label>{t('期刊名称或 ISSN')}<input required minLength={2} maxLength={140} value={query} disabled={busy}
        onChange={e => {setQuery(e.target.value);setResults(null);setActive(null)}} /></label>
      <label>{t('统计年份')}<input type="number" min={1600} max={currentYear} required value={year} disabled={busy}
        onChange={e => {setYear(e.target.value);setActive(null)}} /></label>
      <button type="submit" disabled={busy || query.trim().length < 2 || !validYear}>{t('搜索 DOAJ')}</button>
    </form>
    {busy && <p role="status">{t('正在查询期刊资料……')}</p>}
    {error && <ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}
    {results && (results.length ? <ul>{results.map(journal => {
      const existing = saved.data?.items.find(profile =>
        profile.project_id === projectId && profile.open_catalog.journal.id === journal.id &&
        profile.open_catalog.statistic.year === Number(year) && profile.open_catalog.statistic.count !== null)
      return <li key={journal.id}>
        <strong>{journal.name}</strong><JournalIdentity journal={journal} />
        {existing && <button type="button" disabled={busy} onClick={() => setActive(existing)}>
          {t('查看已保存的期刊资料')}
        </button>}
        <button type="button" disabled={busy || saved.loading || !validYear} onClick={() => save(journal)}>
          {t(existing ? '重新查询年度统计' : '保存并查询年度统计')}
        </button>
      </li>
    })}</ul> : <p role="status">{t('DOAJ 未找到匹配期刊。')}</p>)}
    <h3>{t('已保存的开放期刊')}</h3>
    {saved.error && <p role="alert">{t('期刊资料读取失败。')} <button type="button" onClick={saved.refresh}>{t('重试')}</button></p>}
    {!saved.error && saved.data?.items.length === 0 && <p>{t('尚未保存开放期刊。')}</p>}
    {saved.data?.items.map(item => <button key={item.id} type="button" className="journal-list-row"
      aria-pressed={active?.id === item.id} onClick={() => setActive(item)}>
      {item.name} · {item.open_catalog.journal.issns.join(' / ')} · {item.open_catalog.statistic.year}
    </button>)}
    {active && <CatalogSource profile={active} />}
  </div>
}

export default function JournalCatalog({projectId, initialQuery}: CatalogProps) {
  const {t} = useI18n()
  const [open, setOpen] = useState(false)
  return <section aria-label={t('开放期刊资料')}>
    <button type="button" className="button-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{t('检索开放期刊')}</button>
    {open && <OpenCatalog key={projectId} projectId={projectId} initialQuery={initialQuery} />}
  </section>
}
