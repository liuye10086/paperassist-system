// Fixed labels and notices from the research results catalog, including older bilingual entries.
export const analystResultsMessages: Record<string, string> = {
  '空间分析 / Spatial analysis': 'Spatial analysis',
  '样本定量分析 / Sample quantitative analysis': 'Sample quantitative analysis',
  '原始质量核对 / Raw quality control': 'Raw quality control',
  '过滤 / Filtering': 'Filtering',
  '标准化 / Normalization': 'Normalization',
  'log1p 转换 / Transformation': 'log1p transformation',
  '高变特征选择 / HVG selection': 'HVG selection',
  '主成分分析 / PCA': 'PCA',
  '邻居图 / Neighbour graph': 'Neighbor graph',
  '探索性聚类 / Exploratory Leiden clustering': 'Exploratory Leiden clustering',
  '探索性 marker / Exploratory markers': 'Exploratory markers',
  'H5AD 读回核对 / Round-trip verification': 'H5AD round-trip verification',
  '差异与功能分析方法 / Differential and functional methods': 'Differential and functional analysis methods',
  '样本定量处理方法 / Sample quantitative processing': 'Sample quantitative processing',
  '已执行 / Completed': 'Completed',
  '未完成 / Not completed: {reason}': 'Not completed: {reason}',
  '常规统计 / Saved statistics: {method}': 'Saved statistics: {method}',
  '从已完成运行保留实际样本量、原始数值、单位、假设和缺失规则；进入报告不重新计算原检验。':
    'The report uses sample sizes, values, units, assumptions and missing-data rules from the completed run without repeating the test.',
  '统计来源为已保存结果的投影，报告不会重新计算原检验；个体独立性由研究设计确认。':
    'The report displays saved statistics without repeating the test. Confirm independence of observations from the study design.',
  '多重比较仅保留原结果的预设检验族与校正记录；缺少联合校正依据时状态未知，不补称已控制。':
    'Only predefined test families and recorded adjustments are retained. Without evidence of a joint adjustment, control of multiple comparisons remains unknown.',
  '事实目录最多1000项；完整结果、曲线、逐行审计及配置通过完整表和复现材料导出。':
    'The fact catalog shows up to 1,000 items. Export the full tables and reproducibility files for complete results, curves, row-level checks and settings.',
  '公式单元格未重算；请提供固定结果值。': 'Formula cells were not recalculated. Provide the saved result values.',
  '外部结果未重算，独立样本、单位和统计口径须依据原始材料确认。':
    'External results were not recalculated. Check sample independence, units and statistical definitions against the original materials.',
  '外部材料仅作有来源的结果或观察，未由本系统重新计算。':
    'External materials are cited results or observations. The system has not recalculated them.',
  '事实目录只展示已选行 {count}/{total}；完整结果表仍保留，导出不能据此截断。':
    'The fact catalog shows only the selected rows ({count}/{total}). The full result table is retained and must be exported in full.',
  'donor/组别的独立重复设计未确认：{reason}': 'Independent replication by donor or group has not been confirmed: {reason}',
  '线粒体规则未确定：{reason}': 'Mitochondrial criteria are undetermined: {reason}',
  'spot 层级探索性分析；spot 和区域不等同于独立 donor，聚类与 marker 不证明细胞类型或因果机制。':
    'This exploratory analysis uses spots. Spots and regions are not independent donors. Clusters and markers cannot establish cell type or causal mechanisms.',
  '样本定量处理保留实际尺度和缺失；样本编号不证明生物学独立性，PCA/聚类不是验证性或因果证据。':
    'Quantitative analysis preserves the original scale and missing values. Sample IDs cannot establish biological independence. PCA and clustering provide no confirmatory or causal evidence.',
  '伪时间表示所选细胞在指定根和拟合谱系中的相对排序。 / Pseudotime orders the selected cells relative to the specified root and fitted lineage.':
    'Pseudotime orders the selected cells relative to the specified root and fitted lineage.',
  '源表数值保持原文；0、数值下溢和 NA 不互换。 / Original values, zero and NA remain distinct.':
    'The source table values are preserved. Zero, numeric underflow and NA remain distinct.',
  'spot 层级区域探索，不能作为独立供体推断或纯细胞类型证据。 / Region-enriched spot exploration is not donor inference.':
    'Exploratory regional patterns in spots cannot support independent donor inference or establish a pure cell type.',
  '外部结果按原表承接，未升级为系统重算；原 P/q、效应单位及方法范围保持。 / External values retain their original method and correction scope.':
    'External results were not recalculated. Original P and q values, effect units, methods and adjustment scope are retained.',
  '供体独立性依赖人工确认；工程计算不等于生物学验证。 / Donor independence relies on confirmed metadata.':
    'Donor independence requires manual confirmation. Computation alone cannot establish biological validity.',
  '真实样本轴保留尺度、缺失和每特征实际 n；观察关联不等于因果结论。 / Sample results retain scale, missingness and actual n; association is not causation.':
    'Sample results retain the original scale, missing values and sample size for each feature. Association does not imply causation.',
  '微生物相对丰度不代表绝对负荷或原测序深度；Observed features 受深度和过滤限制。PERMANOVA 与 PERMDISP 分别描述组间结构与离散度，不能自动认定组差异或因果。':
    'Relative microbial abundance cannot establish absolute load or original sequencing depth. Depth and filtering affect observed features. PERMANOVA and PERMDISP describe group structure and dispersion respectively. Neither alone establishes a group difference or causation.',
  '冻结对应与跨数据关联；matched observation count 不等于独立供体 n。描述性模式 P/q 为 NA。不同依赖组不证明独立，未显著不等于等效，相关边没有因果含义。':
    'Matches and cross-dataset associations are fixed. Matched observations do not count independent donors. P and q are NA in descriptive mode. Separate dependency groups do not prove independence. Nonsignificance does not establish equivalence, and correlations do not imply causation.',
  '实际序列／结构描述性提取；Cα 等权几何使用观测坐标，不代表预测质量、完整序列缺失、功能或疾病效应。不同资源对象不自动对应；B 因子不是 pLDDT。':
    'Sequence and structure features are descriptive. Equally weighted Cα geometry uses observed coordinates and cannot establish prediction quality, missing regions in a full sequence, function or disease effects. Objects from different resources require explicit matching. B factors are distinct from pLDDT.',
  '样本层探索性结果；技术重复不代表独立生物学重复。 / Exploratory sample evidence; technical runs are not independent biological replicates.':
    'These sample-level results are exploratory. Technical replicates do not count as independent biological replicates.',
  '分组来自同一表达数据，P/q 仅作探索性排序。 / Data-driven grouping is exploratory.':
    'Groups were derived from the same expression data. Use P and q values only for exploratory ranking.',
  '外部原文声明保持未系统重算；定位核对、人工核对与独立数据支持分别记录，矩阵整理不证明因果或机制。':
    'External claims were not recalculated. Source locations, manual checks and independent data support are recorded separately. Organizing the matrix cannot establish causality or a mechanism.',
  '事实预览仅显示选定行；报告导出仍读取完整固定结果表。 / Preview selection never truncates full report tables.':
    'The preview shows only selected rows. Report exports use the full saved result table.',
}
