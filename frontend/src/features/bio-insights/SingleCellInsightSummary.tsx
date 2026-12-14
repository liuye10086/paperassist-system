import {useI18n} from '../../shared/i18n'
import {DesignUnits} from './InsightShared'
import type {Result} from './contracts'
import {displayRaw} from './state'
import {isCellComparison,isCellComposition} from './singleCellComparison'

const inferenceLabels=new Map([
 ['completed','已完成'],['ok','已完成'],['failed','执行失败'],['not_computable','无法计算'],
 ['not_requested','仅描述，未做推断'],['descriptive','仅描述，未做推断'],
 ['design_rank_deficient','设计矩阵不满秩'],['no_residual_degrees_of_freedom','没有剩余的残差自由度'],
 ['no_testable_variation','细胞比例没有可检验的变异'],['no_residual_variation','没有残差变异'],
 ['propeller_failed','Propeller 模型运行失败'],['donor_missing','缺少供者信息'],
])

export default function SingleCellInsightSummary({result}:{result:Result}){
 const{t}=useI18n(),config=result.methods.config as Record<string,unknown>|undefined,composition=isCellComposition(result)
 if(!isCellComparison(result))return null
 const descriptive=composition&&config?.mode==='descriptive'
 const singleCondition=descriptive&&typeof config.numerator==='string'&&config.numerator.length>0&&config.numerator===config.denominator
 const status=String(result.summary.inference_status??'').trim()
 const reason=String(result.summary.inference_reason??'').trim()
 function inferenceLabel(code:string){
  const label=inferenceLabels.get(code)
  return label?t(label):code
 }
 return <section><h3>{t(composition?'供者组成与推断边界':'同类型供者比较与推断边界')}</h3>
 {composition&&<>
  <p>{t(descriptive?'供者组成仅描述；不生成 P 值。':'组成推断以真实供者为统计单位，最低重复数不保证统计功效。')}</p>
  {singleCondition&&<p>{t('单条件组成描述；相同条件只计数一次，不计算组间差值、比值或 P 值。')}</p>}
  <p>{t('分母细胞 n = {cells} · donor × condition 单元数 = {units}',{cells:displayRaw(result.summary.total_cells),units:displayRaw(result.summary.unit_count)})}</p>
  <p>{t('分母包括其他已分配标签、未知、不确定、冲突和未标注的细胞，详见细胞组成计数表。')}</p>
  <p>{t('标签身份人工确认')} · {t(result.summary.labels_confirmed===true?'已确认':'尚未确认')}</p>
  <p>{t('实际推断状态')} · {inferenceLabel(status)||t('未提供')}{reason&&' · '+inferenceLabel(reason)}</p>
 </>}
 <DesignUnits value={result.summary.actual_units??result.methods.actual_units} cell singleCondition={singleCondition}/>
 {composition&&result.inference_scope==='donor_inference'&&<p>{t('差值为分子组减参照组。相对比例的变化不能证明绝对丰度变化或因果关系。')}</p>}
 <p>{t('细胞数和技术文库数不会增加独立供者 n；缺少供者或设计条件时不能据此宣称群体差异。')}</p></section>
}
