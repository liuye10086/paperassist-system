import ActionToast from '../../shared/components/ActionToast'
import './bioResults.css'
import {useState} from 'react'
import DetailDialog from '../../shared/components/DetailDialog'
import PagedList from '../../shared/components/PagedList'
import ReadableDetails from '../../shared/components/ReadableDetails'
import {useI18n} from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import {projectBase} from './api'
import type {RawBioSource,SpatialMember} from './spatialContracts'
import {useBioImage} from './spatialHooks'
import {figureName,isTechnicalResultFile,resultFileName} from './bioPresentation'
export function BioSource({source}:{source:RawBioSource}){
 const {t}=useI18n()
 const analysis=source.parser_version.startsWith('single_cell')?'单细胞表达数据':source.parser_version.startsWith('tabular_assay')?'样本定量数据':'空间表达数据'
 return <dl className="bio-source"><dt>{t('分析输入')}</dt><dd>{t(analysis)} · {t('{count} 个来源文件',{count:source.source_file_ids.length})}</dd></dl>
}
export function BioWriteStatus({writer}:{writer:{error:string;unknown:boolean;busy:boolean;lookup:()=>Promise<void>}}){const {t}=useI18n();return <>{writer.error&&(!writer.unknown ? <ActionToast tone="error">{t(writer.error)}</ActionToast> : <p role="alert" className="error-panel">{t(writer.error)}</p>)}{writer.busy&&<p role="status">{t('正在保存或核对原请求……')}</p>}{writer.unknown&&<button type="button" disabled={writer.busy} onClick={()=>void writer.lookup()}>{t('按原请求身份核对')}</button>}</>}
export function BioSpatialMembers({projectId,members,jsonMemberKey}:{projectId:string;members:SpatialMember[];jsonMemberKey?:string}){
 const {t}=useI18n()
 const hasPdf=members.some(member=>member.format.toLowerCase()==='pdf')
 const files=members.filter(m=>(m.key===jsonMemberKey&&m.format==='json'||!isTechnicalResultFile(m.key,m.format))&&m.format.toLowerCase()!=='pdf'&&
  (!hasPdf||m.format.toLowerCase()!=='zip')&&m.download_url?.startsWith(projectBase(projectId)+'/'))
 return <PagedList items={files} pageSize={12} searchText={member=>resultFileName(member,t)}>{page=><ul className="bio-member-list">{page.map(m=>{
  const name=resultFileName(m,t)
  return <li key={m.id}><ProjectDownloadLink href={m.download_url} filename={name}>{name}</ProjectDownloadLink></li>
 })}{!files.length&&<li>{t('暂无已发布成员')}</li>}</ul>}</PagedList>
}
export function BioJson({value}:{value:unknown}){return <ReadableDetails value={value} readerView/>}
function ZoomFigure({image,title}:{image:string;title:string}){
 const {t}=useI18n()
 const [full,setFull]=useState(false)
 return <div className="bio-zoom">
  <button type="button" aria-pressed={full} onClick={()=>setFull(!full)}>{t(full?'适应窗口':'查看原始尺寸')}</button>
  <div className="bio-zoom-canvas" tabIndex={0}>
   <img className={full?'bio-full-size':undefined} src={image} alt={title}/>
  </div>
 </div>
}

export function BioMemberImage({projectId,member,label}:{projectId:string;member:SpatialMember;label?:string}){
 const {t}=useI18n()
 const url=member.download_url?.startsWith(projectBase(projectId)+'/')&&member.format==='png'?member.download_url:''
 const image=useBioImage(url)
 if(!image)return null
 const title=label??figureName(member.key,t)
 return <div className="bio-preview">
  <DetailDialog title={title} className="bio-preview-layer" trigger={<>
   <img className="bio-coordinate-preview" src={image} alt={title}/>
   <span>{t('放大查看')}</span>
  </>}>
   <ZoomFigure image={image} title={title}/>
  </DetailDialog>
 </div>
}
