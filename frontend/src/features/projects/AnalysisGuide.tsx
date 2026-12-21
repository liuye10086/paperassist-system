import DelayedStatus from '../../shared/components/DelayedStatus'
import type {ReactNode} from 'react'
import {getApiUserId} from '../../shared/api/client'
import useResearchDraft from '../research-results/useResearchDraft'
import {analysisScopes,customerRequestGroups} from './analysisEntryState'
import { useI18n } from '../../shared/i18n'
import type { Version } from '../research-intake/contracts'
import type { ProjectFile } from '../files/fileLibraryApi'
import type { AnalysisNavigation } from './analysisViews'
import AnalysisRequestList from './AnalysisRequestList'
import type {EntryImport} from './analysisEntryState'
import {bulkRoute} from '../bio-insights/bulkWorkflow'
import {WorkspaceIcon} from './WorkspaceShell'

const toolGroups = [
  ['数据与方案', 'folder', [
    ['profile', '数据概况', '查看数据质量和字段分布。'],
    ['plan', '分析方案', '核对研究问题、分析方法与方案。'],
    ['bio-insight-plan', '生信计划与运行', '查看已保存的生信计划、运行记录和固定结果。'],
  ]],
  ['统计与生信结果', 'chart', [
    ['statistics', '统计结果', '查看当前分析结果，按需要继续计算。'],
    ['bio-insight-runs', '查看洞察分析结果', '查看差异表达、功能分析与专题的固定结果。'],
  ]],
  ['图表与成果', 'files', [
    ['figure', '图表工作台', '根据已有结果出图和调整样式。'],
    ['report', '报告与集合', '组织已有结果并导出报告。'],
    ['research-findings', '研究发现与核对', '核对研究结果，准备后续论文材料。'],
  ]],
] as const

function GuideContent({ projectId, onUpload, version, files, loading, error, filesLoading, filesError, onRefresh, onReloadFiles, onNavigate, onFile, onRequirements, onDeliveries, scopeId, imports, importsUnknown, importsError, guidedRna=false, guidedOverview=false, quality, assigned=false, embedded=false }: {
  guidedRna?:boolean;guidedOverview?:boolean;quality?:ReactNode;projectId?:string;onUpload?:()=>void
  version:Version|null;files:ProjectFile[];loading:boolean;error:string;filesLoading:boolean;filesError:string;onRefresh:()=>void;onReloadFiles:()=>void;onFile:(id:string)=>void;scopeId?:string;onNavigate:(next:AnalysisNavigation)=>void;onRequirements?:(panel?:'materials')=>void
  imports:EntryImport[];importsUnknown:boolean;importsError:string;assigned?:boolean;onDeliveries?:()=>void;embedded?:boolean
}) {
  const { t } = useI18n();const [panel,setPanel]=useResearchDraft(projectId??version?.project_id??'unscoped',`analysis-panel:${version?.id??'new'}:${scopeId??'all'}`,()=> 'tasks')
  const scopes=version?analysisScopes(version):[],hasTasks=scopes.length>0
  const pending = loading && !version && !error && <DelayedStatus>{t('正在读取已保存的需求……')}</DelayedStatus>
  if (assigned && pending) return pending
  return <>
    <nav className="analysis-page-tabs" aria-label={t('执行分析视图')}>{[['tasks','本次任务'],['history',guidedOverview?'其他分析工具':'已有分析']].map(([key,label])=><button type="button" key={key} aria-pressed={panel===key} onClick={()=>setPanel(key)}>{t(label)}</button>)}</nav>
    {!embedded && <header className="analysis-overview-heading"><h2>{t(panel==='tasks'?'执行分析':'已有分析')}</h2>{panel==='tasks'&&<p>{t('核对任务 → 配置分析 → 检查并运行')}</p>}</header>}
    <div className="analysis-guide-body"><div hidden={panel!=='tasks'}>
    {importsError&&<p role="alert">{t(importsError)} <button type="button" onClick={onReloadFiles}>{t('重新读取材料')}</button></p>}
    {pending}
    {error?<p role="alert">{t('需求读取失败，请重试。')} <button type="button" onClick={onRefresh}>{t('重新读取需求')}</button></p>:version?<AnalysisRequestList guidedRna={guidedRna} assigned={assigned} projectId={projectId} onUpload={onUpload} focused version={version} scopeId={scopeId} imports={imports} importsUnknown={importsUnknown} files={files} filesLoading={filesLoading} filesError={filesError} onNavigate={onNavigate} onFile={onFile} onRequirements={onRequirements} onDeliveries={onDeliveries} onReloadFiles={onReloadFiles}/>:!loading&&<section className="analysis-choice-summary"><p>{t(assigned?'客户尚未提交需求。':'还没有保存分析需求，请先选择并保存需求。')}</p>{onRequirements&&!assigned&&<button type="button" onClick={()=>onRequirements?.()}>{t('填写需求')}</button>}</section>}
    {!scopeId&&(!assigned||!loading&&!error)&&!customerRequestGroups(scopes).length&&<div className="intake-actions"><button type="button" onClick={()=>onNavigate(bulkRoute('design'))}>{t('进入 Bulk RNA-seq 工作流')}</button></div>}
    </div>
    {panel===(guidedOverview?'history':'tasks')&&quality}
    {(assigned&&!scopeId||!hasTasks)&&!loading&&!error&&<section hidden={panel!==(guidedOverview?'history':'tasks')} className="analysis-type-options">
    <header className="analysis-overview-heading"><h3>{t('选择分析类型')}</h3></header>
    <div className="analysis-entry-grid">
      {([
        ['setup', '表格数据与统计', '适合实验指标、临床、行为学等表格；选择文件与分组后分析。'],
        ['bio-datasets', '组学与生信数据', '适合转录组、单细胞、空间、蛋白组等；先核对数据集与样本。'],
        ['bio-insights', '差异、通路与候选筛选', '基于已准备的数据开展组间比较、功能分析与候选筛选。'],
      ] as const).map(([view, title, help]) => <button key={view} type="button" onClick={() => onNavigate({view,fileId:''})}>
        <strong><WorkspaceIcon name={view==='setup'?'chart':view==='bio-datasets'?'folder':'home'}/>{t(title)}</strong>
        {!assigned && <span>{t(help)}</span>}
      </button>)}
    </div>
    </section>}
    {panel==='history'&&<>
      <section className="analysis-tools">
        <header className="analysis-overview-heading">
          <h3>{t('已有分析与工具')}</h3>
          {!assigned && <button className="button-quiet" type="button" onClick={() => onNavigate({view:'research-request',fileId:''})}>
            {t('从外部材料补充统计需求')}
          </button>}
        </header>
        <div className="analysis-tool-grid">
          {toolGroups.map(([category, icon, tools]) => <section key={category}>
            <h4><WorkspaceIcon name={icon}/>{t(category)}</h4>
            {tools.map(([view, title, help]) => <button key={view} type="button" onClick={() => onNavigate({view,fileId:''})}>
              <strong>{t(title)}</strong>{!assigned && <span>{t(help)}</span>}<WorkspaceIcon name="arrow"/>
            </button>)}
          </section>)}
        </div>
      </section>
    </>}
    </div>
  </>
}
export default function AnalysisGuide({ actions, ...props }: Parameters<typeof GuideContent>[0] & {actions?: ReactNode}){
  // Material controls must not remount when the submitted requirement finishes loading.
  return <div className="analysis-guide">
    {actions}
    <GuideContent key={`${getApiUserId()}:${props.projectId??props.version?.project_id??'unscoped'}:${props.version?.id??'new'}:${props.scopeId??'all'}`} {...props}/>
  </div>
}
