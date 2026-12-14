import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import {useI18n} from '../../shared/i18n'

type Row = {row:number;reason:string}
type Props = {check:{population_excluded?:Row[];excluded:Row[]}}
const reasons: Record<string,string> = {
  missing_group:'分组缺失', missing_x:'横轴缺失', missing_y:'数值缺失', missing_category:'类别缺失',
  category_not_included:'不在确认纳入类别内', selected_missing:'所选字段缺失',
  group_not_selected:'未纳入该组', outside_population:'不在已确认人群内',
}

export default function ProjectionExclusions({check}:Props) {
  const {t}=useI18n()
  const count=(check.population_excluded?.length??0)+check.excluded.length
  if (!count) return null
  return <DetailDialog title={t('排除记录与来源坐标')} trigger={t('查看排除原因（{count}）',{count})}>
    <ExclusionRows check={check}/>
  </DetailDialog>
}

function ExclusionRows({check}:Props) {
  const {t}=useI18n()
  const items=check.population_excluded?.concat(check.excluded)??check.excluded
  const text=(row:Row)=>t('原始行 {row}：{reason}',{row:row.row,reason:t(reasons[row.reason]??'按已确认规则排除')})
  return <PagedList items={items} searchText={text}>{(rows,start)=>
    <ul>{rows.map((row,i)=><li key={start+i}>{text(row)}</li>)}</ul>
  }</PagedList>
}
