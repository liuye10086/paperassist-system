import {useI18n} from '../../shared/i18n'
import {cellSamplesBody,type CellSampleDraft} from './singleCellSamples'

export default function SingleCellSampleFields({rows,onChange,files}:{rows:CellSampleDraft[];onChange:(rows:CellSampleDraft[])=>void;files:{id:string;filename:string}[]}){
 const {t}=useI18n()
 const update=(index:number,key:keyof Omit<CellSampleDraft,'file_ids'>,value:string)=>onChange(rows.map((row,i)=>i===index?{...row,[key]:value}:row))
 function assign(index:number,id:string,checked:boolean){onChange(rows.map((row,i)=>({...row,file_ids:i===index&&checked?[...row.file_ids.filter(v=>v!==id),id]:row.file_ids.filter(v=>v!==id)})))}
 return <section><h4>{t('样本信息（可选）')}</h4><p>{t('同一次导入可以包含多个文库。每个文库选择自己的矩阵文件；合并时按基因 ID 对齐，细胞条码保留文库前缀。供者、物种、参考或配对未知可以留空，系统不会推断。')}</p>
 {rows.map((row,index)=><fieldset key={index}><legend>{t('文库')} {index+1}</legend>
 {([['sample_id','样本编号'],['library_id','文库编号'],['donor','供者'],['batch','批次'],['group','分组'],['species_taxon_id','物种 Taxon ID（正整数）'],['reference_id','参考标识'],['reference_version','参考版本'],['library_chemistry','建库方案'],['pair_id','配对编号']] as const).map(([key,label])=><label key={key}>{t(label)} {index+1}<input value={row[key]??''} maxLength={key==='reference_id'||key==='reference_version'||key==='library_chemistry'?200:100} inputMode={key==='species_taxon_id'?'numeric':undefined} onChange={event=>update(index,key,event.target.value)}/></label>)}
 <p>{t('文库编号使用字母、数字、点、下划线或连字符。同一样本的多个文库可以填写相同样本编号。')}</p>
 {files.map(file=><label key={file.id}><input type="checkbox" checked={row.file_ids.includes(file.id)} onChange={event=>assign(index,file.id,event.target.checked)}/>{file.filename} → {t('文库')} {index+1}</label>)}
 <button type="button" onClick={()=>onChange(rows.filter((_,i)=>i!==index))}>{t('移除文库')} {index+1}</button></fieldset>)}
 <button type="button" disabled={rows.length>=10||!files.length} onClick={()=>onChange([...rows,{sample_id:'',library_id:'library'+(rows.length+1),donor:'',batch:'',group:'',file_ids:rows.length?[]:files.map(file=>file.id)}])}>{t(rows.length?'添加文库':'填写样本信息')}</button>
 {cellSamplesBody(rows,files.map(file=>file.id))===null&&<p role="alert">{t('请填写样本和唯一文库编号，并将每个所选文件分配到一个文库；物种须为正整数，已知物种与参考必须一致，同一样本的供者和分组必须一致。')}</p>}
 </section>
}
