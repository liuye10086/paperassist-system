import {apiError} from '../../shared/i18n'

export const stepLabels:Record<string,string>={
 import:'数据导入',parse:'数据解析',qc:'质量控制',raw_qc:'原始数据质控',filter:'观测与基因过滤',normalize:'标准化',
 log1p:'对数转换',hvg:'高变基因',embedding:'降维',pca:'PCA',neighbors:'构建近邻图',umap:'UMAP',leiden:'Leiden 聚类',
 integration:'批次整合',cluster:'聚类',h5ad_roundtrip:'H5AD 读写核对',markers:'标记基因分析',
 annotation:'细胞注释',report:'报告生成',doublet:'双细胞检测',decontx:'环境 RNA 校正',
 scdblfinder:'scDblFinder 双细胞预测',technical_covariates:'技术协变量校正',harmony:'Harmony 批次整合',
 cell_sample_donor_aggregation:'细胞、样本与供体汇总',transform:'数值变换',
 sample_qc:'样本质量控制',feature_qc:'特征质量控制',value_transform:'数值变换',clustering:'样本聚类',
 sample_clustering:'样本聚类',sample_distance:'样本间距离',sample_correlation:'样本相关性',
}

const figureNames:Record<string,string>={
 umap:'UMAP 聚类图',annotation:'UMAP 细胞注释图',pca:'PCA 分布图',pca_variance:'PCA 解释方差图',
 qc:'质量控制图',qc_distribution:'质量指标分布图',qc_violin:'质量指标小提琴图',
 qc_scatter:'检测基因数与总计数散点图',qc_mitochondrial:'线粒体比例图',
 qc_by_sample_id:'分样本质量概况',qc_by_section:'分切片质量概况',qc_by_batch:'分批次质量概况',
 integration_covariates:'协变量校正前后对比图',integration_harmony:'批次整合前后对比图',
 marker_dotplot:'标记基因气泡图',marker_heatmap:'标记基因热图',
 spatial_cluster:'空间聚类图',spatial_gene:'空间基因表达图',
 volcano:'差异表达火山图',ma:'表达量与差异散点图',heatmap:'表达热图',gsea:'基因集富集图',
 enrichment:'功能富集图',correlation_heatmap:'样本相关性热图',sample_correlation_heatmap:'样本相关性热图',sample_distance:'样本距离热图',
 boxplot:'箱线图',bar:'柱状图',scatter:'散点图',
 bulk_volcano:'差异表达火山图',bulk_ma:'表达量与差异散点图',bulk_heatmap:'差异基因热图',bulk_expression:'候选基因表达图',
 bulk_variable_heatmap:'高变基因热图',bulk_summary:'差异表达汇总图',
 topic_slingshot:'单细胞轨迹图',topic_genie3:'基因调控网络图',topic_cellchat:'细胞通讯图',
 single_cell_composition:'供者细胞组成图',composition_plot:'供者细胞组成图',
 sample_clustering:'样本聚类图',qc_missing:'样本缺失比例图',expression_distribution:'样本表达分布图',
 pca_scores:'PCA 分布图',qc_expression:'样本表达五数摘要图',sample_distance_heatmap:'样本距离热图',distance_heatmap:'样本距离热图',
 qc_ecdf:'样本表达累积分布图',
}

export const resultTableLabels:Record<string,string>={
 annotation_candidates:'SingleR 逐细胞候选',annotation_scores:'SingleR 标签分数矩阵',
 annotation_reference:'SingleR 参考信息',annotation_tool_logs:'SingleR 运行日志',
 sample_linkage:'样本聚类连接矩阵',pca_feature_mask:'PCA 特征纳入标记',
 raw_values:'原始数值矩阵',raw_missing:'原始缺失标记',filtered_values:'过滤后数值矩阵',filtered_missing:'过滤后缺失标记',
 normalized_values:'标准化数值矩阵',normalized_missing:'标准化缺失标记',vst_values:'VST 表达矩阵',
 analysis_values:'分析用数值矩阵',analysis_missing:'分析用缺失标记',display_values:'显示用数值矩阵',display_missing:'显示用缺失标记',
 samples:'样本明细',pca_feature_selection:'PCA 特征筛选',mapping_strata:'观测分层汇总',observations:'观测明细',features:'特征明细',embedding:'降维坐标',hvg:'高变基因',
 cluster_summary:'聚类汇总',markers:'全部标记基因',markers_top:'各聚类主要标记基因',
 library_qc:'分文库质控统计',library_algorithms:'分文库质量模型结果',
 integration_diagnostics:'整合前后诊断',integration_design:'批次与研究组设计',integration_coordinates:'处理前后坐标',
 pca:'PCA 坐标',umap:'UMAP 坐标',pca_variance:'PCA 解释方差',cell_labels:'细胞注释',
 sample_qc:'样本质控',feature_qc:'特征质控',sample_distance:'样本距离矩阵',correlation:'样本相关性矩阵',
 cell_sample_donor:'细胞、样本与供体汇总',decontx:'环境 RNA 校正结果',
 sample_correlation:'样本相关性矩阵',candidate_results:'全部候选基因',bulk_candidate_top:'主要候选基因',
 enrichment_results:'功能富集结果',gsea_curves:'基因集富集曲线数据',comparison_results:'差异比较结果',
 feature_exclusions:'特征排除记录',observation_exclusions:'观测排除记录',common_features:'共有特征',
 aggregation_units:'供者与条件聚合单元',aggregation_members:'聚合单元成员明细',pseudobulk_counts:'伪批量原始计数',
 feature_sample_counts:'逐特征样本数',sample_exclusions:'样本排除记录',posthoc_results:'事后比较结果',
 technical_replicate_qc:'技术重复质控',model_counts:'模型原始计数',model_normalized_counts:'模型标准化计数',
 model_sample_metadata:'模型样本信息',size_factors:'样本大小因子',model_convergence:'模型收敛状态',
 plot_data:'绘图数据',mapping_rows:'基因标识映射明细',mapping_exclusions:'映射排除记录',gsea_ranking:'GSEA 基因排序',
 expression_distribution:'样本表达分布',figure_data:'绘图数据',normalization_factors:'标准化系数',
 tool_log:'运行日志',library_qc_table:'分文库质控统计',qc_cells:'逐细胞质控结果',
 pca_loadings:'PCA 特征载荷',pca_variance_ratio:'PCA 方差解释比例',pca_feature_raw_indices:'PCA 特征原始位置',
 pca_scores:'样本 PCA 得分',qc_missing_data:'样本缺失比例数据',pca_data:'样本 PCA 图数据',
 composition_units:'细胞组成统计单元',composition_counts:'细胞组成计数',composition_results:'细胞组成结果',
 composition_assignments:'细胞组成归属明细',
}

type Translate=(label:string, params?:Record<string,string|number>)=>string
export const colorGroupNames:Record<string,string>={cluster:'按聚类',sample_id:'按样本',section:'按切片',batch:'按批次'}
export const paletteNames:Record<string,string>={viridis:'蓝绿渐变',magma:'紫橙渐变',tab20:'分类配色'}
export const layerNames:Record<string,string>={
 counts:'原始计数',normalized:'标准化表达',log1p:'对数转换表达',decontx_counts:'环境 RNA 校正计数',
 raw:'原始数据',filtered:'过滤后数据',analysis:'分析用数据',display:'显示用数据',
 raw_counts:'原始计数',filtered_counts:'过滤后计数',normalized_counts:'标准化计数',vst:'VST',
}

export function figureName(key:string,t:Translate,kind?:string){
 const match=key.replace(/_(png|svg|tiff)$/,'').match(/^(.+?)(?:_page_(\d+))?$/)
 const stem=match?.[1]??key
 const gene=stem.match(/^spatial_gene_([A-Za-z0-9.-]+)$/)?.[1]
 const name=t(figureNames[stem]??(gene?figureNames.spatial_gene:figureNames[kind??''])??'分析图件')
 return [name,gene,match?.[2]&&t('第 {number} 张',{number:Number(match[2])})].filter(Boolean).join(' - ')
}

export function figureConfigName(config:{kind:string;panel?:string;color_by?:string;title?:string},t:Translate){
 if(config.title&&/^marker_(?:dotplot|heatmap)_page_\d+$/.test(config.title))return figureName(config.title,t)
 const key=config.kind==='pca'&&config.panel==='variance'?'pca_variance':config.kind
 const panel=config.panel??''
 const qcKey=panel in colorGroupNames?`qc_by_${panel}`:`qc_${panel}`
 const name=figureName(config.kind==='qc'&&qcKey in figureNames?qcKey:key,t)
 const grouped=['pca','umap'].includes(key)&&config.color_by&&config.color_by!=='cluster'&&colorGroupNames[config.color_by]
 return grouped?`${name} · ${t(grouped)}`:name
}

export function resultFileName(member:{key:string;format:string;role?:string},t:Translate,kind?:string){
 const {key,format}=member
 const figure=format==='png'||(format==='svg'||format==='tiff')&&key.endsWith('_'+format)
 const label=figure?figureName(key,t,kind)
  :t(resultTableLabels[key]??({h5ad:'处理后的表达矩阵',json:'分析记录',tsv:'分析结果表',csv:'分析结果表',xlsx:'分析结果表',docx:'分析报告',zip:'分析成果包'}[format]??'分析成果'))
 return `${label}.${format.toLowerCase()}`
}

export const isTechnicalResultFile=(key:string,format?:string)=>
 /(?:^|_)(?:tool_versions|manifest|provenance|checksums|hashes)(?:_|$)/i.test(key)||format==='json'
 ||format==='npy'&&(/^(?:connectivities|counts|distances|log1p|normalized)_(?:data|indices|indptr)$/.test(key)||/^(?:feature|hvg|observation)_mask$/.test(key))

const blockerLabels:Record<string,string>={
 environment_unavailable:'生信计算环境尚未就绪；任务不能开始正式计算。',
 independent_biological_units_not_confirmed:'尚未确认独立的生物学重复。',
 independent_donor_design_not_confirmed:'尚未确认独立供体设计',
 single_cell_observations_limit:'细胞数超过当前计算上限。',
 single_cell_features_limit:'基因数超过当前计算上限。',
 single_cell_nnz_limit:'非零表达值数超过当前计算上限。',
 single_cell_dense_hvg_limit:'高变基因计算所需资源超过上限，请减少高变基因数或使用较小的矩阵。',
 single_cell_matrix_dimensions_unknown:'矩阵规模尚未确认，无法估算所需资源。',
}
export const bioConditionLabel=(code:string)=>blockerLabels[code]??apiError({code},'请核对分析条件和输入资料。')
