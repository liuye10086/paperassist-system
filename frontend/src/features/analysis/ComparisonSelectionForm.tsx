import {useI18n} from '../../shared/i18n'
import GroupChoices from './GroupChoices'
import PairedColumns from './PairedColumns'
import type {ComparisonSelection} from './analysisSelection'
import AnalysisColumnField, {type AnalysisField} from './AnalysisColumnField'
import type {PreparedDatasetAnalysisSource} from './datasetSource'

export default function ComparisonSelectionForm({value,onChange,fields=[],disabled=false,projectId,source}:{value:ComparisonSelection;onChange:(v:ComparisonSelection)=>void;fields?:AnalysisField[];disabled?:boolean;projectId:string;source:PreparedDatasetAnalysisSource}) {
 const {t} = useI18n()
 const paired = value.design === 'paired'
 function column(role:'numeric_column'|'group_column',label:string) {
   return <AnalysisColumnField label={label} fields={fields} value={value[role]} disabled={disabled}
     numeric={role === 'numeric_column'}
     onChange={(next,unit) => onChange({...value,[role]:next,
       ...(role === 'group_column' ? {groups:[]} : {}),
       ...(fields.length && role === 'numeric_column' ? {unit} : {}),
     })}/>
 }
 const distribution = value.method === 'wilcoxon' ? 'symmetric_differences'
   : value.method === 'mann_whitney_u' || value.method === 'kruskal_wallis' ? 'rank' : 'normal'
 const distributionLabels={unknown:'尚不确定',normal:paired?'差值近似正态':'各组结局近似正态',symmetric_differences:'非零差值分布对称',rank:'秩方法前提已核对'}
 return <div className="analysis-field-grid">
 {paired ? <PairedColumns projectId={projectId} source={source} fields={fields}
   value={value} disabled={disabled} onChange={onChange}/> : <>{column('numeric_column','结局数值列')}{column('group_column','分组列')}
 {value.group_column && <fieldset disabled={disabled}>
   <legend>{t('参与组（按选择顺序冻结）')}</legend>
   <GroupChoices key={value.group_column} binding={{projectId,source}} column={value.group_column}
     groups={value.groups} onChange={groups=>onChange({...value,groups})}
     disabled={disabled} limit={value.design==='multiple'?6:2}/>
 </fieldset>}
 <p className="muted">{t(value.design==='multiple'?'选择 3–6 个参与组；最多 10,000 条纳入记录。':'选择恰好两个参与组；差值或效应按第一组对第二组定向。')}</p><p className="muted">{t('仅纳入已选组；未选组和缺失行将说明排除原因。')}</p></>}
 <label>{t('测量单位')}<input value={value.unit} maxLength={80} disabled={disabled} onChange={e=>onChange({...value,unit:e.target.value})}/></label><p className="muted">{t(paired?'两个测量须为同一结局且单位一致；程序不转换单位。':'声明单位须与整理单位一致；程序不转换单位。')}</p>
 <label><input type="checkbox" checked={value.assumptions.independent_units} disabled={disabled} onChange={e=>onChange({...value,assumptions:{...value.assumptions,independent_units:e.target.checked}})}/>{t(paired?'不同配对之间的观察单位相互独立':'各行观察单位相互独立')}</label>
 <label>{t('分布前提')}<select value={value.assumptions.distribution} disabled={disabled} onChange={e=>onChange({...value,assumptions:{...value.assumptions,distribution:e.target.value as ComparisonSelection['assumptions']['distribution']}})}>{Object.entries(distributionLabels).map(([key,label])=><option key={key} value={key} disabled={key !== 'unknown' && key !== distribution}>{t(label)}</option>)}</select></label>
 <label><input type="checkbox" checked={value.assumptions.inference_confirmed} disabled={disabled} onChange={e=>onChange({...value,assumptions:{...value.assumptions,inference_confirmed:e.target.checked}})}/>{t('我已核对研究设计与所选比较方法的前提')}</label>
 {value.design==='multiple'&&<label>{t('事先声明的比较族')}<select value={value.posthoc} disabled={disabled} onChange={e=>onChange({...value,posthoc:e.target.value as ComparisonSelection['posthoc']})}><option value="none">{t('仅总体检验')}</option><option value="all_pairs_holm">{t('全部组对＋Holm 校正')}</option></select></label>}
 <p className="muted">{t('方法依据研究设计和前提确认；不按 P 值选择，也不自动按正态检验切换。')}</p><p className="muted">{t('两组或配对固定双侧、α = 0.05；多组为总体上尾检验。均值区间为普通 95% 区间。')}</p><p className="muted">{t('至少每组 3 条记录或 3 个完整对；Kruskal–Wallis 至少每组 5 条。')}</p>
 </div>
}
