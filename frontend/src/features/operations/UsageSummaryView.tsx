import { useState, type ComponentProps } from 'react'
import { WorkspaceIcon } from '../projects/WorkspaceShell'
import {useI18n} from '../../shared/i18n'
import {provenanceNames,usd,type Provenance,type Summary} from './operationsApi'
import ToolUsageCounts from './ToolUsageCounts'
export function SummaryView({summary, admin = false, allSources = true}:{summary:Summary; admin?:boolean; allSources?:boolean}){
 const{t}=useI18n();const money=(value:number|null|undefined)=>t(usd(value));const token=(value:{known:number;unknown_count:number}|undefined)=>value?t('已知 {known}；未知 {count} 次',{known:value.known,count:value.unknown_count}):t('未知')
 if (admin) return <AdminSummary summary={summary} allSources={allSources} />
 return <dl className="operations-facts"><div><dt>{t('调用次数')}</dt><dd>{summary.call_count}</dd></div><div><dt>{t('估算费用（已知部分）')}</dt><dd>{money(summary.estimated_micro_usd)}<small>{t('未知 {count} 次',{count:summary.estimated_unknown_count})}</small></dd></div><div><dt>{t('已核对实际费用')}</dt><dd>{summary.actual_micro_usd==null?t('未知（尚未完整核对）'):money(summary.actual_micro_usd)}</dd></div><div><dt>{t('实际费用已知部分')}</dt><dd>{money(summary.actual_known_micro_usd)}<small>{t('未知 {count} 次',{count:summary.actual_unknown_count})}</small></dd></div><div><dt>{t('核对状态')}</dt><dd>{t('已核对 {reconciled}；部分 {partial}；待核对 {pending}；不适用 {na}',{reconciled:summary.reconciled_count,partial:summary.partial_count,pending:summary.pending_count,na:summary.not_applicable_count})}</dd></div><div><dt>{t('输入 Token')}</dt><dd>{token(summary.input_tokens)}</dd></div><div><dt>{t('输出 Token')}</dt><dd>{token(summary.output_tokens)}</dd></div><div><dt>{t('总 Token')}</dt><dd>{token(summary.total_tokens)}</dd></div><div><dt>{t('工具调用次数')}</dt><dd>{t('已知执行 {known} 次；{count} 次调用的执行次数未知',{known:summary.tool_call_count,count:summary.tool_call_unknown_count??t('未知')})}</dd></div><ToolUsageCounts value={summary}/></dl>
}
export function ProvenanceView({value, admin = false}:{value:Provenance; admin?:boolean}){
 const{t}=useI18n()
 const[selected,setSelected]=useState('openai_live')
 const keys=Object.keys(provenanceNames) as (keyof typeof provenanceNames)[]
 return <div className="operations-provenance usage-provenance-layered">
  {(<UsageViewTabs label="调用来源视图" items={keys.map(key=>[key,provenanceNames[key]])} selected={selected} onChange={setSelected}/>)}
  {keys.map(key=><section className={`operations-provenance-${key} usage-layer`} hidden={(selected!==key)} aria-label={t(provenanceNames[key])} key={key}>
   {!admin && <h4>{t(provenanceNames[key])}</h4>}{(!admin || key !== 'openai_live') && <p>{t(key==='openai_live'?'此栏仅包含有证据的真实供应商调用。':key==='synthetic_fixture'?'此栏为合成样例，不代表真实供应商支出。':'缺少来源证据，不计为已证实真实支出。')}</p>}
   {value[key] ? <SummaryView admin={admin} allSources={false} summary={value[key]}/> : admin && <p>{t('没有符合筛选条件的记录。')}</p>}
  </section>)}
 </div>
}


function AdminSummary({ summary, allSources }: { summary: Summary; allSources: boolean }) {
  const { t, locale } = useI18n()
  const count = (n?: number) => n == null ? t('未知') : n.toLocaleString(locale)
  const unknown = (n?: number) => n ? <small>{t('未知 {count} 次', { count: count(n) })}</small> : null
  const actualKnown = summary.actual_known_micro_usd === 0 && summary.call_count > 0 && summary.actual_unknown_count === summary.call_count
    ? '—' : t(usd(summary.actual_known_micro_usd))
  const tokens = [
    ['输入 Token', summary.input_tokens], ['输出 Token', summary.output_tokens], ['总 Token', summary.total_tokens],
  ] as const
  const states = [
    ['已核对', summary.reconciled_count], ['部分核对', summary.partial_count],
    ['待核对', summary.pending_count], ['不适用', summary.not_applicable_count],
  ] as const
  // Draw a breakdown only when it accounts for the entire displayed total.
  const completeTokens = tokens.every(([, value]) => value?.unknown_count === 0)
    && summary.total_tokens.known > 0 && summary.input_tokens.known + summary.output_tokens.known === summary.total_tokens.known
  const completeStates = summary.call_count > 0 && states.reduce((sum, [, n]) => sum + n, 0) === summary.call_count
  return <div className="usage-dashboard">
    <dl className="usage-highlights">
      <div><dt>{t('调用次数')}</dt><dd>{count(summary.call_count)}{allSources && <small>{t('全部来源')}</small>}</dd></div>
      <div><dt>{t('估算费用（已知部分）')}</dt><dd>{t(usd(summary.estimated_micro_usd))}{unknown(summary.estimated_unknown_count)}</dd></div>
      <div><dt>{t('实际费用已知部分')}</dt><dd>{actualKnown}{unknown(summary.actual_unknown_count)}</dd></div>
      <div><dt>{t('已核对实际费用')}</dt><dd>{summary.actual_micro_usd == null
        ? <span className="usage-unconfirmed">{t('未知（尚未完整核对）')}</span> : t(usd(summary.actual_micro_usd))}</dd></div>
    </dl>
    <div className="usage-breakdowns">
      <section>
        <h4>{t('Token 用量')}</h4>
        <dl className="usage-token-counts">
          {tokens.map(([label, value]) => <div key={label}>
            <dt>{t(label)}</dt><dd>{value && value.unknown_count > 0
              ? t('已知 {known}', { known: count(value.known) }) : count(value?.known)}{unknown(value?.unknown_count)}</dd>
          </div>)}
        </dl>
        {completeTokens && <div aria-hidden="true" className="usage-bar usage-token-bar">
          <span style={{ flexGrow: summary.input_tokens.known }} /><span style={{ flexGrow: summary.output_tokens.known }} />
        </div>}
      </section>
      <section>
        <h4>{t('核对状态')}</h4>
        <dl className="usage-states">
          {states.map(([label, n]) => <div key={label}><dt>{t(label)}</dt><dd>{count(n)}</dd></div>)}
        </dl>
        {completeStates && <div aria-hidden="true" className="usage-bar usage-states">
          {states.map(([label, n]) => <span key={label} style={{ flexGrow: n }} />)}
        </div>}
      </section>
    </div>
    <section className="usage-tools">
      <div><h4>{t('工具调用')}</h4><small>{t('已知执行 {known} 次；{count} 次调用的执行次数未知', {
        known: count(summary.tool_call_count), count: count(summary.tool_call_unknown_count),
      })}</small></div>
      <dl><ToolUsageCounts value={summary} /></dl>
    </section>
  </div>
}

type TabProps = {
  label: string
  items: string[][]
  selected: string
  onChange: (key: string) => void
  icons?: Record<string, ComponentProps<typeof WorkspaceIcon>['name']>
}

export function UsageViewTabs({ label, items, selected, onChange, icons }: TabProps) {
  const { t } = useI18n()
  return <nav className="usage-view-tabs" aria-label={t(label)}>
    {items.map(([key, title]) => <button type="button" key={key} aria-pressed={selected === key} onClick={() => onChange(key)}>
      {icons?.[key] && <WorkspaceIcon name={icons[key]} />}{t(title)}
    </button>)}
  </nav>
}
