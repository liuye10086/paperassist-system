import DelayedStatus from '../../shared/components/DelayedStatus'
import {useEffect, useEffectEvent, useRef} from 'react'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import ReadableDetails from '../../shared/components/ReadableDetails'
import {useCanViewModelUsage} from '../auth/AuthIdentityContext'
import {apiError, useI18n} from '../../shared/i18n'
import type {ReportNarrative} from './contracts'
import {OperationStatus, TaskStatus} from './ResearchShared'
import {ReportCaptionFacts, ReportDisclosureSummary} from './ReportFacts'
import type {useReportNarrative} from './useReportNarrative'

type Completion = {start?:boolean; onSaved:(id:string)=>void; exportLocal:()=>void}

export function CompleteReportButton({disabled, onClick, statistics=false}: {
  disabled:boolean; onClick:()=>void; statistics?:boolean
}) {
  const {t}=useI18n()
  return <>
    <p className="muted report-disclosure">{t(statistics
      ? '优先复用现有报告或解读。需要新解读时，将向外部模型发送当前统计摘要和研究问题，并使用项目额度。随后自动生成 Word 和成果包。'
      : '优先复用现有报告或解读。需要新解读时，将向外部模型发送所选摘要、问题、图片及图注，并使用项目额度。随后自动生成 Word 和成果包。')}</p>
    <button type="button" className="button-primary" disabled={disabled} onClick={onClick}>{t('生成完整报告')}</button>
  </>
}

// A full report can start a new model call only while the original click is live.
// Restoring a saved binding follows its worker receipt without submitting again.
function useCompleteReport(enabled:boolean, preparation:ReturnType<typeof useReportNarrative>, complete?:Completion) {
  const {fingerprint, matching, status, preview, ready, read, operation}=preparation
  const intent=useRef<{fingerprint:string; sent:boolean}|null>(
    complete?.start ? {fingerprint,sent:false} : null
  )
  function send() {
    intent.current={fingerprint,sent:true}
    void preparation.submit(true)
  }
  useEffect(()=>{
    if(!complete)return
    if(intent.current?.fingerprint!==fingerprint)intent.current=null
    if(!enabled || preparation.error || read.error || operation.error || operation.unknown ||
       preparation.canRegenerate || (status && ['failed','cancelled'].includes(status.task.status))) {
      intent.current=null
      return
    }
    if(preparation.blocking || read.loading || operation.unresolved())return
    if(ready) {
      const local=!!intent.current
      intent.current=null
      if(matching?.followExport) {
        preparation.acknowledgeExport()
        if(preparation.exported) {
          complete.onSaved(preparation.exported)
          return
        }
      }
      // Reusing a previous interpretation bypasses the paid endpoint entirely.
      if(local && !preparation.exportError)complete.exportLocal()
    } else if(intent.current && !intent.current.sent && preview && !matching?.id) {
      if(preview.real_calls_enabled)send()
      else intent.current=null
    }
  })
  return send
}

export function NarrativePreparation({projectId, enabled, preparation, taskLink, complete}: {
  complete?:Completion
  projectId:string;enabled:boolean;preparation:ReturnType<typeof useReportNarrative>;taskLink?:(taskId:string)=>string
}) {
  const {t, locale} = useI18n()
  const {preview, status, ready, read, matching} = preparation
  const generate=useCompleteReport(enabled,preparation,complete)
  const inspect = useEffectEvent((signal:AbortSignal) => preparation.inspect(signal))
  const eligible = enabled && (!matching?.id || preparation.canRegenerate) && !preview && !preparation.blocking
  const checking = eligible && !preparation.error && !preparation.operation.error
  useEffect(() => {
    if (!checking) return
    const controller = new AbortController()
    // Only check settled selections. This endpoint never queues a model call.
    const timer = window.setTimeout(() => void inspect(controller.signal), 200)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [checking, preparation.fingerprint])
  const internal = useCanViewModelUsage()
  const cost = internal && preview?.reserved_micro_usd != null && new Intl.NumberFormat(locale, {style: 'currency', currency: 'USD', maximumFractionDigits: 6}).format(preview.reserved_micro_usd / 1_000_000)
  return <section className="research-detail-block">
    {eligible && !checking && <button type="button" onClick={preparation.cancelPreview}>{t('重新核对材料与费用')}</button>}
    {preview && <section aria-label={t('外发材料与费用')}>
      <h4>{t('外发材料与费用')}</h4>
      <p>{t('点击生成将向外部模型发送所选结果摘要、图片及图注，并使用项目额度。')}</p>
      {internal && <p>{t('模型 {model} · 费用估算上限 {amount}', {model: preview.model, amount: cost || t('待核对')})}</p>}
      <p>{t('结果摘要包含 {facts} 项内容，图片 {figures} 张。', {facts: preview.fact_count, figures: preview.figures.length})}</p>
      <div className="intake-actions">
      {complete && !preparation.canRegenerate && <button type="button" className="button-primary"
        disabled={!enabled || preparation.blocking || preview.real_calls_enabled !== true} onClick={generate}>{t('生成完整报告')}</button>}
      <button type="button" className={complete && !preparation.canRegenerate ? undefined : 'button-primary'} disabled={!enabled || preparation.blocking || preview.real_calls_enabled !== true}
        onClick={() => void preparation.submit()}>{t(preparation.canRegenerate?'重新生成详细解读（会再次调用模型）':'生成详细解读')}</button>
      </div>
      {(!!preview.figures.length || preview.facts != null) && <DetailDialog title={t('外发材料视图')} trigger={t('查看外发材料明细')}>
       <ModuleViews label={t('外发材料视图')} lazy>
        {!!preview.figures.length && <ModuleView id="figures" title={t('将发送的图片与图注')}>
         <PagedList items={preview.figures} pageSize={3}>{(rows,start)=><ol start={start+1}>{rows.map((figure, index) => <li key={figure.number ?? start+index}>
          <strong>{figure.title}</strong>
          {figure.source_caption && <section><h5>{t('图注说明')}</h5><ReadableDetails value={figure.source_caption} readerView/></section>}
          {!!figure.caption_facts?.length && <section><h5>{t('图注绑定事实')}</h5><ReportCaptionFacts facts={figure.caption_facts}/></section>}
        </li>)}</ol>}</PagedList></ModuleView>}
        {preview.facts != null && <ModuleView id="facts" title={t('将发送的结果摘要')}><ReportDisclosureSummary material={preview.facts}/></ModuleView>}
       </ModuleViews>
      </DetailDialog>}
      {!preview.real_calls_enabled && <p role="status">{t('当前未启用真实模型调用。')}</p>}
    </section>}
    {(checking || preparation.busy) && <p role="status">{t('正在核对解读材料与任务。')}</p>}
    {preparation.error && <p role="alert">{t(preparation.error)}</p>}
    {matching?.id && <>
      {read.loading && !status && <DelayedStatus>{t('正在读取详细解读。')}</DelayedStatus>}
      {read.error && <p role="alert">{t(read.error)}</p>}
      {!read.error && read.data && !status && <p role="alert">{t('详细解读与当前报告内容不一致。')}</p>}
      {status && <TaskStatus projectId={projectId} task={status.task} href={taskLink?.(status.task.id)}/>}
      {status?.task.error_code && <p role="alert">{t(apiError({detail:{code:status.task.error_code}}, '请查看任务详情处理。'))}</p>}
      {(!ready || read.error) && <button type="button" disabled={read.loading || preparation.blocking} onClick={read.refresh}>{t('刷新解读状态')}</button>}
      {status?.allowed_actions?.some(action => action === 'retry' || action === 'resume') && <button type="button" disabled={read.loading || preparation.blocking}
        onClick={() => void preparation.retry()}>{t(status.allowed_actions.includes('resume') ? '继续查看原解读任务' : '重试原解读任务')}</button>}
    </>}
    {preparation.exportError && <p role="alert">{t('自动导出未成功，解读已保留。请核对版本或重试本地导出。')}</p>}
    {ready?.result && <><p className="muted">{t('报告沿用这份解读，本地生成 Word 和成果包不会再次调用模型。')}</p><ReportNarrativeView result={ready.result}/></>}
    <OperationStatus operation={preparation.operation}/>
  </section>
}

const sectionTitles = {
  abstract: '摘要', design_and_data: '研究设计与数据', quality_control: '质量与可用性', methods_summary: '实际方法',
  key_findings: '主要结果', limitations: '局限性', reader_cautions: '阅读提示',
} as const

export function ReportNarrativeView({result, draft = true}: {result: ReportNarrative; draft?: boolean}) {
  const {t} = useI18n()
  const summary=result.origin==='statistics_summary'
  const heading=t(summary?'统计结果摘要':'详细报告解读')
  return <section aria-label={heading}>
    <h4>{heading}</h4>
    {summary?<p className="muted">{t('仅整理本次运行的纳入排除、方法、结果和局限，不调用模型，不包含图件或模型解读。')}</p>:
      result.origin === 'saved_explanation_reuse' ? <p className="muted">{t('正文沿用已保存的统计结果和解释。图像细节需结合原图人工核对。')}</p> : <>
      {draft && <p className="muted">{t('解读由模型生成。请核对研究事实、图件顺序和局限后再生成报告。')}</p>}
      <p className="muted">{t('解读依据选定的摘要事实和图件。解读中的“未提供”仅指本次解读所见材料。已保存的完整结果以所选结果表为准。')}</p>
    </>}
    {Object.entries(sectionTitles).map(([key, title]) => <section key={key}>
      <h5>{t(title)}</h5><p className="research-narrative-paragraph">{result.narrative[key as keyof ReportNarrative['narrative']]}</p>
    </section>)}
    {!!result.figures.length && <DetailDialog trigger={t('查看逐图解读（{count} 张）',{count:result.figures.length})} title={t('逐图解读')}>
     <PagedList items={result.figures} pageSize={3}>{rows=>rows.map(figure => <section key={figure.number}>
      <h6>{t('图 {number}', {number: figure.number})} {figure.title}</h6>
      <dl>{([
        ['读图方式', figure.reading], ['实际观察', figure.observations], ['解释', figure.interpretation],
        ['局限性', figure.limitations],
      ] as const).map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd className="research-narrative-paragraph">{value}</dd></div>)}</dl>
    </section>)}</PagedList></DetailDialog>}
  </section>
}
