import type {AnalysisSelection} from './analysisSelection'

type Method = 'descriptive' | Exclude<AnalysisSelection,{task_type:'descriptive_boxplot'}>['method']

function goal(key:string, label:string, action:string, methods:Method[]) {
  return {key, id:'customer.analysis.excel_statistics.'+key, label, action, methods}
}

// Customer scope, assigned-analyst entry and the method picker share the same IDs.
export const excelGoals = [
  goal('descriptive','描述统计','配置描述统计',['descriptive']),
  goal('comparison','组间比较','配置组间比较',['welch_t','mann_whitney_u','welch_anova','kruskal_wallis']),
  goal('paired','配对分析','配置配对分析',['paired_t','wilcoxon']),
  goal('correlation','相关性分析','配置相关性分析',['pearson','spearman']),
  goal('regression','回归分析','配置回归分析',['ols','logistic']),
  goal('roc','ROC 分析','配置 ROC 分析',['roc_auc']),
  goal('survival','生存分析','配置生存分析',['kaplan_meier']),
]
export type ExcelGoal = typeof excelGoals[number]

export function selectionMethod(value:AnalysisSelection):Method {
  return value.task_type === 'descriptive_boxplot' ? 'descriptive' : value.method
}
