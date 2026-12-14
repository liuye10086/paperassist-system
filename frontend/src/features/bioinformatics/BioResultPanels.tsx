import {useState} from 'react'
import {useI18n} from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import NativeDeliveryArtifact,{type NativeDeliveryTarget} from '../analyst/NativeDeliveryArtifact'
import type {AnalysisNavigation} from '../projects/analysisViews'
import type {TabularProcessed} from './tabularContracts'
import {BioMemberImage,BioSpatialMembers} from './BioSpatialShared'
import {orderMarkerPngMembers} from './markerFigureOrder'
import {projectBase} from './api'
import type {BioFigure,BioProcessed,SpatialMember} from './spatialContracts'
import {figureConfigName,isTechnicalResultFile,resultFileName,stepLabels} from './bioPresentation'
const stepStatuses={
 completed:{label:'已完成',tone:'success'},partial:{label:'部分完成',tone:'warning'},failed:{label:'失败',tone:'error'},
 not_computable:{label:'不可计算',tone:'warning'},not_requested:{label:'未请求',tone:'neutral'},
}
const stepReasons:Record<string,string>={
 single_cluster:'仅有一个聚类，无法进行组间比较',independent_donor_design_not_confirmed:'尚未确认独立供体设计',
 insufficient_complete_nonconstant_features_or_samples:'可用样本或完整的非恒定特征数量不足',
 insufficient_complete_features:'完整特征数量不足',insufficient_samples:'可用样本数量不足',
 inherited_parent_qc:'沿用原分析的质控结果',explicit_parent_cell_selection:'仅纳入选中的细胞，沿用原分析的基因筛选结果',
 cell_sample_donor_mapping_incomplete:'细胞与样本、供者的对应关系不完整',sample_donor_assignment_conflict:'同一样本的供者或分组不一致',
 disabled:'未启用',qc_candidate_only:'当前仅进行质控',batch_values_missing:'缺少完整批次信息',
 batch_group_completely_confounded:'批次与研究组完全混杂，未应用整合',group_missing_confounding_unassessed:'研究组信息不完整，无法排除混杂',
 covariate_missing_or_nonfinite:'协变量存在缺失或无效数值',covariate_design_rank_deficient:'协变量共线或剩余自由度不足',
}

export function BioResultSteps({steps}:{steps:BioProcessed['steps']}){
 const {t}=useI18n()
 return <section className="bio-result-block">
  <h3>{t('实际步骤状态和缺口')}</h3>
  <div className="bio-table-scroll bio-check-table bio-step-table" tabIndex={0}><table aria-label={t('实际步骤状态和缺口')}>
   <thead><tr>{['处理步骤','状态','说明'].map(label=><th key={label} scope="col">{t(label)}</th>)}</tr></thead>
   <tbody>{steps.map(step=>{
    const {label,tone}=stepStatuses[step.status]
    return <tr key={step.key}><th scope="row">{t(stepLabels[step.key]??'其他处理步骤')}</th>
     <td><span className="status-badge" data-tone={tone}>{t(label)}</span></td>
     <td>{step.reason?t(stepReasons[step.reason]??(step.status==='not_computable'?'条件不足，未执行':'请结合处理状态核对')):'—'}</td></tr>
   })}</tbody>
  </table></div>
 </section>
}

export function BioResultFigures({projectId,figures,onNavigate,showFiles}:{projectId:string;figures:(BioFigure|TabularProcessed['figures'][number])[];onNavigate:(n:AnalysisNavigation)=>void;showFiles?:boolean}){
 const {t,locale}=useI18n(),[selected,setSelected]=useState(''),[memberId,setMemberId]=useState('')
 const figure=figures.find(f=>f.id===selected)??figures[0]
 if(!figure)return <p className="bio-result-note">{t('当前板块暂无可预览的图。')}</p>
 const images=orderMarkerPngMembers(figure.members.filter(m=>m.format==='png'))
 const image=images.find(m=>m.id===memberId)??images[0]
 return <section className="bio-result-block">
  <div className="bio-result-toolbar">
   <label>{t('图表')}<select value={figure.id} onChange={e=>{setSelected(e.target.value);setMemberId('')}}>
    {figures.map(f=><option key={f.id} value={f.id}>{figureConfigName(f.config,t)}{'task' in f&&f.task?.updated_at&&' · '+new Date(f.task.updated_at).toLocaleString(locale)}</option>)}
   </select></label>
   {images.length>1&&<label>{t('图版')}<select value={image.id} onChange={e=>setMemberId(e.target.value)}>
    {images.map((m,index)=><option key={m.id} value={m.id}>{t('第 {page} / {pages} 页',{page:index+1,pages:images.length})}</option>)}
   </select></label>}
   <button type="button" onClick={()=>onNavigate({view:'bio-figure',fileId:'',figureId:figure.id})}>{t('打开固定单图版本')}</button>
  </div>
  {showFiles&&figure.members.length>0&&<BioSpatialMembers projectId={projectId} members={figure.members}/>}
  {image&&<div className="bio-result-image"><BioMemberImage key={image.id} projectId={projectId} member={image} label={figureConfigName(figure.config,t)}/></div>}
 </section>
}

const downloadsPerPage=10
export function BioResultDownloads({projectId,members,singleCell,processedId,deliveryTarget,figureKind}:{
 projectId:string;members:SpatialMember[];singleCell?:boolean;processedId?:string;deliveryTarget?:NativeDeliveryTarget;figureKind?:string
}){
 const {t,locale}=useI18n(),[format,setFormat]=useState(''),[page,setPage]=useState(1)
 const hasPdf=members.some(member=>member.format.toLowerCase()==='pdf')
 const downloadable=members.filter(member=>!isTechnicalResultFile(member.key,member.format)&&!['pdf',...(hasPdf?['zip']:[])].includes(member.format.toLowerCase())&&member.download_url.startsWith(projectBase(projectId)+'/'))
 const formats=[...new Set(downloadable.map(member=>member.format))].sort()
 const files=format?downloadable.filter(member=>member.format===format):downloadable
 const pages=Math.max(1,Math.ceil(files.length/downloadsPerPage))
 const size=new Intl.NumberFormat(locale,{maximumFractionDigits:1})
 return downloadable.length?<section className="bio-result-block">
  <div className="bio-result-toolbar">
   <label>{t('文件格式')}<select value={format} onChange={e=>{setFormat(e.target.value);setPage(1)}}>
    <option value="">{t('全部类型')}</option>
    {formats.map(item=><option key={item} value={item}>{item.toUpperCase()}</option>)}
   </select></label>
  </div>
  <div className="bio-table-scroll bio-result-data"><table aria-label={t('结果文件')}>
   <thead><tr>{['文件名','文件格式','文件大小','操作'].map(label=><th key={label} scope="col">{t(label)}</th>)}</tr></thead>
   <tbody>{files.slice((page-1)*downloadsPerPage,page*downloadsPerPage).map(member=>{
    const filename=resultFileName(member,t,figureKind)
    const amount=member.size_bytes
    const amountLabel=amount>=1024**2?size.format(amount/1024**2)+' MB':amount>=1024?size.format(amount/1024)+' KB':size.format(amount)+' B'
    return <tr key={member.id}><th scope="row">{filename}</th><td>{member.format.toUpperCase()}</td><td>{amountLabel}</td>
     <td><div className="bio-result-file-actions">
      <ProjectDownloadLink href={member.download_url} filename={filename} ariaLabel={t('下载 {name}',{name:filename})}>{t('下载')}</ProjectDownloadLink>
      {singleCell&&processedId&&member.format==='png'&&member.role==='figure_png'&&<NativeDeliveryArtifact {...{projectId,deliveryTarget}}
       source={{kind:'single_cell_png',version_id:processedId,member_id:member.id}} name={filename}/>}
     </div></td></tr>
   })}</tbody>
  </table></div>
  <nav className="analysis-pagination" aria-label={t('结果文件分页')}>
   <button type="button" disabled={page===1} onClick={()=>setPage(value=>value-1)}>{t('上一页')}</button>
   <span>{t('第 {page} / {pages} 页',{page,pages})}</span>
   <button type="button" disabled={page>=pages} onClick={()=>setPage(value=>value+1)}>{t('下一页')}</button>
  </nav>
 </section>:<p className="bio-result-note">{t('暂无已发布成员')}</p>
}
