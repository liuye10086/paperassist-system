import {useMemo, useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {groupIdentity, type ComparisonGroup} from './analysisSelection'
import {CodeStatus} from './ModelCodes'
import {asCode,kindLabels} from './comparisonGroupOptions'
import {useGroupOptions, type ColumnSource} from './useGroupOptions'

type Props = {
  binding:ColumnSource
  column:string
  groups:ComparisonGroup[]
  onChange:(groups:ComparisonGroup[])=>void
  limit:2|6
  disabled?:boolean
}

const PAGE_SIZE = 60
export default function GroupChoices({binding,column,groups,onChange,limit,disabled}:Props) {
  const {t} = useI18n()
  const {options, error, retry} = useGroupOptions(binding,column)
  const [query,setQuery] = useState('')
  const [page,setPage] = useState(0)
  const labels = useMemo(()=>{
    const counts = new Map<string,number>()
    const names = new Map<string,string>()
    for (const item of options ?? []) {
      counts.set(item.label, (counts.get(item.label) ?? 0) + 1)
      names.set(groupIdentity(item),item.label)
    }
    return {counts,names}
  },[options])
  if (!options) return <CodeStatus error={error} retry={retry}/>
  function label(item:ComparisonGroup) {
    const name = labels.names.get(groupIdentity(item)) ?? item.value
    return (labels.counts.get(name) ?? 0) > 1
      ? t('{label}（{type}）',{label:name,type:t(kindLabels[item.kind])}) : name
  }
  function move(index:number) {
    const next = [...groups]
    const [item] = next.splice(index,1)
    next.splice(index-1,0,item)
    onChange(next)
  }
  const keyword = query.trim().toLocaleLowerCase()
  const matches = keyword ? options.filter(item=>item.label.toLocaleLowerCase().includes(keyword)) : options
  const selected = new Set(groups.map(groupIdentity))
  const pages = Math.ceil(matches.length/PAGE_SIZE)
  return <>
    {options.length > PAGE_SIZE && <label>{t('搜索分组')}<input type="search" value={query}
      onChange={event=>{setQuery(event.target.value);setPage(0)}}/></label>}
    {!matches.length && <p role="status">{t('没有匹配的分组。')}</p>}
    {matches.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE).map(item=>{
      const id = groupIdentity(item)
      const checked = selected.has(id)
      const title = label(item)
      return <label key={id}><input type="checkbox" checked={checked}
        aria-label={t('纳入 {label}（{count} 行）',{label:title,count:item.count})}
        disabled={disabled || (!checked && selected.size >= limit)}
        onChange={event=>onChange(event.target.checked ? [...groups,asCode(item)] : groups.filter(g=>groupIdentity(g)!==id))}/>
        {title} · {t('{count} 行',{count:item.count})}
      </label>
    })}
    {pages>1 && <div className="analysis-actions">
      <button type="button" disabled={!page} onClick={()=>setPage(page-1)}>{t('上一页')}</button>
      <span>{t('共 {total} 项 · 第 {page} / {pages} 页',{total:matches.length,page:page+1,pages})}</span>
      <button type="button" disabled={page+1>=pages} onClick={()=>setPage(page+1)}>{t('下一页')}</button>
    </div>}
    {groups.length>0 && <div>
      <p>{t('参与组顺序：{groups}',{groups:groups.map(label).join(' → ')})}</p>
      {groups.map((group,index)=><button key={groupIdentity(group)} type="button"
        disabled={disabled || !index} onClick={()=>move(index)}>{t('将 {group} 前移',{group:label(group)})}</button>)}
    </div>}
  </>
}
