import type {ReactNode} from 'react'
import {useI18n} from '../i18n'
import PagedList from './PagedList'
// Only the display projection is filtered. API identities and downloaded originals remain intact.
const identity=/(?:(?:^|_)(?:sha(?:_?256)?|hash|digest)(?:_|$)|(?:^|_)(?:id|ids|path|paths)$|^(?:schema_version|download_url|field_path|row_key|workflow_version|path|script|code)$)/i
const scientificIds=new Set(['row_key','field_path','object_id','feature_id','feature_ids','gene_id','gene_ids','sample_id','sample_ids','species_taxon_id','taxon_id','donor_id','donor_ids','section_id','biological_replicate_id','contrast_id','variant_id','disease_id','term_id','protein_id','metabolite_id'])
const freeTextFields=new Set(['title','name','label','dataset_name','heading','text','notes','description','caption'])
function isCustomerField(key:string){
 const normalized=key.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase()
 return scientificIds.has(normalized)||!identity.test(normalized)&&!/(?:^|_)(?:checksums?|hashes|fingerprint|md5|uuid|trace_key|request_key|storage_key|sha_?512)(?:_|$)/.test(normalized)&&!isToken(key)
}
const technicalField=/(?:^|_)(?:versions?|revision|digest|hashes?|sha(?:_?256)?|workflow|renderer|parser)(?:_|$)|^(?:object_id|field_path|row_key|manifest|engine|worker|path|key|code|source_identity|notice_path|member_key|storage_backend)$/i
const internalToken=/\b(?:[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|[a-f\d]{32,128})\b/i
function isToken(value:unknown){
 return typeof value==='string'&&internalToken.exec(value)?.[0]===value.trim()
}
const readerLabels:Record<string,string>={
 annotation:'注释',labels:'标签',algorithm:'算法',evidence:'证据',note:'说明',overlap_policy:'重叠处理方式',
 selected_cell_count:'选中细胞数',assignment_counts:'分配统计',samples:'样本信息',
 figure_type:'图件类型',contrasts:'比较',design:'研究设计',paired_expression:'配对表达',spatial_plot:'空间图',n_spots:'空间点数',
 hvg:'高变基因数',nnz:'非零表达值数',clusters:'聚类数',filter_stages:'过滤统计',final_spots:'保留空间位点数',
 input_cells:'输入细胞数',computed_cells:'已计算细胞数',libraries:'文库数',layer:'表达层',retained_spots:'保留空间位点数',
 sample_count:'样本数',n_samples:'样本数',n_features:'特征数',neighbor_representation:'近邻图使用的数据',
 width:'宽度',height:'高度',dpi:'分辨率',palette:'色盘',vmin:'色阶下限',vmax:'色阶上限',
 analysis_artifact:'分析成果',distribution:'分发范围',
 quantiles:'分位数',p50:'中位数',p90:'第 90 百分位',p10:'第 10 百分位',
 min_spots:'最低空间位点数',max_counts:'最高计数',max_mt_fraction:'线粒体比例上限',target_sum:'标准化目标计数',
 hvg_count:'高变基因数',pca_components:'主成分数',neighbors:'近邻数',marker_top_n:'每个聚类的主要标记基因数',
 exclude_barcodes:'排除条码',in_tissue_only:'仅分析组织内位点',mt_rule:'线粒体基因识别规则',
 peak_memory_bytes:'峰值内存（字节）',memory_bytes:'内存（字节）',max_observations:'最大观测数',max_features:'最大特征数',
 max_dense_values:'稠密矩阵最大元素数',max_nnz:'非零表达值数上限',output_language:'输出语言',
 expression_features:'表达矩阵特征数',gene_threshold_kept:'通过阈值的基因数',spot_threshold_kept:'通过阈值的空间位点数',
 quality_hints:'质量提示',fences:'异常候选范围',genes:'基因数',counts:'总计数',rule:'判定规则',lower:'下限',upper:'上限',
 automatically_excluded:'自动排除',candidate_observations:'待核对观测数',statistical_unit:'统计单位',
 planned_dimensions:'分析维度设置',hvg_upper_bound:'高变基因数上限',pca_upper_bound:'主成分数上限',
 mitochondrial_reason:'线粒体规则说明',exclusion_union_count:'合计排除观测数',replicate_consistency:'生物学重复一致性',
 table_evidence:'结果表证据',bulk_testing_limits:'检验排除与缺口',model_input_total_count:'模型输入总计数',
 model_input_count_scope:'计数范围',known_selected_sample_count:'已记录的选入样本数',
}
const readerValues:Record<string,string>={counts:'原始计数',log1p:'对数转换表达',normalized:'标准化表达',
 'zh-CN':'简体中文',en:'英语',fullres:'原始图像分辨率',field:'结果字段',system_computed:'系统计算',
 bio_dataset_version:'已导入数据',bio_processed_dataset_version:'已完成的分析结果',
 bio_figure_version:'已保存图件',bio_insight_result_version:'已保存分析结果',bio_resource_version:'已登记参考资料',
 user_selected_analysis_artifact:'已选分析成果',user_selected_existing_upload:'已选上传文件',
 no_new_license_granted:'沿用原材料的使用许可',resource_insufficient:'计算资源不足',
 raw_counts:'原始计数',filtered_counts:'过滤后计数',normalized_counts:'标准化计数',vst:'方差稳定变换',
 'global_1.5_IQR_descriptive_candidate_only':'按整体四分位距的 1.5 倍标出待核对观测，不自动排除',
 effective_hvg_and_pca_require_variance_after_normalization:'标准化后有变异的基因才能参与高变基因筛选和 PCA',
 mitochondrial_rule_unconfirmed:'尚未确认线粒体基因识别规则',
 independent_donor_design_not_confirmed:'尚未确认独立供者设计',
 minimum_total_counts:'低于总计数阈值',model_cohort:'共享模型纳入样本',
}
const labels:Record<string,string>={title:'名称',name:'名称',status:'状态',summary:'结果概况',methods:'分析方法',method:'分析方法',parameters:'参数',params:'参数',effective_params:'有效参数',software:'软件',software_version:'软件版本',engine_version:'计算引擎版本',parser_version:'解析器版本',version:'版本',revision:'修订版本',release:'发布版本',sources:'资料来源',source:'资料来源',resources:'计算资源',limitations:'科学限制',warnings:'注意事项',gaps:'研究缺口',notes:'说明',description:'说明',reason:'原因',observations:'观测数',features:'特征数',raw_observations:'原始观测数',kept_observations:'保留观测数',retained_observations:'保留观测数',excluded_observations:'排除观测数',raw_features:'原始特征数',retained_features:'保留特征数',excluded_features:'排除特征数',synthetic:'合成样例',q_threshold:'q 阈值',p_threshold:'p 值阈值',minimum_absolute_effect:'最小绝对效应',unit:'单位',value:'数值',count:'数量',shape:'数据规模',rows:'行数',columns:'列数',kind:'类型',format:'文件格式',size_bytes:'文件大小（字节）',page:'页码',sheet:'工作表',cell:'单元格',column:'结果列',table:'结果表',comparison:'比较',observation_level:'观察层级',field:'字段',role:'用途',inference_scope:'推断范围',provenance:'结果来源',assay:'检测类型',scale:'数值尺度',feature_id:'特征编号',gene_id:'基因编号',species_taxon_id:'物种分类号',threshold:'阈值',normalization:'标准化',n_components:'主成分数',resolution:'聚类分辨率',random_seed:'随机种子',seed:'随机种子',n_neighbors:'邻居数',hvg_n:'高变基因数',min_counts:'最低计数',min_genes:'最低基因数',max_mito_fraction:'线粒体比例上限',executed:'是否执行',image:'图像',presentation:'图像展示',source_metadata:'来源资料',source_notices:'来源说明与限制',dpi_declared:'声明分辨率',dpi_measured:'实际分辨率',physical_size_mm:'物理尺寸（毫米）',pixels:'像素尺寸',vector_dimensions:'矢量尺寸',contains_raster:'是否包含位图',text_verification:'文字核对',font_verification:'字体核对',semantic_verification:'内容语义核对',mapping_status:'对应状态',figure_mapping:'图像对应关系',caption:'图注',panel_order:'图版顺序',license:'使用许可',restrictions:'使用限制',distribution:'分发范围',checks:'检查记录',heading:'标题',text:'正文',origin:'来源类型',steps:'处理步骤',key:'项目',namespace:'标识体系',row_key:'结果行位置',field_path:'引用字段',object_id:'研究对象编号',preview_rows:'对应关系预览',barcode:'条码',donor:'供体',section:'切片',biological_replicate:'生物学重复',numerator:'比较组',denominator:'参照组',label:'名称',n:'数量',contrast_id:'比较编号',donor_id:'供体编号',section_id:'切片编号',biological_replicate_id:'生物学重复编号',variant_id:'变异编号',disease_id:'疾病编号',term_id:'条目编号',protein_id:'蛋白编号',metabolite_id:'代谢物编号',dataset_name:'数据集名称',sample_id:'样本编号',offset:'偏移量',zero_semantics:'零值含义',missing_values:'缺失值',species:'物种'}
const statuses:Record<string,string>={known:'已知',pending:'待处理',unknown:'未知，待核对',pending_verification:'待核对',unverified:'未核对',confirmed_by_current_user:'当前用户已确认',fixed_existing_event:'沿用已固定的确认记录',available:'可用',blocked:'已阻断',error:'出错',not_reviewed:'未核对',reviewed:'已人工核对',disputed:'存在争议',reported:'原文报告',not_significant:'未显著（不等于等效）',stored:'已保存',parsed:'已解析',cancelled:'已取消',paused:'已暂停',internal_not_checked:'内部未核对',passed:'已通过',verified:'已核对',completed:'已完成',succeeded:'已完成',failed:'失败',warning:'需留意',queued:'待执行',running:'运行中',not_checked:'未核对',not_computable:'无法计算',not_requested:'未请求',not_applicable:'不适用',waiting_confirmation:'等待确认',draft:'草稿',confirmed:'已确认',excluded:'已排除'}
const terms:Record<string,string>={
 school_template_not_bound:'请先绑定学校模板',school_confirmation_unavailable:'学校确认版本不可用，请核对学校模板。',
 school_template_not_ready:'学校模板尚未处理完成。',school_template_source_changed:'学校模板来源已变化，请重新确认。',
 insufficient_complete_features:'完整特征数量不足',single_cluster:'仅有一个聚类，无法进行组间比较',measured_zero:'实测零值',
 user_provided:'用户提供',sample_inference:'样本设计推断',sample_exploratory:'样本探索',spot_exploratory:'区域探索',
 donor_inference:'供体设计推断',external_result:'外部结果',
}
const readerStatuses:Record<string,string>={proposed:'候选',uncertain:'不确定',assigned:'已分配',ambiguous:'存在歧义'}
const observationLevels:Record<string,string>={cell:'细胞层级',spot:'空间点层级',sample:'样本层级',donor:'供体层级',region:'区域层级',dataset:'数据集层级'}
type Translate=ReturnType<typeof useI18n>['t']

function knownLabel(messages:Record<string,string>,key:string){
 return Object.hasOwn(messages,key)?messages[key]:undefined
}

function valueText(value:unknown,t:Translate,readerView=false,literal=false):string{
 if(value===null||value===undefined)return t('未提供')
 if(typeof value==='boolean')return t(value?'是':'否')
 if(typeof value!=='string')return String(value)
 if(/^\s*[{[]/.test(value)){
  try{JSON.parse(value);return t('结构化记录请下载完整文件查看')}catch{/* ordinary prose */}
 }
 if(!literal){
  const label=(readerView?knownLabel(readerValues,value):undefined)??knownLabel(terms,value)??knownLabel(statuses,value)
  if(label)return t(label)
 }
 return value.replace(new RegExp(internalToken,'gi'),()=>t('（内部记录）'))
}

function fieldLabel(key:string,t:Translate,readerView:boolean){
 const label=(readerView?knownLabel(readerLabels,key):undefined)??knownLabel(labels,key)
 return label?t(label):key.replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2')
}

function detailContent(value:unknown,t:Translate,readerView:boolean,literal=false,fieldLabels?:Record<string,string>):ReactNode{
 if(Array.isArray(value)){
  const items=value.filter(item=>!isToken(item))
  const searchable=items.length>20 && items.every(item=>typeof item==='string'||typeof item==='number')
  return items.length?<PagedList items={items} searchText={searchable?String:undefined}>{(rows,start)=><ul>{rows.map((item,index)=><li key={start+index}>{detailContent(item,t,readerView,literal,fieldLabels)}</li>)}</ul>}</PagedList>:<span>{t('无记录')}</span>
 }
 if(value&&typeof value==='object'){
  const entries=Object.entries(value).filter(([key,item])=>isCustomerField(key)&&!isToken(item)&&(!readerView||!technicalField.test(key)||key==='reference_version'))
  if(!entries.length)return <span>{t(readerView?'无其他可显示的内容':'详细记录请下载完整文件查看')}</span>
  return <PagedList items={entries} pageSize={40}>{rows=><dl>{rows.map(([key,item])=>{
   const scientificId=scientificIds.has(key)
   const isStatus=!literal&&(key==='status'||key.endsWith('_status'))
   const status=isStatus?(readerView&&knownLabel(readerStatuses,String(item)))||knownLabel(statuses,String(item)):undefined
   const level=readerView&&key==='observation_level'&&knownLabel(observationLevels,String(item))
   const content=level?t(level):isStatus
    ? status?t(status):readerView?t('待核对'):t('{status}（待核对）',{status:valueText(item,t)})
    : detailContent(item,t,readerView&&!scientificId,literal||scientificId||freeTextFields.has(key),fieldLabels)
   const label=fieldLabels&&knownLabel(fieldLabels,key)
   return <div key={key}><dt>{label?t(label):fieldLabel(key,t,readerView)}</dt><dd>{content}</dd></div>
  })}</dl>}</PagedList>
 }
 return <span>{valueText(value,t,readerView,literal)}</span>
}

export default function ReadableDetails({value,readerView=false,fieldLabels}:{value:unknown;readerView?:boolean;fieldLabels?:Record<string,string>}):ReactNode{
 const {t}=useI18n()
 return detailContent(value,t,readerView,false,fieldLabels)
}
