import DelayedStatus from '../../shared/components/DelayedStatus'
import {clusterColor,clusterIndex,UNKNOWN_CLUSTER_COLOR,EXCLUDED_SPOT_COLOR} from './clusterColors'
import {useBioRead,useBioImage} from './spatialHooks'
import {useState,type MouseEvent,type ReactNode} from 'react'
import {useI18n} from '../../shared/i18n'
import type {AnalysisNavigation} from '../projects/analysisViews'
import type {RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import {projectBase} from './api'
import {BioJson} from './BioSpatialShared'
import type {BioProcessed} from './spatialContracts'
import BioAnnotationEditor from './BioAnnotationEditor'
import {BioFigureComposer} from './BioFigureDetail'
import ModuleViews,{ModuleView} from '../../shared/components/ModuleViews'
export type SpatialPoint={barcode:string;raw_index:number;x:number|null;y:number|null;kept:boolean;exclusion:string[];cluster:string|null}
export type SpatialCoordinates={points:SpatialPoint[];total:number;coordinate_space:'fullres';images:{id:string;width:number;height:number;scale:number;download_url:string}[];spot_diameter_fullres:number|null;spatial:Record<string,unknown>}
export function BioSpatialCanvas({projectId,coordinates,children,onDraw}:{projectId:string;coordinates:SpatialCoordinates;children?:ReactNode;onDraw?:(point:[number,number])=>void}){
 const {t}=useI18n(),[selected,setSelected]=useState<SpatialPoint|null>(null),[imageId,setImageId]=useState(coordinates.images?.[0]?.id??''),[zoom,setZoom]=useState(1)
 const selectedImage=coordinates.images?.find(v=>v.id===imageId),image=useBioImage(selectedImage?.download_url?.startsWith(projectBase(projectId)+'/')?selectedImage.download_url:'')
 const points=coordinates.points.filter((v):v is SpatialPoint&{x:number;y:number}=>typeof v.x==='number'&&Number.isFinite(v.x)&&typeof v.y==='number'&&Number.isFinite(v.y))
 const width=selectedImage&&selectedImage.scale>0?selectedImage.width/selectedImage.scale:points.reduce((max,p)=>Math.max(max,p.x),1)+20,height=selectedImage&&selectedImage.scale>0?selectedImage.height/selectedImage.scale:points.reduce((max,p)=>Math.max(max,p.y),1)+20
 function draw(e:MouseEvent<SVGSVGElement>){if(!onDraw)return;const svg=e.currentTarget,matrix=svg.getScreenCTM();if(!matrix)return;const point=svg.createSVGPoint();point.x=e.clientX;point.y=e.clientY;const full=point.matrixTransform(matrix.inverse());if(Number.isFinite(full.x)&&Number.isFinite(full.y))onDraw([full.x,full.y])}
 const clusterIds=[...new Set(points.filter(p=>p.kept).map(p=>clusterIndex(p.cluster)).filter((id):id is number=>id!==null))].sort((a,b)=>a-b)
 const hasUnknown=points.some(p=>p.kept&&clusterIndex(p.cluster)===null),hasExcluded=points.some(p=>!p.kept)
 return <section className="bio-workspace"><p>{t('灰色点为排除 spot；坐标使用原始 fullres 空间。')}</p><div className="intake-actions">{coordinates.images?.length>0&&<label>{t('组织图像')}<select value={imageId} onChange={e=>setImageId(e.target.value)}>{coordinates.images.map((im,index)=><option key={im.id} value={im.id}>{t("组织图像 {number}",{number:index+1})} · {im.width} × {im.height}</option>)}</select></label>}<label>{t('预览缩放')}<input type="range" min="1" max="4" step="0.25" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/></label></div><div className="bio-spatial-scroll"><svg className="bio-spatial-canvas" role="group" aria-label={t('空间处理结果坐标')} viewBox={`0 0 ${width} ${height}`} style={{width:`${zoom*100}%`}} onClick={draw}>{image&&<image href={image} width={width} height={height}/>}<g>{points.map(p=><circle key={p.barcode} cx={p.x} cy={p.y} r={(coordinates.spot_diameter_fullres??Math.max(width/180,3))/2} fill={p.kept?clusterColor(p.cluster):EXCLUDED_SPOT_COLOR} stroke={p.barcode===selected?.barcode?'#111':'#fff'} strokeWidth={Math.max(width/1600,0.5)} role="button" tabIndex={0} aria-label={p.barcode} onClick={e=>{if(!onDraw)e.stopPropagation();setSelected(p)}} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(p)}}}><title>{p.barcode} · {p.x}, {p.y} · {clusterIndex(p.cluster)===null?t('未知 cluster'):'cluster '+p.cluster}</title></circle>)}</g>{children}</svg></div><ul className="bio-cluster-legend" aria-label={t('cluster 图例')}>{clusterIds.map(id=><li key={id}><span className="bio-cluster-swatch" style={{backgroundColor:clusterColor(String(id))}} aria-hidden="true"/><span>cluster {id}</span></li>)}{hasUnknown&&<li><span className="bio-cluster-swatch" style={{backgroundColor:UNKNOWN_CLUSTER_COLOR}} aria-hidden="true"/><span>{t('未知 cluster')}</span></li>}{hasExcluded&&<li><span className="bio-cluster-swatch" style={{backgroundColor:EXCLUDED_SPOT_COLOR}} aria-hidden="true"/><span>{t('排除 spot')}</span></li>}</ul><p>{t('坐标共 {count} 个',{count:coordinates.total})}</p>{selected&&<dl><dt>{t('原始条码')}</dt><dd>{selected.barcode}</dd><dt>{t("原始行号")}</dt><dd>{selected.raw_index}</dd><dt>{t("原始图像坐标")}</dt><dd>{selected.x}, {selected.y}</dd><dt>{t("聚类")}</dt><dd>{clusterIndex(selected.cluster)===null?t('未知 cluster'):selected.cluster}</dd><dt>{t('过滤状态')}</dt><dd>{t(selected.kept?'保留':'排除')} · {selected.exclusion.join(', ')}</dd></dl>}</section>
}
export default function BioSpatialResult({projectId,result,onNavigate,registerLeaveGuard,allowNewAnalysis=true}:{projectId:string;result:BioProcessed;onNavigate:(n:AnalysisNavigation)=>void;registerLeaveGuard?:RegisterLeaveGuard;allowNewAnalysis?:boolean}){
 const {t}=useI18n(),read=useBioRead<SpatialCoordinates>(`${projectBase(projectId)}/bio-processed-datasets/${encodeURIComponent(result.id)}/coordinates`),[editing,setEditing]=useState(false)
 return <ModuleViews lazy label={t('空间与人工注释')}>
  <ModuleView id="map" title={t('空间预览')}>
   {read.error&&<p role="alert">{t(read.error)}</p>}
   {read.value?.coordinate_space==='fullres'?<BioSpatialCanvas projectId={projectId} coordinates={read.value}/>
    :!read.error&&<DelayedStatus>{t('正在读取固定版本……')}</DelayedStatus>}
  </ModuleView>
  <ModuleView id="annotation" title={t('人工注释')}>
   {!editing?<button type="button" onClick={()=>setEditing(true)}>{t('编辑人工区域与 cluster 标签')}</button>
    :<BioAnnotationEditor projectId={projectId} result={result} coordinates={read.value??undefined} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/>}
  </ModuleView>
  <ModuleView id="source" title={t('坐标与图像')}>
   {read.value&&<section className="bio-result-block bio-result-records">
    <h3>{t('空间坐标与配套图像来源')}</h3><BioJson value={read.value.spatial}/>
   </section>}
  </ModuleView>
  {allowNewAnalysis&&<ModuleView id="plot" title={t('绘图设置')}><BioFigureComposer
   projectId={projectId} result={result} onNavigate={onNavigate} registerLeaveGuard={registerLeaveGuard}/></ModuleView>}
 </ModuleViews>
}
