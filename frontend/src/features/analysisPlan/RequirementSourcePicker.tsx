import { isAnalysisWorkbook, type ProjectFile } from '../files/fileLibraryApi'
import {useEffect,useState} from 'react'
import {useWorkflowNavigation} from '../analysis/analysisWorkflowContext'
import {useAnalysisCanLeave} from '../analysis/analysisActivityContext'
import {safeError,useI18n} from '../../shared/i18n'
import {taskRequest} from '../tasks/taskApi'
import {record} from '../parsedEvidence/externalEvidenceApi'
import {isPreparedPage,type PreparedPage} from '../datasetPreparation/preparationApi'
import type {PreparedDatasetAnalysisSource} from '../analysis/datasetSource'
export default function RequirementSourcePicker({projectId,onChange}:{projectId:string;onChange:(v:{source:PreparedDatasetAnalysisSource;revision:number}|null)=>void}) {
 const workflow = useWorkflowNavigation()
 const requireQuality = !!workflow?.requireQuality
 const canLeave = useAnalysisCanLeave()
 const {t}=useI18n();const [files,setFiles]=useState<{id:string;filename:string}[]>([]),[file,setFile]=useState(''),[list,setList]=useState<PreparedPage|null>(null),[page,setPage]=useState(1),[chosen,setChosen]=useState(''),[error,setError]=useState('')
 useEffect(() => {
  const c = new AbortController()
  type Candidate = Pick<ProjectFile, 'id' | 'filename' | 'file_type' | 'parse_status'>
  taskRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/files`, c,
    (v): v is Candidate[] => Array.isArray(v) && v.every(x => record(x) && typeof x.id === 'string'
      && typeof x.filename === 'string' && typeof x.file_type === 'string' && typeof x.parse_status === 'string'),
    '文件列表读取失败，请确认后端服务正常后重试。').then(items => {
     if (c.signal.aborted) return
     const tables = items.filter(isAnalysisWorkbook)
     setFiles(tables)
     if (tables.length === 1) setFile(tables[0].id)
    }).catch(e => { if (!c.signal.aborted) setError(safeError(e,'文件列表读取失败，请确认后端服务正常后重试。')) })
  return () => c.abort()
 }, [projectId])
 useEffect(()=>{if(!file)return;const c=new AbortController();let active=true;taskRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file)}/prepared-dataset-versions?page=${page}&page_size=5`,c,(v):v is PreparedPage=>isPreparedPage(v,file,page),'整理版本读取失败，请重试。').then(v=>{if(active){setList(v);setError('')}}).catch(e=>{if(active)setError(safeError(e,'整理版本读取失败，请重试。'))});return()=>{active=false;c.abort()}},[projectId,file,page])
 useEffect(()=>{if(!file||!chosen)return;const version=list?.items.find(v=>v.id===chosen);if(!version||requireQuality&&version.quality_confirmed!==true){onChange(null);return}const source=version.source;const c=new AbortController();let active=true;taskRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file)}/analysis-setup`,c,(v):v is {revision:number}|null=>v===null||record(v)&&Number.isSafeInteger(v.revision),'分析配置读取失败，请重试。').then(v=>{if(active)onChange({source,revision:v?.revision??0})}).catch(e=>{if(active)setError(safeError(e,'分析配置读取失败，请重试。'))});return()=>{active=false;c.abort()}},[projectId,file,chosen,list,onChange,requireQuality])
 return <fieldset><legend>{t('明确选择计算来源')}</legend><label>{t('来源文件')}<select value={file} onChange={e=>{setList(null);setFile(e.target.value);setChosen('');setPage(1);onChange(null)}}><option value="">{t('请选择文件')}</option>{files.map(f=><option key={f.id} value={f.id}>{f.filename}</option>)}</select></label><label>{t('整理版本')}<select value={chosen} onChange={e=>{setChosen(e.target.value);onChange(null)}}><option value="">{t('请选择版本')}</option>{list?.items.map(v=><option key={v.id} value={v.id} disabled={requireQuality && v.quality_confirmed !== true}>{v.source.sheet_name} · v{v.version}{requireQuality && ' · '+t(v.quality_confirmed === true ? '已确认质控' : '待质控')}</option>)}</select></label><button disabled={page===1} onClick={()=>{setList(null);setChosen('');onChange(null);setPage(n=>n-1)}}>{t('上一页整理版本')}</button><button disabled={!list||page*5>=list.total} onClick={()=>{setList(null);setChosen('');onChange(null);setPage(n=>n+1)}}>{t('下一页整理版本')}</button>{requireQuality && file && workflow?.onOpenQuality && <button type="button" onClick={() => { if (canLeave()) workflow.onOpenQuality?.(file) }}>{t('前往表格质量控制')}</button>}{error&&<p role="alert">{t(error)}</p>}</fieldset>
}
