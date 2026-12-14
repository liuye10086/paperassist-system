import {useId,useState} from 'react'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useI18n} from '../../shared/i18n'
import useResearchDraft from '../research-results/useResearchDraft'
import {bulkComparisonLabel} from './bulk'
import BulkSelectionFields,{BulkSelectionSummary} from './BulkSelectionFields'
import {Field,Paging} from './InsightShared'
import {bulkWorkflowBase,type BulkSensitivityRequest,type BulkSensitivityResult,type BulkWorkflowComparison} from './bulkWorkflow'
import {useBulkRequest} from './bulkWorkflowHooks'
import {bulkComparisonOptions,sensitivityCompatible,newBulkSelectionDraft,toBulkSelection,type BulkSelectionDraft} from './bulkSelection'

type Draft = {mode:'threshold'|'run';baselineId:string;scenarioId:string;baseline:BulkSelectionDraft;scenario:BulkSelectionDraft}
const pageSize=50
const changeLabels:Record<string,string> = {
  stable_up:'稳定上调',stable_down:'稳定下调',changed_direction:'方向改变',gained:'新增入选',lost:'移出筛选',
  unchanged:'分类保持',ineligible:'无法纳入对照',up:'上调',down:'下调',not_significant:'未显著',excluded:'排除',
  not_computable:'不可计算',missing_metric:'缺少统计值',direction_not_selected:'筛选方向未选中',absent:'结果表无该特征',
}

const parameterLabels:Record<string,string> = {
  design:'研究设计',method:'分析方法',analysis_layer:'输入数据层',inference_unit:'统计单位',inference_goal:'推断目标',
  data_driven_grouping:'数据驱动分组',pairing_field:'固定配对字段',batch_adjustment:'批次校正',condition_reference:'模型参考组',
  covariates:'协变量',minimum_total_counts:'最低总计数',minimum_sample_counts:'单样本最低 counts',size_factor_method:'归一化因子方法',
  family_contrast_ids:'多重校正的比较范围',native_parameters:'模型原生参数',fit_type_effective:'实际拟合方法',
  formula:'模型公式',rank:'设计秩',design_columns:'设计矩阵列',residual_degrees_freedom:'残差自由度',filter:'筛选条件',
  inference_scope:'推断范围',environment_digest:'运行环境',code_digest:'程序版本',
}

export default function BulkSensitivity({projectId,comparisons,initialId,onReviewed}:{
  projectId:string;comparisons:BulkWorkflowComparison[];initialId?:string;onReviewed:(value:BulkSensitivityRequest)=>void
}) {
  const {t,locale}=useI18n()
  const [expanded,setExpanded]=useState(!!initialId)
  const panel=useId()
  const [draft,update]=useResearchDraft<Draft>(projectId,`bulk-sensitivity:${initialId??''}`,()=>({
    mode:'threshold',baselineId:initialId??'',scenarioId:'',baseline:newBulkSelectionDraft(),scenario:newBulkSelectionDraft(),
  }))
  const read=useBulkRequest<BulkSensitivityResult>()
  const labels=expanded?bulkComparisonOptions(comparisons,locale):null
  const baseline=comparisons.find(item=>item.refs.result_version_id===draft.baselineId)
  const independent=draft.mode==='run'
  const comparison=baseline?.contrasts.find(item=>item.contrast_id===draft.baseline.contrast_id)
  const eligibleScenarios=expanded&&independent&&baseline&&comparison
    ? comparisons.filter(item=>item!==baseline&&item.contrasts.some(c=>c.numerator===comparison.numerator&&c.denominator===comparison.denominator)
      &&sensitivityCompatible(baseline,item,comparison)) : []
  const scenario=independent?eligibleScenarios.find(item=>item.refs.result_version_id===draft.scenarioId):baseline
  const scenarioContrasts=scenario?.contrasts.filter(item=>item.numerator===comparison?.numerator&&item.denominator===comparison?.denominator)??[]
  const baselineSelection=toBulkSelection(draft.baseline,baseline?.contrasts??[])
  const scenarioSelection=toBulkSelection(independent?draft.scenario:{...draft.scenario,contrast_id:draft.baseline.contrast_id},scenarioContrasts)
  const body:BulkSensitivityRequest|null=baseline&&scenario&&baselineSelection&&scenarioSelection?{
    baseline_version_id:draft.baselineId,scenario_version_id:scenario.refs.result_version_id!,
    baseline_selection:baselineSelection,scenario_selection:scenarioSelection,
  }:null
  const signature=body?JSON.stringify(body):''
  const response=read.data?.signature===signature?read.data.value:null
  const result=response?.baseline.version_id===body?.baseline_version_id&&response?.scenario.version_id===body?.scenario_version_id?response:null

  async function compare(page:number) {
    if(!body) return
    const checked=await read.submit(`${bulkWorkflowBase(projectId)}/sensitivity`,{...body,page,page_size:pageSize},signature)
    if(checked&&checked.baseline.version_id===body.baseline_version_id&&checked.scenario.version_id===body.scenario_version_id) onReviewed(body)
  }

  const title=t('稳健性与样本处理前后对照')
  return <section className="analysis-detail bulk-sensitivity" aria-label={title}>
    <h3><button type="button" className="bulk-sensitivity-toggle" aria-expanded={expanded} aria-controls={panel}
      aria-label={title} onClick={()=>setExpanded(!expanded)} disabled={!comparisons.length}>
      <span>{title}<small>{t(comparisons.length?'可选。检查调整筛选条件或样本后，结果是否一致。':'暂无可用的固定 Bulk 比较结果。')}</small></span>
      {!!comparisons.length&&<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m4 7 6 6 6-6"/></svg>}
    </button></h3>
    <div id={panel} hidden={!expanded}>
    {labels&&<>
    <p>{t('选择已确认并发布的比较版本。筛选变体复用固定统计，模型或样本变化使用另一个已发布运行。')}</p>
    <form onSubmit={event=>{event.preventDefault();void compare(1)}}>
      <fieldset className="bulk-workflow-fields" disabled={read.busy||!read.valid}>
        <Field label="稳健性对照类型" value={draft.mode} onChange={mode=>update({...draft,mode:mode as Draft['mode']})}>
          <option value="threshold">{t('复用固定统计并调整筛选')}</option>
          <option value="run">{t('比较独立固定运行与样本处理前后')}</option>
        </Field>
        <Field label="基线固定比较版本" value={draft.baselineId} onChange={baselineId=>update({...draft,baselineId,
          scenarioId:'',baseline:newBulkSelectionDraft(),scenario:newBulkSelectionDraft()})}>
          <option value="">{t('请选择')}</option>
          {comparisons.map(item=><option key={item.refs.result_version_id!} value={item.refs.result_version_id!}>{labels.get(item)}</option>)}
        </Field>
        {baseline&&<BulkSelectionFields title="基线筛选" value={draft.baseline} contrasts={baseline.contrasts}
          onChange={value=>update({...draft,baseline:value})}/>}
        {independent&&<Field label="另一个固定比较版本" value={draft.scenarioId} onChange={scenarioId=>update({...draft,scenarioId,scenario:newBulkSelectionDraft()})}>
          <option value="">{t('请选择')}</option>
          {eligibleScenarios.map(item=><option key={item.refs.result_version_id!} value={item.refs.result_version_id!}>{labels.get(item)}</option>)}
        </Field>}
        {comparison&&independent&&!eligibleScenarios.length&&<p>{t('暂无同一原始数据版本、具有共同样本且方向兼容的其他已发布运行。')}</p>}
        {comparison&&scenario&&<BulkSelectionFields title="变体筛选" contrasts={scenarioContrasts} fixedContrast={!independent}
          value={independent?draft.scenario:{...draft.scenario,contrast_id:draft.baseline.contrast_id}}
          onChange={value=>update({...draft,scenario:value})}/>}
        <button type="submit" disabled={!body}>{t('核对并比较固定结果')}</button>
      </fieldset>
    </form>
    {read.busy&&<p role="status">{t('正在核验固定来源，大文件可能需要数分钟。')} <button type="button" onClick={read.cancel}>{t('取消等待')}</button></p>}
    {read.error&&<p role="alert">{t(read.error)}</p>}
    {response&&!result&&<p role="alert">{t('固定来源身份不匹配，请重新打开。')}</p>}
    {result&&<>
      <BulkSensitivitySummary result={result}/>
      <div className="field-table-scroll"><table className="field-table" aria-label={t('基因稳健性对照结果')}>
        <thead><tr>{['稳定特征 ID','基因符号','基线分类','变体分类','变化','基线 q','变体 q','基线 log2FC','变体 log2FC'].map(label=><th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{result.items.map(row=><tr key={row.feature_id}><th scope="row">{row.feature_id}</th>
          <td>{row.symbol??'—'}</td><td>{t(changeLabels[row.baseline_class]??row.baseline_class)}</td>
          <td>{t(changeLabels[row.scenario_class]??row.scenario_class)}</td><td>{t(changeLabels[row.change]??row.change)}</td>
          <td>{row.baseline_q??'—'}</td><td>{row.scenario_q??'—'}</td><td>{row.baseline_effect??'—'}</td><td>{row.scenario_effect??'—'}</td>
        </tr>)}</tbody>
      </table></div>
      <Paging page={result.page} size={result.page_size} total={result.total} onPage={page=>void compare(page)}/>
    </>}
    </>}
    </div>
  </section>
}

export function BulkSensitivitySummary({result}:{result:Pick<BulkSensitivityResult,'comparison_type'|'baseline'|'scenario'|'sample_changes'|'parameter_changes'|'counts'>}) {
  const {t}=useI18n()
  const changes=result.sample_changes
  return <section>
    <h4>{t(result.comparison_type==='threshold_only'?'固定统计筛选对照':'独立固定运行对照')}</h4>
    {([['基线筛选',result.baseline],['变体筛选',result.scenario]] as const).map(([label,side])=><p key={label}>
      <strong>{t(label)}</strong> · {bulkComparisonLabel({contrast_id:side.selection.contrast_id,numerator:side.numerator,denominator:side.denominator})}
      {' · '}<BulkSelectionSummary value={side.selection}/><br/>
    </p>)}
    <dl className="bulk-workflow-metrics">
      {Object.entries(result.counts).map(([key,value])=><div key={key}><dt>{t(changeLabels[key]??key)}</dt><dd>{value}</dd></div>)}
    </dl>
    <h4>{t('样本处理前后')}</h4>
    <div className="bulk-sample-changes">
      <span>{t('共同样本数')} · {changes.shared}</span>
      {([['变体新增样本',changes.added],['变体移除样本',changes.removed],['样本分配变化',changes.reassigned],
        ['样本元数据变化',changes.metadata_changed]] as const).map(([label,items])=>{
        if(!items) return null
        const summary=`${t(label)} · ${items.length}`
        return items.length?<DetailDialog key={label} title={summary} trigger={summary}>
          <PagedList items={items} searchText={value=>value}>{(rows,start)=><ul>
            {rows.map((item,index)=><li key={start+index}>{item}</li>)}
          </ul>}</PagedList>
        </DetailDialog>:<span key={label}>{summary}</span>
      })}
    </div>
    <p>{t('科学参数差异')} · {result.parameter_changes.map(key=>t(parameterLabels[key]??'其他分析参数')).join(', ')||'—'}</p>
  </section>
}
