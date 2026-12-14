import {useI18n} from '../../shared/i18n'
import ArtifactCost,{type ArtifactModel} from '../figures/ArtifactCost'
import {useResearchRead} from '../research-results/api'

type Props={
  kind:'figure'|'explanation'
  updated?:boolean
  disabled:boolean
  blocked:boolean
  pending:boolean
  generate:()=>void
  preview:()=>void
}

export default function WorkbenchGeneration({kind,updated,disabled,blocked,pending,generate,preview}:Props) {
  const {t}=useI18n()
  const plot=kind==='figure'
  const config=useResearchRead<ArtifactModel>(plot?'/api/v1/ai/plot-config':'/api/v1/ai/explanation-config',true)
  const unavailable=!!config.error||!config.valid||!config.data?.configured
  return <section className="artifact-details">
    <p>{t(plot?'生成时向外部绘图服务发送已确认的绘图数据、标题和标签。':'生成时向外部模型发送所选图、核验事实与统计解释规则。')}</p>
    {pending?<p role="status">{t('提交结果尚未核实，继续会沿用原请求和材料。')}</p>
      :config.loading?<p role="status">{t('正在核对发送资料……')}</p>
      :unavailable?<p className="warning-panel">{t('当前无法使用模型，请检查配置后重新读取。')}{' '}
        <button type="button" disabled={!config.valid} onClick={config.refresh}>{t('重新核对材料与费用')}</button></p>
      :config.data&&<ArtifactCost config={config.data} plot={plot}/>}
    <div className="analysis-actions">
      {!blocked&&<button className="button-primary" type="button" disabled={disabled||!pending&&(unavailable||config.loading)} onClick={generate}>
        {t(pending?'核实并继续原请求':plot?'生成新图':updated?'生成新版六节解释':'生成六节解释')}
      </button>}
      {!pending&&<button type="button" disabled={disabled} onClick={preview}>
        {t(plot?'预览新图外发材料':updated?'预览新版六节解释外发材料':'预览六节解释外发材料')}
      </button>}
    </div>
  </section>
}
