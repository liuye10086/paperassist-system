import ActionToast from '../../shared/components/ActionToast'
import InsightImpact from './InsightImpact'
import {defaultResource} from './state'
import {useEffect,useId,useRef,useState} from 'react'
import {useI18n,safeError} from '../../shared/i18n'
import {insightRequest,insightBase,jsonRequest,projectBase} from './api'
import {useInsightDraft,useInsightIntent,useInsightList,useInsightRead} from './hooks'
import type {Resource,ResourceBody,ResourceFile,SourceItem,Page} from './contracts'
import {DataDetails,Field,Toggle,IntentState,Members,Paging,ReadState,TaskStatus} from './InsightShared'
import ResourceUpload from './ResourceUpload'
import TaxonField from './TaxonField'

const invalidRelease=(value:string)=>[...value].some(char=>char==='/'||char==='\\'||char.charCodeAt(0)<32)

function ResourceReleaseField({value,onChange}:{value:string;onChange:(value:string)=>void}) {
 const {t}=useI18n(),hint=useId()
 const invalid=invalidRelease(value)
 return <div>
  <label>{t('资源 release')}<input name="release" value={value} maxLength={200} aria-invalid={invalid}
   aria-describedby={hint} onChange={event=>onChange(event.target.value)}/></label>
  <small id={hint} role={invalid?'alert':undefined}>{t(invalid
   ?'资源版本名不能包含斜杠、反斜杠或控制字符。'
   :'版本名可用连字符连接各部分。')}</small>
 </div>
}

function ResourceTaxonSelect({projectId,value,onChange}:{projectId:string;value:number;onChange:(taxon:number)=>void}) {
 const resources = useInsightRead<Page<SourceItem>>(`${insightBase(projectId)}/sources?source_kind=bio_resource_version&page=1&page_size=100`)
 const registered = resources.data?.items.flatMap(resource=>resource.sha256&&resource.species_taxon_id!=null?[resource.species_taxon_id]:[])??[]
 return <TaxonField label="资源物种 taxonomy ID" value={value} registered={registered} onChange={taxon=>onChange(taxon??0)}/>
}

export function ResourceForm({projectId,value:v,onChange:set}:{projectId:string;value:ResourceBody;onChange:(v:ResourceBody)=>void}){
 const {t}=useI18n()
 const [fileId,setFileId]=useState(''),[page,setPage]=useState(1)
 const files=useInsightList<Page<SourceItem>>(`${insightBase(projectId)}/sources?source_kind=original_file&page=${page}&page_size=20`)
 const columnsFor=(role:ResourceFile['role']):Record<string,string>=>role==='term_gene'?{term_id:'term_id',feature_id:'feature_id'}:role==='id_mapping'?{source_id:'source_id',target_id:'target_id'}:role==='feature_annotation'?{feature_id:'feature_id',field:'field',value:'value',value_type:'value_type',unit:'unit',source:'source',evidence_status:'evidence_status'}:{}
 const limit=['sequence','structure','sample_correspondence','object_correspondence'].includes(v.kind)?1:20
 const selectedFile=files.refreshing?undefined:files.data?.items.find(item=>item.source_id===fileId)
 const canAdd=(id:string)=>v.files.length<limit&&!v.files.some(file=>file.file_id===id)

 function attach(fileId:string,name:string,sha256:string,parseVersion?:string|null){
  if(!canAdd(fileId))return
  const lower=name.toLowerCase()
  const suffix=lower.split('.').slice(lower.endsWith('.gz')?-2:-1).join('.')
  const format=suffix.replace(/^cif(?=\.|$)/,'mmcif')
  const base=format.replace(/\.gz$/,'')
  const role:ResourceFile['role']=v.kind==='sample_correspondence'||v.kind==='object_correspondence'?v.kind:
   v.kind==='sequence'?'fasta':v.kind==='structure'?(base==='pdb'?'pdb':'mmcif'):
   v.kind==='id_mapping'?'id_mapping':v.kind==='feature_annotation'?'feature_annotation':
   base==='obo'||base==='gaf'||base==='gmt'?base:'term_gene'
  set({...v,files:[...v.files,{file_id:fileId,sha256,format,role,...(parseVersion?{parse_version_id:parseVersion}:{}),columns:columnsFor(role)}]})
  setFileId('')
 }
 return <><Field label="资源类别" value={v.kind} onChange={kind=>set({...v,kind:kind as ResourceBody['kind'],files:[],...(kind!=='gene_sets'&&kind!=='id_mapping'?{offline_enrichment:undefined,reference_version:undefined}:{}),sequence_type:kind==='sequence'?'dna':undefined,nucleotide_encoding:kind==='sequence'?'T':undefined,structure_origin:kind==='structure'?'unknown':undefined,...(kind==='id_mapping'?{mapping_source_namespace:v.namespace,mapping_target_namespace:v.namespace}:{mapping_source_namespace:undefined,mapping_target_namespace:undefined})})}>{Object.entries({sample_correspondence:'样本对应 TSV',object_correspondence:'对象对应 TSV',sequence:'FASTA 序列输入',structure:'PDB／mmCIF 结构输入',gene_sets:'GO／KEGG／自定义基因集',id_mapping:'ID 映射',feature_annotation:'已有序列／结构注释'}).map(([k,label])=><option value={k} key={k}>{t(label)}</option>)}</Field>{v.kind==='sequence'&&<><Field label="显式序列类型" value={v.sequence_type??'dna'} onChange={type=>set({...v,sequence_type:type as 'dna'|'rna'|'protein',nucleotide_encoding:type==='protein'?undefined:type==='rna'?'U':'T'})}><option value="dna">DNA</option><option value="rna">RNA</option><option value="protein">Protein</option></Field>{v.sequence_type!=='protein'&&<Field label="核酸文件字母编码" value={v.nucleotide_encoding??'T'} onChange={v1=>set({...v,nucleotide_encoding:v1 as 'T'|'U'})}><option value="T">{t('T（可用于 RNA 来源的 RefSeq FASTA）')}</option>{v.sequence_type==='rna'&&<option value="U">U</option>}</Field>}</>}{v.kind==='structure'&&<Field label="结构来源类型" value={v.structure_origin??'unknown'} onChange={origin=>set({...v,structure_origin:origin as 'experimental'|'predicted'|'unknown'})}><option value="experimental">{t('实验结构')}</option><option value="predicted">{t('预测结构（保留来源，不计算可信度）')}</option><option value="unknown">{t('未知')}</option></Field>}<p>{t('导入已有注释不代表完成序列特征计算或结构预测；未知、无此特征、0 和 false 必须分别记录。')}</p><div className="insight-grid">{[['title','资源标题'],['namespace','资源命名空间']].map(([key,label])=><Field key={key} label={label} value={String(v[key as keyof ResourceBody])} onChange={next=>set({...v,[key]:next})}/>)}<ResourceReleaseField value={v.release} onChange={release=>set({...v,release})}/>{v.offline_enrichment===true
  ?<ResourceTaxonSelect projectId={projectId} value={v.species_taxon_id} onChange={species_taxon_id=>set({...v,species_taxon_id})}/>
  :<Field label="资源物种 taxonomy ID" type="number" min={1} value={v.species_taxon_id} onChange={n=>set({...v,species_taxon_id:Number(n)})}/>}</div>
 {(v.kind==='gene_sets'||v.kind==='id_mapping')&&<>
  <Toggle label="用于离线 Bulk 富集" value={v.offline_enrichment===true} onChange={enabled=>set({...v,
   offline_enrichment:enabled?true:undefined,species_taxon_id:enabled&&v.expected_revision===0?0:v.species_taxon_id})}/>
  <Field label="资源参考版本（可选）" value={v.reference_version??''} onChange={value=>set({...v,reference_version:value||undefined})}/>
 </>}{v.kind==='id_mapping'&&<><Field label="映射来源命名空间" value={v.mapping_source_namespace??''} onChange={n=>set({...v,mapping_source_namespace:n})}/><Field label="映射目标命名空间" value={v.mapping_target_namespace??''} onChange={n=>set({...v,mapping_target_namespace:n})}/></>}{[['institution','来源机构'],['name','来源资源名称'],['description','资源来源说明'],['url','来源 URL（可选）'],['release_date','release 日期（YYYY-MM-DD 可选）']].map(([key,label])=><Field key={key} label={label} value={v.source[key as keyof ResourceBody['source']]??''} onChange={next=>{const source={...v.source};if(next)Object.assign(source,{[key]:next});else delete source[key as 'url'|'release_date'];set({...v,source})}}/>)}<Field label="使用依据" type="textarea" value={v.usage.basis} onChange={basis=>set({...v,usage:{...v.usage,basis}})}/><Toggle label="允许将资源再分发到交付包" value={v.usage.redistribution_allowed} onChange={redistribution_allowed=>set({...v,usage:{...v.usage,redistribution_allowed}})}/><Field label="使用范围" value={v.usage.scope} onChange={scope=>set({...v,usage:{...v.usage,scope:scope as ResourceBody['usage']['scope']}})}>{Object.entries({project:'本项目',internal:'仅内部',redistributable:'允许再分发'}).map(([k,label])=><option value={k} key={k}>{t(label)}</option>)}</Field><Toggle label="显式剥去 Ensembl 版本号并记录碰撞" value={v.strip_ensembl_version} onChange={strip_ensembl_version=>set({...v,strip_ensembl_version})}/><p>{t('GO 固定排除 NOT、obsolete 与根 term，仅允许 is_a／part_of 向上传播。')}</p>
 <ResourceUpload projectId={projectId} onUploaded={file=>{
  attach(file.file_id,file.filename,file.sha256,file.parse_version_id)
  if(page===1)files.refresh()
  else setPage(1)
 }}/>
 <Field label="资源文件版本" value={fileId} onChange={setFileId}>
  <option value="">{t('请选择')}</option>
  {files.data?.items.map(file=><option disabled={files.refreshing} value={file.source_id} key={file.source_id}>{file.title}</option>)}
 </Field>
 <ReadState {...files}/>
 {files.data&&<Paging disabled={files.refreshing} page={files.data.page ?? page} total={files.data.total} size={20} onPage={setPage}/>}
 <button type="button" disabled={!selectedFile?.sha256||!canAdd(fileId)} onClick={()=>{
  if(selectedFile?.sha256)attach(fileId,selectedFile.filename??selectedFile.title,selectedFile.sha256,selectedFile.parse_version_id)
 }}>{t('加入资源文件')}</button>
 {v.files.map((f,i)=>{const change=(patch:Partial<ResourceFile>)=>set({...v,files:v.files.map((v,j)=>i===j?{...v,...patch}:v)});return <fieldset key={f.file_id}><legend>{files.data?.items.find(item=>item.source_id===f.file_id)?.title??t('已选资源文件')} · {f.format}</legend><Field label={t('文件 {number} 角色',{number:i+1})} value={f.role} onChange={role=>change({role:role as ResourceFile['role'],columns:columnsFor(role as ResourceFile['role'])})}>{Object.entries({sample_correspondence:'样本对应固定列 TSV',object_correspondence:'对象对应固定列 TSV',fasta:'FASTA 原件',pdb:'PDB 原件',mmcif:'mmCIF 原件',obo:'GO OBO 本体',gaf:'GO GAF 注释',gmt:'GMT 基因集',term_gene:'term-gene 表',id_mapping:'ID 映射表',feature_annotation:'特征注释表'}).map(([k,label])=><option value={k} key={k}>{t(label)}</option>)}</Field><Field label={t('文件 {number} 固定解析版本',{number:i+1})} value={f.parse_version_id??''} onChange={id=>change({parse_version_id:id||null})}/>{f.format==='xlsx'&&<Field label={t('文件 {number} 工作表',{number:i+1})} value={f.sheet??''} onChange={sheet=>change({sheet})}/>}<div className="insight-grid">{Object.entries(f.columns).map(([key,value])=><Field key={key} label={t('{key} 列映射',{key})} value={value} onChange={next=>change({columns:{...f.columns,[key]:next}})}/>)}</div><button type="button" onClick={()=>set({...v,files:v.files.filter((_,j)=>i!==j)})}>{t('移除资源文件')}</button></fieldset>})}</>}
export default function InsightResources({projectId,active,selectedId,onSelect,allowNewAnalysis=true}:{projectId:string;active:boolean;selectedId?:string;onSelect:(id:string)=>void;allowNewAnalysis?:boolean}){const{t}=useI18n(),[page,setPage]=useState(1),list=useInsightList<Page<Resource>>(`${projectBase(projectId)}/bio-resources?page=${page}&page_size=20`,active,false,v=>v.items.some(r=>['queued','running'].includes(r.task.status))),detail=useInsightRead<Resource>(selectedId?`${projectBase(projectId)}/bio-resources/${encodeURIComponent(selectedId)}`:'',active&&!!selectedId,true,v=>['queued','running'].includes(v.task.status));return <section><h2>{t('固定功能与注释资源')}</h2><p>{t('KEGG 资源未配置时不执行；合成样例不代表真实 KEGG 分析。')}</p><ReadState {...list}/><button type="button" onClick={()=>onSelect('')}>{t('新建资源版本集合')}</button><ul inert={list.refreshing}>{list.data?.items.map(r=><li key={r.id}><button type="button" onClick={()=>onSelect(r.id)}>{r.title} · {r.release} · {r.task.status}</button></li>)}</ul>{list.data&&<Paging disabled={list.refreshing} page={list.data.page ?? page} total={list.data.total} size={20} onPage={setPage}/>}<ReadState {...detail}/>{(!selectedId||detail.data)&&<ResourceEditor allowNewAnalysis={allowNewAnalysis} key={selectedId??'new'} projectId={projectId} initial={detail.data} onSaved={v=>{list.refresh();onSelect(v.id)}}/>}{detail.data&&<><TaskStatus projectId={projectId} task={detail.data.task}/><InsightImpact key={detail.data.id} projectId={projectId} id={detail.data.id} resource/><DataDetails title="资源配置、映射与使用范围" value={detail.data.config}/><DataDetails title="资源映射率、歧义、未映射与传播规则" value={detail.data.manifest}/><Members projectId={projectId} members={detail.data.members}/></>}</section>}
function ResourceEditor({projectId,initial,onSaved,allowNewAnalysis=true}:{projectId:string;initial:Resource|null;onSaved:(v:Resource)=>void;allowNewAnalysis?:boolean}){const{t}=useI18n(),[v,set]=useInsightDraft(projectId,`resource:${initial?.id??'new'}`,()=>initial?{...initial.config,expected_revision:initial.version}:defaultResource()),[preview,setPreview]=useState<unknown>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),operation=useInsightIntent<Resource>(projectId,'resource',initial?.id??'new'),request=useRef<AbortController|null>(null),seen=useRef(''),url=initial?`${projectBase(projectId)}/bio-resources/${initial.root_id}/versions`:`${projectBase(projectId)}/bio-resources`;useEffect(()=>()=>request.current?.abort(),[]);useEffect(()=>{if(operation.value&&operation.value.id!==seen.current){seen.current=operation.value.id;onSaved(operation.value)}},[operation.value,onSaved]);async function check(){if(request.current)return;const c=new AbortController();request.current=c;setBusy(true);setError('');try{const p=await insightRequest<unknown>(`${projectBase(projectId)}/bio-resources/preview`,{...jsonRequest(v),signal:c.signal},true);if(!c.signal.aborted)setPreview(p)}catch(cause){if(!c.signal.aborted)setError(safeError(cause,'资源预检失败。'))}finally{if(request.current===c){request.current=null;setBusy(false)}}}return <section><fieldset disabled={operation.busy||operation.unknown||!operation.valid||busy}><legend>{t(initial?'保留原资源，另存新版':'配置本地固定资源')}</legend><ResourceForm projectId={projectId} value={v} onChange={next=>{set(next);setPreview(null);setError('')}}/><button type="button" disabled={invalidRelease(v.release)||(v.offline_enrichment===true&&v.species_taxon_id<1)} onClick={()=>void check()}>{t('预检资源身份与使用范围')}</button><button type="button" disabled={!preview||!allowNewAnalysis} onClick={()=>allowNewAnalysis&&void operation.submit(url,v)}>{t('确认导入资源并创建后台任务')}</button></fieldset>{busy&&<p role="status">{t('正在核验固定来源，大文件可能需要数分钟。')}</p>}{error&&<ActionToast tone="error" onDismiss={() => setError('')}>{t(error)}</ActionToast>}{preview!=null&&<DataDetails title="资源预检结果" value={preview}/>}<IntentState operation={operation}/></section>}
