import {useI18n} from '../../shared/i18n'
import {tabularLabel} from '../bioinformatics/tabularLabels'

export default function BulkEnrichmentSource({namespace,reference_version,species_taxon_id}:{
  namespace?:string|null;reference_version?:string|null;species_taxon_id?:number|null
}) {
  const {t}=useI18n()
  const unknown=!namespace||namespace.trim().toLowerCase()==='unknown'
  return <>
    <dl>
      <dt>{t('来源命名空间')}</dt><dd>{namespace?tabularLabel(namespace,t):t('未登记')}</dd>
      <dt>{t('来源参考版本')}</dt><dd>{reference_version?tabularLabel(reference_version,t):t('未登记')}</dd>
      <dt>{t('来源物种 taxonomy ID')}</dt><dd>{species_taxon_id??t('未登记')}</dd>
    </dl>
    <p className={unknown?'warning-panel':'muted'}>{t(unknown
      ?'若要运行 ORA 或 GSEA，请返回矩阵导入，按原始资料填写真实的 ID 命名空间，再生成固定差异结果。'
      :'ORA 和 GSEA 使用同一物种的已发布本地基因集。命名空间不同时请选择方向匹配的固定 ID 映射。')}</p>
  </>
}
