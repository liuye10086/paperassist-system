import DelayedStatus from '../../shared/components/DelayedStatus'
import { useI18n } from '../../shared/i18n'
import { parseStatusLabels, type ProjectFile } from '../files/fileLibraryApi'
import type { ResourceNavigation } from './resourceViews'

export default function UploadQuality({ files, loading, error, onReload, onNavigate, analysisOnly = false }: {
  files: ProjectFile[]; loading: boolean; error: string; onReload: () => void
  onNavigate: (next: ResourceNavigation) => void
  analysisOnly?: boolean
}) {
  const { t } = useI18n()
  const tables = files.filter(file => file.file_type === 'xlsx')
  const bioFiles = files.filter(file => ['bio_bundle','bio_component'].includes(file.file_type))
  return <section className="upload-quality" aria-label={t('质量控制')} aria-busy={loading}>
    <header className="upload-quality-heading"><div><h2>{t('质量控制')}</h2>
      {!analysisOnly && <p>{t('选择已上传材料，检查数据并查看已有结果，再进入第 3 步选择分析需求。')}</p>}</div>
      <button type="button" disabled={loading} onClick={onReload}>{t(analysisOnly ? '刷新' : '重新读取材料')}</button></header>
    {error ? <p role="alert">{t(error)}</p> : loading && !tables.length && !bioFiles.length
      ? <DelayedStatus>{t('正在核对材料状态……')}</DelayedStatus> : <>
      {bioFiles.length > 0 && <article className="upload-quality-card"><div><h3>{t('组学与生信数据')}</h3>
        {!analysisOnly && <p>{t('核对导入数据、确认质控设置，或查看已有质控结果。')}</p>}</div>
        <button type="button" disabled={loading} onClick={() => onNavigate({view:'quality',fileId:'',bio:{view:'bio-datasets',fileId:''}})}>{t('进入生信质量控制')}</button></article>}
      {tables.map(file => <article className="upload-quality-card" key={file.id}><div><h3>{file.filename}</h3>
        <p>{t(parseStatusLabels[file.parse_status])}{!analysisOnly && ' · ' + t('结构核对、数据整理与质量处理')}</p></div>
        {file.parse_status === 'failed'
          ? <button type="button" disabled={loading} onClick={() => onNavigate({view:'detail',fileId:file.id})}
              aria-label={t('查看 {name} 的解析失败原因',{name:file.filename})}>{t('查看失败原因')}</button>
          : <button type="button" disabled={loading || file.parse_status !== 'parsed'} onClick={() => onNavigate({view:'quality',fileId:file.id})}
              aria-label={t('检查表格 {name}',{name:file.filename})}>{t(file.parse_status === 'parsed' ? '检查表格数据' : '等待解析完成')}</button>}
      </article>)}
      {!tables.length && !bioFiles.length && <div className="upload-quality-empty">
        <p>{t(analysisOnly ? '客户资料中暂无可用于质控的表格或组学数据。' : files.length
          ? '当前材料没有可进行数据质控的表格或组学数据。报告和图片可在文件详情核对解析内容。'
          : '先上传表格或组学数据，再进行质量控制。')}</p>
        {!analysisOnly && <button type="button" onClick={() => onNavigate({view:files.length?'list':'upload',fileId:''})}>{t(files.length?'已上传文件':'上传文件')}</button>}
      </div>}
    </>}
  </section>
}
