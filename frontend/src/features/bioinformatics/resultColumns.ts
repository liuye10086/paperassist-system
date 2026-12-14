import type {useI18n} from '../../shared/i18n'

const labels:Record<string,string>={
 feature_id:'特征编号',symbol:'基因名',gene_id:'基因 ID',sample_id:'样本 ID',donor:'供者',condition:'条件',
 biological_unit_id:'生物学单位',batch:'批次',barcode:'条码',cluster:'聚类',label_id:'细胞标签',category:'细胞类别',
 n_group:'组内数量',n_rest:'组外数量',score:'得分',effect_log2_normalized:'log₂ 效应',detected_group:'组内检出率',detected_rest:'组外检出率',
 numerator:'比较组',denominator:'参照组',contrast_id:'比较',observation_level:'观察单位',inference_scope:'推断范围',
 effect_value:'效应值',effect_unit:'效应单位',effect_name:'效应指标',statistic:'检验统计量',lfc_se:'log₂ 倍数变化标准误',
 base_mean:'标准化计数均值',wald_statistic:'Wald 统计量',p_value:'原始 P 值',q_value:'q 值',p_adjust:'校正 P 值',
 test_status:'检验状态',inference_status:'检验状态',reason:'原因',tested:'已尝试检验',data_driven_grouping:'数据驱动分组',
 donors_numerator:'分子组供者 n',donors_denominator:'分母组供者 n',spots_numerator:'分子组 spot 数',spots_denominator:'分母组 spot 数',
 n_numerator:'分子组重复数',n_denominator:'分母组重复数',p_value_underflow:'P 值下溢',
 mean_normalized_numerator:'比较组标准化均值',mean_normalized_denominator:'参照组标准化均值',
 detection_numerator:'比较组检出率',detection_denominator:'参照组检出率',
 mean_proportion_denominator:'参照组平均比例',mean_proportion_numerator:'比较组平均比例',
 proportion_difference:'比例差值',proportion_ratio:'比例比值',ratio_status:'比值状态',t_statistic:'t 统计量',
 rank:'排名',weight:'权重',pseudotime:'拟时序',
 term_id:'条目 ID',term_name:'条目名称',gene_count:'基因数',cell_count:'细胞数',proportion:'比例',retained:'是否保留',
 kept:'是否保留',total_counts:'总计数',detected_genes:'检出基因数',zero_fraction:'零值比例',missing_count:'缺失计数',
 zero_count:'零值数',measured_features:'实测特征数',detected_features:'检出特征数',library_size:'文库大小',
 expression_distribution:'表达分布',exclusion_reason:'排除原因',exclusion_reasons:'排除原因',outlier_advisory:'异常提示',
 in_tissue:'组织内',extreme_counts_candidate:'总计数异常候选',extreme_genes_candidate:'基因数异常候选',
 mt_fraction:'线粒体比例',mt_reason:'线粒体规则说明',group:'分组',section:'切片',library_id:'文库',original_barcode:'原始条码',
 feature_type:'特征类型',nonzero_spots:'非零观测数',filtered_total_counts:'过滤后总计数',filtered_detected_genes:'过滤后检出基因数',
 preliminary_qc_kept:'初筛保留',doublet:'双细胞检测',doublet_score:'双细胞得分',doublet_prediction:'双细胞预测',
 doublet_excluded:'双细胞排除',doublet_reason:'双细胞处理说明',decontx:'环境 RNA 校正',decontx_contamination:'环境 RNA 污染比例',
 decontx_reason:'环境 RNA 校正说明',species_taxon_id:'物种分类号',reference_id:'参考资料',reference_version:'参考版本',
 library_chemistry:'建库技术',pair_id:'配对标识',detected_samples:'检出样本数',unit_id:'统计单位',
 same_direction_support_count:'同向支持数',support_count:'支持数',support_source_count:'支持来源数',support_sources:'支持来源',
 conflict_count:'冲突数',direction_comparable:'方向可比',positive_sources:'正向来源',negative_sources:'负向来源',
 missing_sources:'缺失来源',unknown_direction_sources:'方向未知的来源',distinct_input_groups:'不同输入组数',
 independence_verified:'独立性已核对',primary_q:'主要 q 值',primary_q_column:'主要 q 值口径',primary_effect:'主要效应',
 score_details:'得分明细',annotations:'注释',direction:'方向',step:'步骤',operation:'操作',parameters:'参数',
 before_count:'处理前数量',after_count:'处理后数量',removed_count:'移除数量',source_counts:'来源统计',
 leading_edge:'核心富集基因',hit_indices:'命中位置',namespace:'标识体系',resource_release:'资源版本',es:'ES',nes:'NES',
 nominal_p_value:'名义 P 值',fdr_q_value:'FDR q 值',fwer_p_value:'FWER P 值',set_size:'基因集大小',ranking_size:'排序基因数',
 permutation_num:'置换次数',source_inference_scope:'来源推断范围',method:'方法',p_zero_resolution_note:'零 P 值分辨率说明',
 effect_reason:'效应量说明',n_pairs:'配对数',group_sizes:'各组样本数',feature_annotation:'特征注释',
 factor:'标准化系数',covariates:'协变量',_LFC_converged:'log2FC 收敛',_genewise_converged:'基因离散度收敛',_MAP_converged:'MAP 收敛',
}
const states:Record<string,string>={
 tested:'已检验',excluded:'已排除',not_computable:'无法计算',not_requested:'仅描述，未做推断',
 descriptive_only:'仅描述，未做推断',single_condition_description:'单条件描述',finite:'有效比值',
 not_applicable_single_condition:'单条件不适用',zero_denominator:'分母为零',
 assigned:'已分配',unknown:'未知',uncertain:'不确定',conflict:'冲突',unlabeled:'未标注',
 donor:'供者',sample:'样本',spot:'空间点位',cell:'细胞',
 computed:'已计算',known:'已知',pending:'待核对',completed:'已完成',failed:'失败',not_applicable:'不适用',
 excluded_by_preliminary_qc:'初筛未通过',mitochondrial_rule_unconfirmed:'线粒体基因识别规则待确认',
 manual_exclusion:'人工排除',explicit_exclusion:'人工排除',min_counts:'总计数不足',min_genes:'检出基因数不足',
 max_counts:'总计数超出上限',max_mt_fraction:'线粒体比例超出上限',not_in_tissue:'组织外',
 zero_after_gene_filter:'基因过滤后计数为零',min_spots:'检出观测数不足',not_gene_expression:'非基因表达特征',
 donor_inference:'按供者推断',spot_exploratory:'区域探索',sample_inference:'按独立样本推断',sample_exploratory:'样本探索',
 derived:'基于上游固定结果',visualization:'固定结果绘图',external_result:'外部结果',
 bulk_threshold:'差异筛选',up:'上调',down:'下调',GSEApy_prerank_permutation:'GSEApy 预排序置换检验',
 minimum_total_counts:'总计数不足',minimum_sample_counts:'计数达标的样本数不足',cooks_filtered:'根据 Cook 距离过滤',
 undefined_wald:'Wald 统计量未定义',cooks_filtered_or_undefined_wald:'根据 Cook 距离过滤或 Wald 统计量未定义',
 effect_log2fc:'log2 倍数变化',q_within_contrast:'比较内 BH q',q_global_family:'冻结比较族 BH q',
 original_method_adjustment:'模型原生调整值（独立过滤）',
}
type Translate=ReturnType<typeof useI18n>['t']
export function resultColumnLabel(name:string,t:Translate,overrides?:Record<string,string>){
 const label=overrides&&Object.hasOwn(overrides,name)?overrides[name]:Object.hasOwn(labels,name)?labels[name]:null
 if(label)return t(label)
 if(name.endsWith('_status')){
  const field=name.slice(0,-7)
  if(Object.hasOwn(labels,field))return t('{field}状态',{field:t(labels[field])})
 }
 return name
}

const technical=/(?:^|_)(?:sha256|digest|hash|row_key|source_id|version_id|provenance|correction_family_id|observation_keys|raw_index|collection_term_id|resource_id)$/
const comparison=new Set(['feature_id','symbol','contrast_id','numerator','denominator','effect_value','effect_unit','statistic','p_value','q_within_contrast','q_global_family','original_method_adjustment','test_status','reason'])

export function scientificColumns(columns:string[]){
 return columns.filter(name=>!technical.test(name))
}

export function primaryColumns(visible:string[]){
 if(visible.length>14&&visible.includes('effect_value')&&visible.includes('q_within_contrast'))
  return visible.filter(name=>comparison.has(name))
 return visible.slice(0,14)
}

const sourceGroups=new Set(['support_sources','positive_sources','negative_sources','missing_sources','unknown_direction_sources','source_counts'])
const flags=new Set(['kept','retained','in_tissue','extreme_counts_candidate','extreme_genes_candidate','preliminary_qc_kept','doublet_excluded',
 'tested','data_driven_grouping','p_value_underflow','direction_comparable','independence_verified'])
const coded=new Set(['reason','category','observation_level','inference_scope','source_inference_scope','exclusion_reasons','method','operation','direction',
 'effect_name','q_column','primary_q_column'])
export function hasStructuredValue(value:unknown){
 return value!==null&&typeof value==='object'||typeof value==='string'&&/^\s*(?:\{\s*["}]|\[\s*(?:["\d{[\]-]|true|false|null))/.test(value)
}

// The TSV reader returns JSON arrays and objects as strings. Decode only for display.
export function resultCellValue(name:string,value:unknown,t:Translate,labelNames?:unknown):string|object{
 if(value==null||value==='')return 'NA'
 if(typeof value==='string'&&hasStructuredValue(value)){
  try{value=JSON.parse(value)}catch{/* Literal labels may also begin with a bracket. */}
 }
 if(value&&typeof value==='object'){
  if(sourceGroups.has(name))return t('{count} 个来源',{count:Array.isArray(value)?value.length:Object.keys(value).length})
  return value
 }
 const raw=String(value)
 if(name==='label_id'&&labelNames&&typeof labelNames==='object'&&Object.hasOwn(labelNames,raw))
  return String((labelNames as Record<string,unknown>)[raw])
 if(/\b(?:[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|[a-f\d]{32,128})\b/i.test(raw)&&!/^[-+]?\d*\.\d+(?:e[-+]?\d+)?$/i.test(raw))return t('（内部记录）')
 if((flags.has(name)||name.endsWith('_converged'))&&/^(?:true|false)$/i.test(raw))return t(raw.toLowerCase()==='true'?'是':'否')
 if(name==='outlier_advisory')return raw.replace(/^library_size_robust_z>/,t('文库大小稳健 Z 值')+' > ')
 if(coded.has(name)||name.endsWith('_reason')||name.endsWith('_status')){
  if(raw==='not_requested'&&!['test_status','inference_status'].includes(name))return t('未请求')
  if(raw.startsWith('model_not_converged:'))return t('模型未收敛')
  return raw.split(';').map(code=>Object.hasOwn(states,code)?t(states[code]):code).join(t('、'))
 }
 return raw
}

export function resultCellText(name:string,value:unknown,t:Translate,labelNames?:unknown){
 if(!sourceGroups.has(name)&&hasStructuredValue(value))return t('见行明细')
 const display=resultCellValue(name,value,t,labelNames)
 return typeof display==='string'?display:t('见行明细')
}
