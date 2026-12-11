import type {Result} from './contracts'
import {DataDetails,DesignUnits} from './InsightShared'
import {useI18n} from '../../shared/i18n'

export default function SingleCellTopicSummary({result}:{result:Pick<Result,'summary'>}){
 const {t}=useI18n()
 const s=result.summary,method=s.topic_method
 if(!method)return null
 const title=({slingshot:'Slingshot 轨迹结果',genie3:'GENIE3 调控网络结果',cellchat:'CellChat 通讯结果'} as Record<string,string>)[String(method)]
 return <section><h3>{title&&t(title)}</h3>
 <p>{t('实际选择细胞：{cells} · 已知供者：{donors} · 单位：{units} · 结果：{status}',{cells:String(s.selected_cells),donors:String(s.donor_count),units:String(s.unit_count),status:String(s.status)})}</p>
 {method==='slingshot'&&<p>{t('分支数：{branches} · 未覆盖细胞：{uncovered}。拟时序是相对坐标，未覆盖值保留 NA。',{branches:String(s.lineage_count),uncovered:String(s.uncovered_cells)})}</p>}
 {method==='genie3'&&<><p>TF：{String(s.tf_count)} · 基因：{String(s.gene_count)}。完整表保留两种子权重；这些权重不是 P 值或因果。</p><DataDetails title="两种子稳定性" value={s.stability}/></>}
 {method==='cellchat'&&<><p>LR 集合：{String(s.resource_id)} · 实际选择交互：{String(s.resource_interactions)} · 可计算单位：{String(s.computable_units)}。小规模文献演示集合不代表全库；细胞置换 P 与供者 P 分列保存。</p><DesignUnits value={s.actual_units} cell/></>}
 </section>
}
