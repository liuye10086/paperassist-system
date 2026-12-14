import {useI18n} from '../../shared/i18n'
type Result = Record<string, unknown>
const object = (value: unknown): Result => value && typeof value === 'object' ? value as Result : {}
const statuses: Record<string, string> = {completed: '已完成', partial: '部分完成', failed: '失败', not_computable: '不可计算', not_requested: '未请求'}
const reasons: Record<string, string> = {disabled: '未启用', resource_insufficient: '计算内存不足，当前文库未完成该模型；可缩小输入规模或在具备更多资源的运行环境中重新分析。', original_library_id_missing: '缺少原始文库标识', insufficient_cells_or_genes: '有效细胞或基因不足', insufficient_cell_populations: '缺少足够的细胞群体', insufficient_model_conditions: '不满足模型条件', tool_failed: '工具运行失败，详见运行日志', some_libraries_not_computable_or_failed: '部分文库不可计算或失败，详见逐文库结果表', no_library_completed: '没有文库完成计算'}

export default function SingleCellQcResult({summary}: {summary: Result}) {
 const {t}=useI18n()
 const algorithms = object(summary.single_cell_algorithms)
 if (!Object.keys(algorithms).length) return null
 const doublet = object(algorithms.doublet), decontx = object(algorithms.decontx)
 const number = (value: unknown) => typeof value === 'number' ? value : '—'
 const detail = (result: Result) => <>
  <p>{t('状态：{status}；完成文库：{done} / {libraries}；已计算细胞：{computed} / {cells}',{
   status:t(statuses[String(result.status)]??'未记录'),done:number(result.completed_libraries),libraries:number(result.libraries),
   computed:number(result.computed_cells),cells:number(result.input_cells),
  })}</p>
  {typeof result.reason === 'string' && result.reason && <p>{t(reasons[result.reason]??'请查看逐文库结果。')}</p>}
 </>
 return <section className="analysis-detail">
  <h3>{t('双细胞与环境 RNA 结果')}</h3>
  {algorithms.inherited_from_parent === true && <p className="warning-panel">{t('以下质量模型结果继承父分析，不是在本亚群上重新运行。')}</p>}
  <h4>{t('scDblFinder 双细胞预测')}</h4>{detail(doublet)}
  <p>{t('预测双细胞：{predicted}；实际排除：{excluded}',{predicted:number(doublet.predicted_doublets),excluded:number(doublet.excluded_cells)})}</p>
  <p>{t('预测属于模型判断。未启用排除时，预测双细胞仍保留在后续分析中。')}</p>
  <h4>{t('decontX 环境 RNA 校正')}</h4>{detail(decontx)}
  <p>{t(decontx.layer_emitted === true ? '已保存环境 RNA 校正计数；原始计数及后续分析使用的数据保持不变。' : '未生成可供后续使用的校正数据；原始计数及后续分析使用的数据保持不变。')}</p>
  <p>{t('校正是基于细胞群体的模型估计，不能替代实验验证。请在结果表中查看各文库的状态和原因。')}</p>
 </section>
}
