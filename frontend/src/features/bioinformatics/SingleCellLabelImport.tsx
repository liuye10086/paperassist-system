import {useEffect,useMemo,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import {useBioText} from './spatialHooks'
import type {CellLabelTable} from './cellLabelTable'

type Props={observations:string;onAdd:(name:string,ids:string[],source:string)=>void}

export default function SingleCellLabelImport({observations,onAdd}:Props){
 const {t}=useI18n()
 const [file,setFile]=useState<File>()
 const read=useBioText(file?observations:'')
 const [table,setTable]=useState<CellLabelTable>()
 const [invalid,setInvalid]=useState(false)
 useEffect(()=>{
  if(!file||!read.text)return
  let active=true
  async function load(input:File){
   try{
    const [{readCellLabelTable},bytes]=await Promise.all([import('./cellLabelTable'),input.arrayBuffer()])
    if(!active)return
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    setTable(readCellLabelTable(text,/\.tsv$/i.test(input.name)?'\t':',',read.text))
   }catch{if(active)setInvalid(true)}
  }
  void load(file)
  return ()=>{active=false}
 },[file,read.text])
 return <fieldset>
  <legend>{t('从表格添加候选标签')}</legend>
  <label>{t('本地标签表（CSV / TSV）')}<input type="file" accept=".csv,.tsv" onChange={event=>{
   setTable(undefined);setInvalid(false);setFile(event.target.files?.[0])
  }}/></label>
  {file&&(!observations||read.error?<p role="alert">{t('无法读取当前结果的细胞清单，请重新打开结果后重试。')}</p>
   :invalid?<p role="alert">{t('请检查 UTF-8 编码、分隔符、列名和每行列数。')}</p>
   :table?<ChooseLabel file={file.name} table={table} onAdd={onAdd}/>
   :<p role="status">{t('正在核对条码……')}</p>)}
 </fieldset>
}

function ChooseLabel({file,table,onAdd}:{file:string;table:CellLabelTable;onAdd:Props['onAdd']}){
 const {t}=useI18n()
 const {columns,rows,retained}=table
 const [barcode,setBarcode]=useState(columns.indexOf('barcode'))
 const [label,setLabel]=useState(columns.indexOf('source_cell_type'))
 const [choice,setChoice]=useState('')
 const valid=barcode>=0&&label>=0&&barcode!==label
 const options=columns.map((column,index)=><option key={column} value={index}>{column}</option>)
 const labels=useMemo(()=>{
  const counts=new Map<string,number>()
  if(valid)for(const row of rows){
   const value=row[label]
   if(value.trim())counts.set(value,(counts.get(value)??0)+1)
  }
  return Array.from(counts)
 },[rows,label,valid])
 const selected=new Set<string>(),others=new Set<string>()
 if(choice)for(const row of rows){
  if(row[label]===choice)selected.add(row[barcode])
  else if(row[label].trim())others.add(row[barcode])
 }
 const ids=Array.from(selected).filter(id=>retained.get(id))
 const conflict=ids.some(id=>others.has(id))
 const missing=Array.from(selected).filter(id=>!retained.has(id)).length
 const excluded=selected.size-ids.length-missing
 function add(){
  const source=t('本地表 {file}，条码列 {barcode}，标签列 {column}，所选值 {label}，匹配 {count} 个细胞。',
   {file,barcode:columns[barcode],column:columns[label],label:choice,count:ids.length})
  onAdd(choice,ids,source)
  setChoice('')
 }
 return <>
  <p>{t('表格仅在本机读取。请核对列名和标签，保存时会提交匹配的条码和来源说明。')}</p>
  <div className="intake-rows">
   <label>{t('条码列')}<select value={barcode} onChange={e=>{setBarcode(Number(e.target.value));setChoice('')}}>
    <option value={-1}>{t('请选择')}</option>{options}</select></label>
   <label>{t('标签列')}<select value={label} onChange={e=>{setLabel(Number(e.target.value));setChoice('')}}>
    <option value={-1}>{t('请选择')}</option>{options}</select></label>
   <label>{t('选择标签')}<select value={choice} disabled={!valid} onChange={e=>setChoice(e.target.value)}>
    <option value="">{t('请选择')}</option>{labels.map(([name,count])=><option key={name} value={name}>{name} ({count})</option>)}
   </select></label>
  </div>
  {barcode>=0&&barcode===label&&<p role="alert">{t('请分别选择条码列和标签列。')}</p>}
  {choice&&<>
   <p role="status">{t('按完整条码去重后，匹配 {count} 个，已过滤 {excluded} 个，未匹配 {missing} 个。',{count:ids.length,excluded,missing})}</p>
   {!!ids.length&&<p>{t('条码预览')} <code>{ids.slice(0,5).join(' · ')}</code></p>}
   {conflict&&<p role="alert">{t('同一条码对应多个标签，请先核对表格。')}</p>}
  </>}
  <button type="button" disabled={!ids.length||conflict} onClick={add}>{t('按所选列加入候选标签')}</button>
 </>
}
