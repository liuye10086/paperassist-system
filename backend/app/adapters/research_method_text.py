"""Versioned, pure presentation of fixed B04 methods; never changes evidence.

This module is bundled with report rebuilds, so keep it standard-library only.
Body text selects the applicable scientific fields explicitly. Full settings,
unknown fields and bulk identities remain in the unchanged evidence/sidecars.
"""
import hashlib
import json
import re

METHOD_PRESENTATION_VERSION = 'bio_insight_readable_v1'
KINDS = {'integration', 'comparison', 'ora', 'gsea_prerank', 'candidate', 'figure', 'result_import'}
BULK_IDENTITIES = {'observation_keys', 'excluded_observations', 'feature_ids',
                   'background_gene_ids', 'foreground_gene_ids', 'excluded_donors','sample_keys','excluded_samples'}
READER_INTERNAL_FIELDS = {'id', 'schema_version', 'workflow_version', 'engine_version',
    'renderer_version', 'parser_version', 'code_digest', 'environment_digest', 'software_versions',
    'tool_versions', 'tool_version', 'version', 'revision', 'reference_version',
    'source_id', 'source_ids', 'file_id', 'task_id', 'run_id', 'member_id', 'member_key',
    'primary_result_source_id', 'input_identity', 'row_key', 'provenance'}

# Presentation labels only. The frozen parameters and raw result tables are not
# rewritten, so scientific values and the full reproduction record stay intact.
READER_LABELS = {
    'row_count':('结果行数','Result rows'), 'feature_count':('特征总数','Features'),
    'contrast_count':('比较数','Contrasts'), 'observation_level':('观察层级','Observation level'),
    'sample_exclusions':('分析排除样本数','Samples excluded from analysis'),
    'feature_exclusions':('分析排除特征数','Features excluded from analysis'),
    'not_computable_rows':('未得到有效统计量的行数','Rows without computable statistics'),
    'data_driven_grouping':('是否由数据推导分组','Data-derived grouping'),
    'tested_universe_complete':('检验集合是否完整','Complete test set'),
    'samples':('样本','samples'),
    'raw_observations':('原始观测数','Original observations'),
    'retained_observations':('保留观测数','Retained observations'),
    'excluded_observations':('排除观测数','Excluded observations'),
    'raw_features':('原始特征数','Original features'),'retained_features':('保留特征数','Retained features'),
    'excluded_features':('排除特征数','Excluded features'),'clusters':('探索性分群数','Exploratory clusters'),
    'hvg':('高变特征数','Highly variable features'),'hvg_count':('高变特征数','Highly variable features'),
    'pca_components':('主成分数','Principal components'),'nnz':('非零表达值数量','Nonzero expression values'),
    'target_sum':('每个观测的标准化总量','Normalization total per observation'),
    'seed':('随机种子','Random seed'),'resolution':('聚类分辨率','Clustering resolution'),
    'neighbors':('邻居数量','Number of neighbors'),'min_counts':('最低总计数','Minimum total counts'),
    'max_counts':('最高总计数','Maximum total counts'),'min_genes':('最少检测基因数','Minimum detected genes'),
    'min_gene_spots':('最少表达空间点数','Minimum expressing spots'),'min_spots':('最少保留空间点数','Minimum retained spots'),
    'max_mt_fraction':('线粒体表达比例上限','Maximum mitochondrial fraction'),
    'in_tissue_only':('仅保留组织内空间点','Keep only spots inside tissue'),
    'mt_rule':('线粒体基因识别规则','Mitochondrial gene identification'),
    'confirmed':('已确认','Confirmed'),'kind':('类型','Type'),'prefix':('基因名称前缀','Gene name prefix'),
    'feature_ids':('基因列表','Gene list'),'exclude_barcodes':('手动排除观测列表','Manually excluded observations'),
    'groups':('分组','Group'),'label':('名称','Name'),
    'selected_samples':('选定样本数','Selected sample count'),'z_score':('逐特征标准化','Standardization'),
    'marker_top_n':('每群展示的候选标志基因数','Displayed marker candidates per cluster'),
    'tested_genes':('参与检验的基因数','Tested genes'),'correction':('多重检验校正','Multiple-testing correction'),
    'BH_per_cluster_all_filtered_genes':('每群对全部过滤后基因进行 Benjamini–Hochberg 校正','Benjamini–Hochberg correction over all filtered genes within each cluster'),
    'BH_predeclared_tests_NA_internal_one':('在预先定义的检验范围内进行 Benjamini–Hochberg 校正；无法计算的检验按保守值纳入校正，结果仍标为缺失','Benjamini–Hochberg correction over the predefined tests; non-computable tests use a conservative value for correction and remain missing in the results'),
    'two_sided_rank_sum_normal_tie_corrected':('双侧秩和检验，采用正态近似并校正并列秩','Two-sided rank-sum test with a normal approximation and tie correction'),
    'output_language':('图内语言','Figure language'),'zh-CN':('中文','Chinese'),'en':('英文','English'),
    'spot':('空间点','Spatial spot'),'cell':('细胞','Cell'),'sample':('样本','Sample'),
    'spots':('空间点','Spots'),'cells':('细胞','Cells'),'features':('特征','Features'),
    'dataset':('整个数据集','Dataset'),'region':('区域','Region'),'unknown':('未明确','Unknown'),
    'verified':('已核对','Verified'),'unverified':('未核对','Unverified'),'missing':('缺失','Missing'),
    'exploratory':('探索性','Exploratory'),'descriptive':('描述性','Descriptive'),
    'supported':('有证据支持','Supported'),'unresolved':('待核对','Unresolved'),
    'system_candidate':('系统候选','System candidate'),'user_text':('用户整理','User-authored'),
    'public_reanalysis':('公开数据重分析','Public-data reanalysis'),'external_result':('外部结果','External result'),
    'literature':('文献','Literature'),'pending':('待审核','Pending review'),
    'exclude':('不采用','Excluded'),'needs_evidence':('需补充证据','Additional evidence needed'),
}


CELL_PARAMETER_LABELS = {
    'min_gene_spots': ('每个基因的最少检出细胞数', 'Minimum cells expressing each gene'),
    'min_spots': ('每个基因的最少检出细胞数（原始设置）', 'Minimum cells expressing each gene (configured)'),
    'in_tissue_only': ('组织位置筛选（单细胞不适用）', 'Tissue-position filter (not applicable to single cells)'),
    'target_sum': ('每个细胞的标准化总量', 'Normalization total per cell'),
    'cell_labels': ('细胞标签', 'Cell labels'), 'doublet': ('双细胞检测', 'Doublet detection'),
    'enabled': ('启用', 'Enabled'), 'exclude_predicted': ('排除预测双细胞', 'Exclude predicted doublets'),
    'expected_rate': ('预期双细胞比例', 'Expected doublet rate'), 'decontx': ('decontX 去污染', 'decontX decontamination'),
    'harmony': ('Harmony 批次整合', 'Harmony batch integration'), 'lambda': ('岭回归惩罚系数 λ', 'Ridge penalty λ'),
    'theta': ('多样性惩罚系数 θ', 'Diversity penalty θ'), 'max_iter': ('最大迭代次数', 'Maximum iterations'),
    'batch_key': ('批次字段', 'Batch field'), 'hvg_batch_key': ('高变基因筛选的批次字段', 'Batch field for highly variable gene selection'),
    'technical_covariates': ('技术协变量', 'Technical covariates'), 'columns': ('技术协变量列', 'Technical covariate columns'),
    'library_qc_overrides': ('分文库质控设置', 'Library-specific QC settings'), 'library_id': ('文库标识', 'Library ID'),
    'donor_design_confirmed': ('已确认供者设计', 'Donor design confirmed'), 'independence_basis': ('独立性依据', 'Basis for independence'),
    'exploration_allowed': ('允许探索性分析', 'Exploratory analysis allowed'), 'statistical_unit': ('统计单位', 'Statistical unit'),
}
OBSERVATION_PARAMETER_LABELS = {
    'min_gene_spots': ('每个基因的最少检出观测数', 'Minimum observations expressing each gene'),
    'min_spots': ('每个基因的最少检出观测数（原始设置）', 'Minimum observations expressing each gene (configured)'),
    'in_tissue_only': ('组织位置筛选设置', 'Tissue-position filter setting'),
}
_BATCH_FIELDS = {'batch': ('批次', 'Batch'), 'library_id': ('文库标识', 'Library ID')}
_COVARIATES = {'log1p_total_counts': ('总计数的 log1p 值', 'Log1p total counts'), 'mt_fraction': ('线粒体表达比例', 'Mitochondrial fraction')}
_CELL_ENUMS = {
    'batch_key': _BATCH_FIELDS, 'hvg_batch_key': _BATCH_FIELDS, 'columns': _COVARIATES, 'technical_covariates': _COVARIATES,
    'statistical_unit': {'donor': ('供者', 'Donor')},
    'kind': {'unknown': READER_LABELS['unknown'], 'prefix': READER_LABELS['prefix'], 'feature_ids': READER_LABELS['feature_ids']},
    'correction': {'BH_per_cluster_all_filtered_genes': READER_LABELS['BH_per_cluster_all_filtered_genes']},
}


def reader_label(value, language, *, observation_level=None):
    text='' if value is None else str(value)
    if observation_level=='cell' and text in CELL_PARAMETER_LABELS:
        return CELL_PARAMETER_LABELS[text][language=='en']
    if observation_level not in (None, 'spot', 'cell') and text in OBSERVATION_PARAMETER_LABELS:
        return OBSERVATION_PARAMETER_LABELS[text][language=='en']
    labels=READER_LABELS.get(text)
    return labels[language=='en'] if labels else text.replace('_',' ')


def _processed_identity(ref):
    if ref.get('source_kind') == 'bio_processed_dataset_version':
        digest = ref.get('source_sha256') or ref.get('sha256')
        if ref.get('source_id') and digest:
            return ref['source_kind'], ref['source_id'], digest
    return None


def reader_observation_levels(finding):
    """Index scientific units by immutable source identity, including wrapped reader reports."""
    evidence = {}
    assay_levels = {'single_cell': 'cell', 'visium': 'spot', 'bulk_rna_counts': 'sample', 'normalized_expression': 'sample',
                    'proteomics': 'sample', 'metabolomics': 'sample', 'microbiome': 'sample'}
    count_units = {'cells':'cell', 'spots':'spot', 'samples':'sample'}

    def collect(container):
        # Some historical Visium contexts retained the native count facts but not
        # assay metadata. Only checked observation counts can supply the missing unit.
        for fact in container.get('facts', []):
            identity = _processed_identity(fact)
            if (identity is not None and fact.get('verification_status') == 'verified'
                    and fact.get('origin') in ('system_computed', 'public_reanalysis')
                    and (fact.get('locator') or {}).get('field_path') in
                    ('summary.raw_observations','summary.retained_observations','summary.excluded_observations')):
                unit = count_units.get(fact.get('unit'))
                level = fact.get('observation_level')
                if unit is not None and level in count_units.values():
                    evidence.setdefault(identity, set()).update((unit, level))
        for source in container.get('sources', []):
            data = source.get('content')
            if not isinstance(data, dict):
                continue
            identity = _processed_identity(source)
            if source.get('source_kind') == 'bio_report_context':
                # Its outer identity is the report context. Its scientific metadata belongs to
                # the native result only when all embedded processed references agree.
                native = {_processed_identity(fact) for fact in data.get('facts', [])}
                native.update(_processed_identity(method.get('source') or {}) for method in data.get('methods', []))
                native.discard(None)
                if len(native) == 1:
                    identity = native.pop()
            if identity is not None:
                raw = data.get('raw_source') or {}
                units = {assay_levels.get(data.get('assay')), assay_levels.get(raw.get('assay')),
                         data.get('observation_level')}
                evidence.setdefault(identity, set()).update(units - {None, '', 'unknown'})
            collect(data)
        nested = container.get('finding')
        if isinstance(nested, dict) and isinstance(nested.get('content'), dict):
            collect(nested['content'])

    collect(finding or {})
    return {key: next(iter(units)) for key, units in evidence.items() if len(units) == 1}


def processed_observation_level(reference, levels):
    if reference.get('source_kind') == 'bio_processed_dataset_version':
        return levels.get(_processed_identity(reference), 'unknown')
    return None


def reader_prose(text):
    """Remove embedded engineering identities from prose, never from raw data."""
    text=re.sub(r'```.*?```','',str(text or ''),flags=re.S)
    text=re.sub(r'(?i)(?:[·;；]?\s*(?:SHA(?:256)?|(?:code|environment|content)[_ ]digest)\s*[:=]?\s*)?\b[0-9a-f]{64}\b','',text)
    text=re.sub(r'(?i)\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b','',text)
    text=re.sub(r'(?i)\b(?:v|version\s+)\d+\.\d+(?:\.\d+)*\b','',text)
    return text.strip(' ·;；')


def reader_internal_field(key):
    return (key in READER_INTERNAL_FIELDS or key.endswith(('_sha256', '_digest', '_version_id', '_version_ids'))
            or key in ('sha256', 'digest'))


def reader_method_value(value, en=False):
    if not isinstance(value, str):
        return value
    scopes={'sample_inference':('样本层级统计推断','Sample-level inference'),
            'sample_exploratory':('样本层级探索','Sample-level exploration'),
            'spot_exploratory':('空间点层级探索','Spatial spot-level exploration'),
            'cell_exploratory':('细胞层级探索','Cell-level exploration'),
            'donor_inference':('供体层级统计推断','Donor-level inference')}
    if value in scopes:return scopes[value][en]
    if value=='groups[0] relative to groups[1]; omnibus has no single effect':
        return ('The first selected group relative to the second; a test across multiple groups has no single effect direction'
                if en else '首个选定组相对第二组；多组总体检验没有单一效应方向')
    if value.startswith('PyDESeq2_') and 'Wald' in value:
        return 'PyDESeq2 Wald'
    return value


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def presentation_enabled(snapshot):
    version = snapshot.get('method_presentation_version')
    if version not in (None, METHOD_PRESENTATION_VERSION):
        raise ValueError('Unsupported method presentation version')
    return version == METHOD_PRESENTATION_VERSION


def insight_method(method):
    return (method.get('id', '').startswith('insight-method-')
            and method.get('source', {}).get('source_kind') in
            ('bio_insight_result_version', 'bio_insight_result_member')
            and method.get('parameters', {}).get('frozen_config', {}).get('kind') in KINDS)


def method_fingerprint(method):
    # Source-specific IDs differ for a result and its members. Only identical
    # scientific records may share prose; preserve each original metadata block.
    return canonical({k: method.get(k) for k in ('parameters', 'software', 'executed')})


def _value(value):
    if value is None:
        return 'NA (null)'
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if value == '':
        return '""'
    return str(value)


def _cell_parameter_value(field, value, en):
    labels = _CELL_ENUMS.get(field, {}).get(value)
    if labels:
        return labels[en]
    return value if value else ('Not specified' if en else '未填写')


def _details(value, en, path='', *, reader=False, observation_level=None, field=None):
    """Flatten settings, retaining every non-bulk leaf and list order."""
    if isinstance(value, dict):
        lines = []
        for key, item in sorted(value.items()):
            if reader and reader_internal_field(key):continue
            name=reader_label(key,'en' if en else 'zh-CN',observation_level=observation_level) if reader else key
            label = path + (' / ' if reader else '.') + name if path else name
            if reader and field == 'source' and key in ('url', 'name') and isinstance(item, str):
                # Keep source identifiers and URLs literal, including underscores.
                lines.append(label + ': ' + reader_prose(item))
            elif key in BULK_IDENTITIES and isinstance(item, list):
                # A reference plus count/hash is exact and does not expose a
                # large barcode/gene vector as a paragraph or spreadsheet cell.
                label = label.replace('observation_keys', 'spot membership' if en else 'spot 成员')
                summary=f'{label}: {len(item)}'
                lines.append(summary if reader else summary+f'; SHA256 {hashlib.sha256(canonical(item).encode()).hexdigest()}')
                if key in ('excluded_observations', 'excluded_donors'):
                    reasons = {}
                    for entry in item:
                        reason = entry.get('reason', 'NA') if isinstance(entry, dict) else 'NA'
                        reasons[reason] = reasons.get(reason, 0) + 1
                    lines.extend(_details(reasons, en, label + '.reasons',reader=reader))
            else:
                lines.extend(_details(item, en, label,reader=reader,observation_level=observation_level,field=key))
        return lines if reader else lines or [path + ': {}']
    if isinstance(value, list):
        if not value:
            return [path + ': '+(('None' if en else '无') if reader else '[]')]
        if all(not isinstance(item, (dict, list)) for item in value):
            if reader and observation_level=='cell':
                return [path + ': ' + ', '.join(_cell_parameter_value(field,item,en) if isinstance(item,str) else _value(item) for item in value)]
            return [path + ': ' + ', '.join(_value(reader_method_value(item,en)) if reader else _value(item) for item in value)]
        return [line for i, item in enumerate(value, 1) for line in _details(item, en,
                f'{path} {i}'.strip() if reader else f'{path}[{i}]',reader=reader,observation_level=observation_level,field=field)]
    if reader:
        if observation_level=='cell' and isinstance(value,str):
            return [path + ': ' + _cell_parameter_value(field,value,en)]
        shown=('Not set' if en else '未设置') if value is None else ('Yes' if en else '是') if value is True else ('No' if en else '否') if value is False else reader_label(reader_method_value(value,en),'en' if en else 'zh-CN')
        return [path+': '+reader_prose(shown)]
    return [path + ': ' + _value(value)]


def _paragraphs(lines, label):
    # Break between complete settings, never truncate their values. A resource
    # list can hold several long source descriptions; one paragraph/cell for the
    # entire list would recreate the original XLSX limit and poor pagination.
    group = []
    for line in lines:
        if group and len('; '.join([*group, line])) > 1200:
            yield label + ' — ' + '; '.join(group)
            group = []
        group.append(line)
    if group:
        yield label + ' — ' + '; '.join(group)


def _selected(data, keys, missing):
    return {key: data[key] if key in data else missing for key in keys}


def _groups(groups):
    return [dict(label=group.get('label'),selected_spots=len(group['observation_keys'])
                 if isinstance(group.get('observation_keys'),list) else None) for group in groups]


def _sample_groups(groups):
    return [dict(label=group.get('label'),selected_samples=len(group.get('sample_keys',[]))) for group in groups]


def _composition_reader_method(method, language):
    """Schema 5 counts cells within units; it is not the spatial DE contract."""
    en=language=='en';p=method['parameters'];config=p['frozen_config']
    descriptive=config['mode']=='descriptive'
    single=descriptive and config['numerator']==config['denominator']
    paragraphs=[('Cell proportions use all retained cells within each selected-condition unit as the denominator, including unknown, uncertain, conflicting, unlabeled and other labels. Known donors aggregate technical samples by donor × condition; without donor mapping, descriptive units remain sample × condition. Cell counts are not independent donor counts.' if en else
        '细胞比例以每个选定条件单元内的全部保留细胞为分母，包含未知、不确定、冲突、未标注及其他标签。已知供体的技术样本按供体 × 条件合并；缺少供体映射时，描述性单元仍按样本 × 条件保留。细胞数不等于独立供体数。')]
    if single:
        paragraphs.append(('Single-condition description: ' if en else '单条件组成描述：')+str(config['denominator'])+
            ('. No second group, between-condition difference or ratio is constructed.' if en else '。不构造第二组，不计算条件间差值或比值。'))
    else:
        paragraphs.append(('Selected comparison: ' if en else '选定条件比较：')+str(config['numerator'])+
            (' relative to ' if en else ' 相对 ')+str(config['denominator'])+
            ('. Differences and ratios describe mean unit-level proportions; unavailable conditions or zero denominators retain their missing or non-computable status.' if en else
             '。差值和比值描述单元比例均值；条件缺失或分母为零时保留缺失或不可计算状态。'))
    if descriptive:
        paragraphs.append('No inferential test was requested; P values and adjusted P values remain missing. The description does not establish a donor-level difference.' if en else
            '未请求推断检验，P 值及校正 P 值保持缺失；组成描述不能确立供体层差异。')
    else:
        paragraphs.append(('The model uses donors as the inference unit, with paired donors across conditions.' if config['mode']=='donor_paired' else
                           'The model uses donors as the inference unit, with independent donors in each condition.') if en else
                          ('模型以供体为推断单位，按跨条件的供体配对进行比较。' if config['mode']=='donor_paired' else
                           '模型以供体为推断单位，比较各条件的独立供体。'))
        status=p.get('inference_status')
        shown={'ok':('已完成','completed'),'completed':('已完成','completed'),
               'not_computable':('无法计算','not computable')}.get(status,('未记录','not recorded'))[en]
        paragraphs.append(('Recorded inference status: ' if en else '记录的推断状态：')+shown+
            ('. Missing test results must not be interpreted as significant.' if en else '。缺失检验结果不能解释为显著。'))
    paragraphs.append('The accompanying results workbook preserves cell counts and denominators, donor-condition units, cell assignments and composition results. Label confirmation and interpretation remain tied to the saved annotation.' if en else
        '随附结果工作簿保留细胞计数与分母、供体条件单元、逐细胞分配及组成结果。标签确认状态与解释依据保持对应已保存注释。')
    return dict(title='Single-cell composition' if en else '单细胞组成',paragraphs=paragraphs)


def _reader_ranking(value, language):
    """Translate only saved ranking prose; the underlying order is unchanged."""
    if not isinstance(value,str):return value
    en=language=='en'
    labels={'same-direction dependency-group support':('同方向依赖组支持数','same-direction dependency-group support'),
            'absolute MLE log2 fold change':('极大似然估计的 log2 倍数变化绝对值','absolute MLE log2 fold change'),
            'abs primary effect':('主比较效应绝对值','absolute primary effect'),
            'stable feature ID':('稳定特征标识','stable feature identifier'),'stable ID':('稳定标识','stable identifier'),
            'selected q':('选定 q 值','selected q value'),'primary q':('主比较 q 值','primary q value'),
            'support':('支持数','support'),'conflict':('冲突数','conflict'),'unknown last':('未知值最后','unknown last')}
    for name,translated in labels.items():
        value=value.replace(name,translated[en])
    value=re.sub(r'\bASC\b','ascending' if en else '升序',value)
    return re.sub(r'\bDESC\b','descending' if en else '降序',value)


def _qpcr_method(method, language, *, reference, duplicate_of=None, reader=False):
    """Present only the frozen qPCR contract; no inferred n or legacy spot groups."""
    en=language=='en';p=method['parameters'];config=p['frozen_config'];source=method['source']
    title='qPCR relative quantification' if en else 'qPCR 相对定量'
    origin=('Source: ' if en else '来源：')+source['source_kind']+' / '+source['source_id']+'; SHA256 '+source['sha256']
    pointer=('Complete fixed parameters: ' if en else '完整固定参数：')+reference
    if duplicate_of is not None:
        text=f'Same scientific method as method block {duplicate_of}.' if en else f'科学方法与方法块 {duplicate_of} 相同。'
        return dict(title=title,paragraphs=[text] if reader else [text,origin,pointer])
    paragraphs=[('Executed: ' if en else '已执行：')+_value(method['executed'])]
    paragraphs.append('Biological inference units use the recorded biological_unit_id and pairing field. Included technical wells are averaged within sample x assay x plate; technical wells do not increase biological n. Effective biological n and complete-pair n are recorded in comparison_results; well counts and missingness are in qpcr_well_audit and qpcr_technical_summary, and are not inferred from configuration membership.' if en else
        '生物学推断按记录的 biological_unit_id 及配对字段识别单位。纳入的技术孔在样本×assay×板内先平均 Cq；技术孔不增加生物学 n。实际生物学 n 和完整对 n 见 comparison_results，逐孔数量及缺失见 qpcr_well_audit 与 qpcr_technical_summary；不从配置成员数推算实际 n。')
    quantification=config.get('quantification',p.get('quantification'))
    if quantification=='delta_delta_cq':
        paragraphs.append('The recorded delta_delta_cq method uses the explicitly confirmed equal-efficiency assumption: subtract reference mean Cq to form delta Cq, subtract the frozen calibrator to form delta-delta Cq, then report 2^(-delta-delta Cq). The assumption is not a measured assay efficiency.' if en else
            '记录的 delta_delta_cq 方法采用明确确认的等效率假设：靶标平均 Cq 减内参平均 Cq 得 ΔCq，再减冻结校准组得 ΔΔCq，报告 2^(-ΔΔCq)。等效率声明不等于已测定 assay 效率。')
    elif quantification=='efficiency':
        paragraphs.append('The recorded efficiency method uses the supplied per-assay amplification factors and their stated basis. Target efficiency ratios are divided by the geometric mean of reference efficiency ratios; missing assay efficiencies are not estimated or replaced by an equal-efficiency assumption.' if en else
            '记录的效率校正方法使用给定的各 assay 扩增因子及其出处。目标效率比除以内参效率比的几何均值；缺失效率不估计，也不替换为等效率假设。')
    paragraphs.append('Reference assays and calibration conditions/sample IDs are fixed below. Technical averaging precedes equal biological-sample weighting of calibrators; incomplete reference/calibrator quantities remain missing. Reference stability and experimental quality are not certified by software checks.' if en else
        '内参 assay、校准条件及样本 ID 按下列冻结设置保留。先平均技术孔，再按生物样本等权形成校准量；内参或校准不完整时相关量保留缺失。软件核对不证明内参稳定性或实验质量。')
    if config.get('paired_plate_policy')=='within_plate_differences':
        paragraphs.append('Only the confirmed complete same-plate pair differences enter the recorded paired test. Plates retain separate relative-quantification calibration; raw Cq is not pooled across plates and no common cross-plate calibrator is claimed.' if en else
            '仅明确确认的同板完整配对差进入记录的配对检验。相对定量仍逐板校准，不合并跨板原始 Cq，也不宣称存在通用跨板校准。')
    elif config.get('cross_plate')=='separate':
        paragraphs.append('The recorded separate-plate policy retains plate strata and separate calibration; it does not authorize pooling raw Cq or independent groups across plates.' if en else
            '记录的分板策略保留板分层及逐板校准，不据此授权合并跨板原始 Cq 或将跨板观测当作独立组。')
    else:
        paragraphs.append('Cross-plate comparability is limited to the explicitly recorded basis; the presentation adds no new calibration evidence.' if en else
            '跨板可比性仅依据明确记录的依据，方法呈现不新增校准证据。')
    paragraphs.append('Contrast strings retain numerator minus denominator direction. Positive delta Cq differences mean lower expression; expression effect_value is the log2 numerator-minus-denominator difference. The predeclared target x contrast x plate-stratum test family and recorded correction are preserved. Mean-test intervals are 95% pointwise log-scale intervals with ordered back-transformed fold endpoints; rank methods do not acquire an unimplemented fold interval.' if en else
        '对比字符串保留分子组 − 分母组方向。正的 ΔCq 差表示表达较低；表达 effect_value 为 log2 表达的分子组减分母组。保留预设靶标×对比×板分层检验族及原校正记录。均值检验区间为 95% 逐点 log 尺度区间，倍数区间按有序端点反变换；秩方法不补造尚未实现的倍数区间。')
    paragraphs.append('The system reanalysis and the relative quantities/statistical claims reported by the original authors retain separate identities. Original checks and discrepancies do not establish reproduction of the original test; undisclosed calibrators or efficiencies are not invented. These calculations are not independent biological validation.' if en else
        '本系统重分析与原作者报告的相对量、原统计声明分别保留身份。原表核对及差异不等于已复现原作者检验；未披露的校准或效率不补造。这些计算不构成独立生物学验证。')
    missing='not recorded; see fixed result tables' if en else '未记录；见固定结果表'
    values=dict(config);values.update({k:v for k,v in p.items() if k not in ('config','recipe','frozen_config')})
    def fields(zh,english,keys,data=None):
        selected=_selected(values if data is None else data,keys,missing)
        paragraphs.extend(_paragraphs(_details(selected,en,reader=reader),english if en else zh))
    fields('实际单位与设计','Recorded units and design',('inference_unit','observation_level','design','statistical_method','statistical_scale','independence_confirmed','independence_basis'))
    fields('原始字段角色','Frozen column roles',('sample_id','biological_unit_id','technical_replicate','plate_id','pair_id','target_id','cq'),config.get('columns',{}))
    fields('定量、内参与校准','Quantification, references and calibration',('quantification','targets','references','calibrator_conditions','calibrator_sample_ids','technical_aggregation','reference_aggregation','calibrator_aggregation','reference_basis'))
    fields('效率依据','Efficiency basis',('equal_efficiency_confirmed','equal_efficiency_basis') if quantification=='delta_delta_cq' else ('efficiency_factors','efficiencies'))
    fields('分板及配对策略','Plate and pairing policy',('cross_plate','cross_plate_basis','paired_plate_policy','paired_plate_basis','paired_plate_inference'))
    for contrast in config.get('contrasts',[]):
        paragraphs.extend(_paragraphs(_details(_selected(contrast,('contrast_id','numerator','denominator'),missing),en,reader=reader),'Frozen contrast' if en else '冻结对比'))
    fields('检验族、区间与缺失','Test family, intervals and missingness',('direction','correction','family_contrast_ids','interval','missing','figures'))
    original=config.get('original_checks',[])
    fields('原作者核对身份','Original-author check identity',('original_check_count','original_report_sources'),dict(original_check_count=len(original),original_report_sources=list(dict.fromkeys(item['original_report_source'] for item in original if item.get('original_report_source')))))
    fields('来源、文献与限制','Source, references and limits',('input_identity','method_references','limitations','warnings'))
    if not reader:
        if method.get('software'):fields('执行软件','Execution software',tuple(method['software']),method['software'])
        paragraphs.extend([origin,pointer])
    return dict(title=title,paragraphs=paragraphs)


def _single_cell_topic_reader_method(parameters, config, en):
    method = config['method']
    saved = parameters.get('parameters', {})
    paragraphs = []

    def settings(*fields):
        lines = []
        for zh, english, value in fields:
            if value is None or value == '' or value == []:
                continue
            if isinstance(value, list):
                value = ', '.join(str(item) for item in value)
            lines.append(f'{english if en else zh} {value}')
        paragraphs.extend(_paragraphs(lines, 'Recorded settings' if en else '已记录设置'))

    if method == 'slingshot':
        title = 'Slingshot trajectory inference' if en else 'Slingshot 轨迹推断'
        representation = parameters.get('input_layer') or config.get('representation')
        representation = {
            'pca': ('PCA', 'PCA'), 'pca_unadjusted': ('未校正的 PCA', 'Unadjusted PCA'),
            'pca_harmony': ('经 Harmony 校正的 PCA', 'Harmony-adjusted PCA'),
        }.get(representation, ('未记录', 'Not recorded'))[en]
        paragraphs.append('Slingshot estimates lineages and relative pseudotime from the saved representation, cluster assignments and declared root. '
                          'Pseudotime orders cells within that model and does not measure elapsed time or establish causality. Uncovered cells retain missing pseudotime.'
                          if en else 'Slingshot 根据已保存的表示、分群归属及指定根分群推断谱系和相对拟时序。拟时序描述模型内的细胞排序，不代表真实时间或因果关系。未覆盖细胞的拟时序保留缺失。')
        settings(('表示','Representation',representation), ('根分群','Declared root cluster',config.get('root_cluster')),
                 ('根的选择依据','Root selection basis',config.get('root_basis')),
                 ('实际使用维数','Dimensions used',parameters.get('actual_components')),
                 ('配置维数','Configured dimensions',config.get('n_components')),
                 ('随机种子','Seed',config.get('seed')),
                 ('谱系的分群顺序','Cluster order by lineage',[' → '.join(lineage) for lineage in parameters.get('lineage_clusters',[])]))
    elif method == 'genie3':
        title = 'GENIE3 regulatory network inference' if en else 'GENIE3 调控网络推断'
        paragraphs.append('GENIE3 fits tree ensembles with the selected transcription factors and unintegrated log1p expression. '
                          'The weights measure predictive importance, not P values or causal regulation. Agreement across the two seeds checks computational stability within the same data, not external replication.'
                          if en else 'GENIE3 使用选定的转录因子及未整合的 log1p 表达拟合树模型集成。权重表示预测重要性，不代表 P 值或因果调控。两次种子结果的一致性只用于核对同一数据的计算稳定性，不能代替独立重复。')
        genes = parameters.get('gene_ids',config.get('gene_ids'))
        settings(('候选转录因子','Candidate transcription factors',parameters.get('tf_ids',config.get('tf_ids'))),
                 ('转录因子选择依据','Basis for TF selection',parameters.get('tf_basis',config.get('tf_basis'))),
                 ('选定基因数','Selected gene count',len(genes) if genes is not None else None),
                 ('树数','Trees per fit',saved.get('n_trees',config.get('n_trees'))),
                 ('主分析与稳定性种子','Primary and stability seeds',saved.get('seeds',[config['seed'],config['stability_seed']]
                    if 'seed' in config and 'stability_seed' in config else None)))
    else:
        title = 'CellChat communication analysis' if en else 'CellChat 细胞通讯分析'
        paragraphs.append('CellChat models ligand–receptor scores separately within each donor × condition unit, using log1p expression normalized from original counts. '
                          'P values from cell permutations refer to the within-unit model. Modeled scores do not establish measured interactions.'
                          if en else 'CellChat 使用从原始计数标准化后的 log1p 表达，在每个供体 × 条件单元内分别拟合配体–受体评分。细胞置换 P 值对应单元内模型；模型评分不证明实测相互作用。')
        mode = config.get('communication_mode')
        recorded_test = parameters.get('donor_test')
        if mode == 'per_donor':
            paragraphs.append('This setting describes the saved networks; no donor-level comparison was requested.'
                              if en else '该设置描述已保存的通讯网络，未请求供体层比较。')
        elif mode in ('paired', 'unpaired'):
            tests = {
                ('paired', 'paired_t'): ('按跨条件的完整供体配对采用配对 t 检验', 'a paired t test on complete donor pairs'),
                ('unpaired', 'welch_t'): ('按各条件的独立供体采用 Welch t 检验', 'a Welch t test on independent donors'),
            }
            if (mode, recorded_test) in tests:
                test = tests[mode, recorded_test][en]
                paragraphs.append(f'The recorded donor-level comparison uses {test} for eligible edges. '
                                  'The Benjamini–Hochberg adjustment, where available, covers the predefined computable edges.'
                                  if en else f'记录的供体层比较仅对符合条件的边{test}。Benjamini–Hochberg 校正只纳入预先定义且能计算的边。')
            conditions = config.get('condition_values', [])
            if len(conditions) == 2:
                settings(('比较方向','Comparison direction',f'{conditions[1]} − {conditions[0]}'))
            paragraphs.append('The complete results give actual donor counts and test status for each edge. Edges marked not computable retain missing values.'
                              if en else '完整结果按边记录实际纳入的供体数和检验状态。无法计算的边保留缺失值。')
        resource = parameters.get('resource') or {}
        resource_name = resource.get('resource_id') or config.get('lr_resource_id')
        if resource_name == 'human-demo-literature-v1':
            resource_name = ('人类文献配体–受体演示子集' if not en else 'Human ligand–receptor demonstration subset from the literature')
        settings(('配体–受体资源','Ligand–receptor resource',resource_name), ('资源许可','Resource license',resource.get('license')),
                 ('选定配体–受体条目','Selected ligand–receptor entries',saved.get('lr_ids',config.get('lr_ids'))),
                 ('细胞置换次数','Cell permutations',saved.get('n_boot',config.get('n_boot'))),
                 ('每组细胞数须严格超过','Cells per group must exceed',saved.get('min_cells_exclusive',config.get('min_cells'))),
                 ('随机种子','Seed',saved.get('seed',config.get('seed'))))

    labels = parameters.get('label_names', {})
    settings(('选定分群','Selected clusters',config.get('cluster_ids')),
             ('选定条件','Selected conditions',config.get('condition_values')),
             ('选定标签','Selected labels',[labels.get(label,label) for label in config.get('label_ids',[])]),
             ('标签依据','Label selection basis',parameters.get('label_basis') or config.get('label_basis')))
    return dict(title=title, paragraphs=paragraphs)


def _reader_fit_warnings(fit, en):
    """Keep PyDESeq2's dispersion caveat without contradicting the recorded model rank."""
    warnings = fit.get('warnings') or []
    if (fit.get('residual_degrees_freedom') or 0) < 3:
        return warnings
    caveat = ('The software flagged potentially unreliable MAD estimation of log dispersion. '
              'The model residual degrees of freedom are reported above. See the reproduction package for the original warning.'
              if en else '软件提示，对数离散度的中位数绝对偏差（MAD）估计可能不稳定。模型残差自由度以上方记录为准，原始警告见复现资料。')
    return [caveat if warning.startswith('As the residual degrees of freedom is less than 3, the distribution of log dispersions ')
            else warning for warning in warnings]


def present_method(method, language, *, reference='', duplicate_of=None, reader=False):
    """Return title/paragraphs for recognized methods only; no input mutation."""
    if not insight_method(method):
        return None
    en = language == 'en'; p = method['parameters']; config = p['frozen_config']; kind = config['kind']
    if reader and kind=='integration' and config.get('schema_version')==2 and config.get('method') in ('slingshot','genie3','cellchat'):
        return _single_cell_topic_reader_method(p,config,en)
    if kind=='candidate' and config.get('schema_version')==2:
        paragraphs=[('Complete candidate by evidence cross product; source statements, locator matching, human review and independent support remain separate. Matrix computation never upgrades a biological claim.' if en else '输出候选×证据完整交叉表。原文陈述、原件定位核对、人工核对与独立数据支持分开保存；系统整理矩阵不升级原文生物学断言。'),('Unknown is not negative or zero. Species, conditions and disease descendant categories are retained; mutation association does not establish knockout mechanisms.' if en else '未知不等于阴性或零分；保留物种、组织、条件和疾病后代类别差异，突变关联不等于敲除机制。'),('Independent support requires actual fixed result/run, independent material/design, matching object/control and a complete donor overlap audit. Different dependency groups alone prove no independence.' if en else '独立支持必须同时核实实际 run 与固定结果、独立材料和设计、对象与对照以及完整供体重叠核查；不同依赖组本身不证明独立。')]
        if not reader:paragraphs.extend([json.dumps(p.get('dependency_groups',{}),ensure_ascii=False),json.dumps(p.get('gaps',[]),ensure_ascii=False),str(reference)])
        return dict(title='Typed external evidence matrix' if en else '类型化外部证据与固定候选矩阵',paragraphs=paragraphs)
    if kind=='integration':
        paragraphs=[('Saved quantitative layers and predeclared pairs; no upstream refit or added transformation.' if en else '复用已保存定量层，预声明特征对，不重跑上游差异、不增加变换；保留全部匹配与排除记录。'),('Descriptive mode computes coefficients only; P/q and independent donor n are NA. Correlation is not causation.' if en else '描述性模式只计算系数；P/q 和独立供体 n 为 NA，matched observations 不代表已验证独立供体。相关不等于因果。')]
        if not reader:paragraphs.extend([json.dumps(config,ensure_ascii=False),str(reference)])
        return dict(title='Frozen cross-data integration' if en else '冻结对应与跨数据整合',paragraphs=paragraphs)
    if kind=='comparison' and config.get('schema_version')==3 and config.get('mode')=='qpcr':
        return _qpcr_method(method,language,reference=reference,duplicate_of=duplicate_of,reader=reader)
    if reader and kind=='comparison' and config.get('schema_version')==5:
        return _composition_reader_method(method,language)
    if kind=='comparison' and config.get('schema_version')==4:
        paragraphs=[str(p.get(key,'')) for key in ('chinese_methods','distance','ordination','limitations')]
        if not reader:paragraphs.extend([json.dumps(p.get('beta',{}),ensure_ascii=False),json.dumps(p.get('source_semantics',{}),ensure_ascii=False),str(reference)])
        return dict(title='Microbiome diversity' if en else '微生物组组成与多样性',paragraphs=paragraphs)
    names = {
        'comparison': ('差异比较', 'Differential comparison'),
        'ora': ('过度富集分析', 'Over-representation analysis'),
        'gsea_prerank': ('预排序基因集富集', 'Preranked gene-set enrichment'),
        'candidate': ('候选筛选', 'Candidate selection'),
        'figure': ('结果图件', 'Result figure'),
        'result_import': ('外部结果导入', 'External result import'),
    }
    title = names[kind][1 if en else 0]
    source = method['source']
    origin = ('Source: ' if en else '来源：') + source['source_kind'] + ' / ' + source['source_id'] + '; SHA256 ' + source['sha256']
    pointer = ('Complete fixed parameters: ' if en else '完整固定参数：') + reference
    if duplicate_of is not None:
        text = (f'Same scientific method as method block {duplicate_of}.' if en else f'科学方法与方法块 {duplicate_of} 相同。')
        return dict(title=title, paragraphs=[text] if reader else [text, origin, pointer])
    paragraphs = [((('Performed' if method['executed'] else 'Not performed') if en else
                    ('已执行' if method['executed'] else '未执行')) if reader else
                   ('Executed: ' if en else '已执行：') + _value(method['executed']))]
    scopes = [p.get('inference_scope'), *p.get('source_inference_scopes', []), *p.get('upstream_inference_scopes', [])]
    if config.get('mode') == 'spot_exploratory' or 'spot_exploratory' in scopes:
        paragraphs.append('Spot counts are not independent donors. Region enrichment is exploratory and does not establish pure cell identity, mechanism or independent validation.' if en else
                          'spot 数不等于独立供体数。区域富集属于探索，不能据此确认纯细胞类型、机制或独立验证。')
    if config.get('data_driven_grouping') is True or p.get('source_data_driven_grouping') is True or p.get('data_driven_grouping') is True:
        paragraphs.append('Groups were data-driven; testing the same expression data is not an independent confirmatory comparison.' if en else
                          '分组由数据驱动；在同一表达数据上检验不属于独立确认性比较。')
    if kind == 'comparison' and config.get('schema_version')==2:
        if reader:
            paragraphs.append('Each observation is a sample. Two-group effects compare the first group relative to the second group in each listed contrast; tests across multiple groups have no single effect direction. Actual per-feature sample counts and the number of complete pairs are recorded in the accompanying results workbook. Listed group sizes are before exclusions and missing-value handling.' if en else
                '每个观测代表一个样本。两组效应按下列每项对比中第一组相对第二组的方向计算；多组整体检验没有单一效应方向。每个特征实际纳入的样本数及完整配对数见随附结果工作簿；下列分组数量为排除和缺失处理之前的数量。')
        else:
            paragraphs.append('The observation axis is sample. Two-group effects are groups[0] relative to groups[1]; omnibus tests have no single directional effect. Actual per-feature n_numerator/n_denominator and n_pairs are in comparison_results and feature_sample_counts; frozen group membership counts are before exclusions and missingness.' if en else
                '观测轴为 sample。两组效应为 groups[0] 相对 groups[1]；多组 omnibus 无单一方向效应。每特征实际 n_numerator/n_denominator、n_pairs 见 comparison_results 与 feature_sample_counts；冻结组成员数为排除及缺失处理之前的数量。')
        paragraphs.append('Missing values use per-feature complete cases or complete pairs, without imputation; zero is retained. LOD/nonrandom missingness can bias inference. Observational associations do not establish causality.' if en else
            '缺失按每特征完整观测或完整配对处理，不插补，零值保留；LOD/非随机缺失可能影响推断。观察关联不构成因果证据。')
        if config.get('inference_unit')=='technical':paragraphs.append('Technical measurement exploration only; independent biological n=0.' if en else '仅技术测量层探索；独立生物学 n=0。')
        if config.get('mode')=='bulk_counts':paragraphs.append('The model uses original integer counts. Library-size display normalization and explicit display/PCA transforms never replace model input. Model size factors, normalized counts, design and convergence are exported; no LFC shrinkage is applied. Original DESeq2 padj is separate from within-contrast/global predeclared BH q.' if en else
            '模型使用原始整数 counts；显示层 library-size 归一化及显式显示/PCA 变换不替代模型输入。完整导出模型 size factors、归一化 counts、设计及收敛诊断；不做 LFC shrinkage。原 DESeq2 padj 与预声明对比内/全局 BH q 分开。')
    elif kind == 'comparison':
        if reader:
            paragraphs.append('Effects compare the numerator group relative to the denominator group. Listed group sizes count spatial spots before exclusions, not the effective sample size. Effective spatial-spot and donor counts for each group are in the accompanying results workbook. Donor counts are not recorded in this method description and cannot be inferred from spot counts.' if en else
                '效应方向为分子组相对分母组。下列分组数量为排除前的空间点数，不是有效样本量。各组实际纳入的空间点数和供体数见随附结果工作簿；本方法说明未记录实际供体数，不能由空间点数推算。')
        else:
            paragraphs.append('Effects are numerator relative to denominator. Frozen group membership counts spots before exclusions, not the effective sample size. Effective spot/donor counts are in the fixed comparison_results table (spots_numerator/denominator, donors_numerator/denominator); donor counts are not recorded in this method metadata and must not be inferred from spots.' if en else
                              '效应方向为分子组相对分母组。冻结分组成员数为排除前的 spot 数，不是有效样本量。实际 spot／供体数见固定 comparison_results 表（spots_numerator/denominator、donors_numerator/denominator）；本方法元数据未记录实际供体数，不能由 spot 数推算。')
    if kind == 'ora':
        if reader:
            paragraphs.append('Background and mapping exclusions are recorded below. Mapped background and foreground sizes and coverage are in the gene-set results and identifier-mapping sheets of the accompanying results workbook. Classification counts may overlap and must not be added together as a denominator.' if en else
                '背景与映射排除规则见下文。映射后的背景、前景大小及覆盖情况见随附结果工作簿中的基因集结果和标识映射表；分类计数可能重叠，不应相加作为分母。')
        else:
            paragraphs.append('Background and mapping exclusions are recorded below. Mapped background/foreground sizes and coverage are in the fixed ora_sets and mapping tables; classification counts may overlap and are not an additive denominator.' if en else
                              '背景与映射排除规则见下文。映射后背景、前景大小与覆盖情况见固定 ora_sets 及映射表；分类计数可能重叠，不应相加作为分母。')
    if kind == 'gsea_prerank':
        paragraphs.append('Use the complete signed ranking, not a significance-filtered gene list. Preserve empirical P = 0 as zero; it does not imply infinite significance. FDR follows the recorded GSEA joint-null family, not BH.' if en else
                          '使用完整有符号排序，不以显著基因筛选列表代替。经验 P = 0 保留为零，不代表无限显著性。FDR 按记录的 GSEA 联合零分布族计算，不是 BH。')
    if kind == 'candidate':
        paragraphs.append('Support counts express dependency-group consistency, not independent biological replication or a biological confidence probability.' if en else
                          '支持数表示依赖组的一致性，不等于独立生物学重复或生物学置信概率。')
    if kind == 'figure' and config.get('sample_groups'):
        if reader:
            paragraphs.append('The plot uses individual selected samples with their saved measurement layer, units and missing-value indicators; it does not average groups or apply an automatic logarithm. Standardization is applied only when explicitly selected, using measured values and the sample standard deviation. Distribution plots retain every measured point and report measured and missing counts for each group. Plotting does not refit the statistical model.' if en else
                '图件读取选定样本的已保存处理层、单位及缺失标记，不以组均值替代样本，也不自动取对数。仅明确选择标准化时，按实测值及样本标准差进行标准化。分布图保留每个实测点并标明各组实测及缺失数量；绘图不重新拟合统计模型。')
        else:
            paragraphs.append('The plot uses individual selected samples with their frozen layer, units and missing mask; no group averaging or automatic log is performed. Explicit z_score applies only when recorded true, using measured values and sample SD. Distribution plots retain every measured point and report measured/missing n per group. Plotting does not refit the statistical model.' if en else
                '图件读取选定样本的冻结处理层、单位及缺失掩码，不做组均值替代或自动 log。仅 z_score 明确为 true 时，按实测值及样本标准差计算。分布图保留每个实测点并标明各组实测/缺失 n；绘图不重新拟合统计模型。')
    elif kind == 'figure' and (p.get('actual_figure_type') or config.get('figure_type')) == 'heatmap':
        paragraphs.append('Heatmap values are group mean log1p expression; no row z-score is applied. Analysis is not rerun by plotting.' if en else
                          '热图数值为分组 mean log1p 表达；未进行逐行 z-score 标准化。绘图不重新执行统计分析。')
    if kind == 'result_import':
        recomputed = p.get('system_recomputed_q', {}).get('recomputed')
        paragraphs.append('Original external effects/P/q are preserved and not recomputed. System q recomputation is separate and explicitly recorded below; missing values remain NA, with custom missing tokens retained.' if en else
                          '外部原始效应、P/q 原值保留且未重算。系统 q 重算是独立字段，执行状态见下文；缺失值仍为 NA，并保留自定义缺失标记。')
        if recomputed is False:
            paragraphs.append(('System q was not recomputed.' if en else '系统 q 未重算。') if reader else
                              ('System q was not recomputed (recomputed: false).' if en else '系统 q 未重算（recomputed: false）。'))
    # No generic config dump: mode-specific scientific fields are explicit.
    # Missing is different from null, zero or false, and never filled by guesses.
    missing='not recorded; see fixed result tables' if en else '未记录；见固定结果表'
    values=dict(config);values.update({k:v for k,v in p.items() if k not in ('config','recipe','frozen_config')})
    def add(zh,english,data):
        if data:paragraphs.extend(_paragraphs(_details(data,en,reader=reader),english if en else zh))
    def fields(zh,english,keys,data=None):
        add(zh,english,_selected(values if data is None else data,keys,missing))
    common=('inference_scope','source_inference_scopes','provenance','source_data_driven_grouping')
    add('范围','Scope',{k:p[k] for k in common if k in p})
    add('特征标识','Feature identity',{k:values[k] for k in ('species_taxon_id','namespace','reference_version') if k in values})

    if kind=='comparison' and config.get('schema_version')==2:
        fields('样本比较与校正','Sample comparison and correction',('name','mode','design','method','direction','correction','family_contrast_ids','posthoc'))
        fields('推断单位与设计依据','Inference unit and design basis',('inference_unit','inference_goal','independence_confirmed','independence_basis','technical_exploration_confirmed','design_basis','pairing_field','batch_adjustment'))
        for contrast in config.get('contrasts',[]):
            add('固定样本分组（排除前）','Fixed sample groups (before exclusions)',dict(contrast_id=contrast.get('contrast_id'),groups=_sample_groups(contrast.get('groups',[]))))
        fields('实际处理层','Actual measurement layer',('analysis_layer','layer','biological_n_by_contrast'))
        if config.get('mode')=='bulk_counts':
            fields('模型设置','Count model settings',('minimum_total_counts','size_factor_method'))
            for diagnostic in p.get('model_diagnostics',[]):
                if reader and diagnostic.get('warnings'):
                    diagnostic = dict(diagnostic, warnings=_reader_fit_warnings(diagnostic, en))
                add('实际模型诊断','Effective model diagnostics',{k:diagnostic[k] for k in ('contrast_id','formula','rank','residual_degrees_freedom','parameters','warnings','fit_type_requested','fit_type_effective') if k in diagnostic})
        add('缺失与排除','Missingness and exclusions',dict(missing_policy=config.get('missing_policy'),excluded_samples=config.get('excluded_samples',[])))
        if config.get('inference_unit')=='technical':
            add('技术重复描述性质量','Descriptive technical repeat quality',p.get('technical_replicate_qc') or {'technical_replicate_qc':missing})
        add('方法警示原文','Recorded method caveats',{'warnings':p['warnings']} if 'warnings' in p else {})
    elif kind=='comparison':
        fields('比较与校正','Comparison and correction',('name','mode','direction','correction','family_contrast_ids','minimum_total_counts'))
        for contrast in config.get('contrasts',[]):
            add('固定分组（排除前）','Fixed groups (before exclusions)',dict(contrast_id=contrast.get('contrast_id'),
                numerator=_groups([contrast.get('numerator',{})])[0],denominator=_groups([contrast.get('denominator',{})])[0]))
        fields('统计参数','Statistical parameters',
            ('continuity_correction','effect_pseudocount','ties') if config.get('mode')=='spot_exploratory' else
            ('cooks_filter','independent_filter','lfc_shrinkage','minimum_total_counts','refit_cooks','size_factors_fit_type'),p.get('parameters',{}))
        if config.get('mode') in ('donor_paired','donor_unpaired'):
            fields('供体设计','Donor design',('mapping_confirmed','independence_confirmed','independence_basis','batch_adjustment'))
            add('实际模型诊断','Effective model diagnostics',p.get('model_diagnostics') or {'model_diagnostics':missing})
        for key in ('excluded_observations','excluded_donors'):
            if key in config:
                reasons={}
                for entry in config[key]:
                    reason=entry.get('reason',missing) if isinstance(entry,dict) else missing
                    reasons[reason]=reasons.get(reason,0)+1
                add('排除','Exclusions',{key+'_count':len(config[key]),**({'reasons':reasons} if reasons else {})})
        add('方法警示原文','Recorded method caveats',{'warnings':p['warnings']} if 'warnings' in p else {})
    elif kind=='ora':
        fields('富集检验与筛选','Enrichment test and selection',('name','correction','contrast_ids','direction','q_column','q_threshold','minimum_absolute_effect','min_size','max_size','merge_collections'))
        fields('背景与映射口径','Background and mapping policy',('background','many_to_one_mapping','mapping_excluded_count','classification_counts_mutually_exclusive'))
        for key in ('foreground_member_key','background_source_id','background_member_key'):
            if config.get(key) is not None:add('显式集合来源','Explicit set source',{key:config[key]})
        families=[{k:v for k,v in item.items() if k in ('contrast_ids','direction','family_size')} |
                  {'collection_count':len(item.get('collections',[]))} for item in p.get('family',{}).values()]
        add('多重校正族','Multiplicity families',families)
    elif kind=='gsea_prerank':
        fields('完整排序','Complete ranking',('name','contrast_id','ranking_column','ranking_order','complete_ranking','signed_ranking','complete_input_universe'))
        fields('富集与置换','Enrichment and permutations',('correction','method','permutation_num','seed','weight','min_size','max_size','threads'))
        fields('秩与映射质量','Rank and mapping quality',('many_to_one_mapping','exclusions','tied_rank_fraction','tied_rank_fraction_definition','zero_empirical_p_note'))
        add('映射','Mapping',{k:p.get('mapping',{})[k] for k in ('source_namespace','target_namespace','strip_ensembl_version') if k in p.get('mapping',{})})
    elif kind=='candidate':
        fields('候选筛选规则','Candidate selection policy',('ranking_mode','set_step_policy','same_direction_comparability','support_count_definition','source_step_semantics'))
        if config.get('ranking_mode')=='weighted':
            if reader:
                paragraphs.append('Weighted candidates are ordered by complete evidence, partial evidence, then unavailable evidence; within each category, higher scores come first. The ordering listed below resolves ties with the same evidence status and score.' if en else
                    '加权候选先按完整证据、部分证据、证据不可用的顺序分层，同层按分数从高到低排列；下列排序规则用于证据状态及分数均相同时继续排序。')
            else:
                paragraphs.append('Actual weighted order: score_status complete → partial → unavailable, then score DESC within each status; the recorded ranking below is the tie-break for equal status and score.' if en else
                                  '实际加权排序：先按 score_status complete → partial → unavailable 分层，同层按 score DESC；下列记录的排序键仅用于同层同分时继续排序。')
            ranking=p.get('ranking',missing)
            add('同层同分排序键','Tie-break',{'tie_break':_reader_ranking(ranking,language) if reader else ranking})
        else:
            ranking=values.get('ranking',missing)
            fields('实际候选排序','Actual candidate ranking',('ranking',),{'ranking':_reader_ranking(ranking,language) if reader else ranking})
        dependency=p.get('dependencies',{})
        add('依赖与独立性','Dependency and independence',dict(independence_verified=dependency.get('independence_verified',missing),
            dependency_group_count=len(dependency['groups']) if 'groups' in dependency else missing,
            unknown_source_count=len(dependency['unknown_sources']) if 'unknown_sources' in dependency else missing))
        source_ids=config.get('result_source_ids',[])
        source_numbers={identifier:index+1 for index,identifier in enumerate(source_ids)}
        add('主比较','Primary comparison',dict(primary_result_source_id=config.get('primary_result_source_id',missing)))
        for identifier in source_ids:
            add('结果来源与比较','Result source and contrast',dict(source_number=source_numbers[identifier],source_id=identifier,
                contrast_id=config.get('source_contrasts',{}).get(identifier,missing),q_column=p.get('q_columns',{}).get(identifier,missing)))
        for index,step in enumerate(config.get('steps',[]),1):
            operation=step.get('operation');keys={'threshold':('q_column','q_threshold','minimum_absolute_effect'),
                'at_least_k':('k',),'include':('feature_ids',),'exclude':('feature_ids',),
                'annotation':('annotation_field','annotation_operator','annotation_value')}.get(operation,())
            add('有序筛选步骤','Ordered filter step',dict(step=index,operation=operation,source_numbers=[source_numbers.get(s,s) for s in step.get('source_ids',[])],
                **_selected(step,keys,missing)))
        if config.get('ranking_mode')=='weighted':
            fields('加权评分','Weighted scoring',('weights','weighted_components','weighted_unknown'))
    elif kind=='figure':
        figure_type=p.get('actual_figure_type',config.get('figure_type'))
        fields('绘图口径','Figure interpretation',('figure_type','actual_figure_type','analysis_recomputed','raw_values_unchanged','empty_result'))
        add('图轴与固定输入','Axes and fixed input',{k:p[k] for k in ('axes','input_member') if k in p})
        if config.get('bulk_selection'):
            selection = config['bulk_selection']
            if reader:
                directions = {'both':('上调或下调','in either direction'), 'up':('上调','upregulated'),
                              'down':('下调','downregulated')}
                direction = directions[selection['direction']][en]
                criteria = (f"{selection['q_column']} ≤ {selection['q_threshold']:g}, "
                            f"|log₂FC| ≥ {selection['minimum_absolute_effect']:g}")
                contrast = selection['contrast_id']
                paragraphs.append(f'For {contrast}, the selection criteria were {criteria}, {direction}.'
                                  if en else f'比较 {contrast} 的差异筛选条件为 {criteria}，保留{direction}的特征。')
            else:
                fields('比较与差异筛选条件','Contrast and differential-expression criteria',
                       ('contrast_id','q_column','q_threshold','minimum_absolute_effect','direction'), selection)
            if figure_type == 'bulk_expression':
                add('显示指定特征的归一化计数', 'Normalized counts for the requested feature',
                    {'feature_id':config['feature_ids'][0]})
            elif figure_type in ('bulk_heatmap','bulk_variable_heatmap'):
                if reader and figure_type == 'bulk_variable_heatmap':
                    paragraphs.append('Rows are selected by variance across samples.' if en else '热图按各特征在样本间的方差选行。')
                fields('热图设置','Heatmap settings',('top_n','z_score'),config)
            elif figure_type in ('bulk_volcano','bulk_ma'):
                if reader:
                    paragraphs.append('Features with plottable coordinates appear even when they miss these thresholds.'
                                      if en else '只要横、纵坐标可绘，未达到上述差异阈值的特征也可作为散点呈现。')
                fields('特征标注数量上限','Maximum features to label',('top_n',),config)
        elif config.get('sample_groups'):
            fields('样本图选择','Sample plot selection',('contrast_id','top_n','analysis_layer','feature_ids','z_score'))
            add('样本分组','Sample groups',_sample_groups(config['sample_groups']))
        elif figure_type=='heatmap':
            fields('表达选择','Expression selection',('contrast_id','top_n'))
            add('表达分组','Expression groups',_groups(config.get('expression_groups',[])))
        elif config.get('figure_type') in ('venn','upset'):
            fields('集合交集','Set intersection',('intersection_mode',))
            if config.get('intersection_mode')=='at_least_k':fields('交集门槛','Intersection threshold',('intersection_k',))
            add('实际集合定义','Selected set definitions',config.get('selected_sets',[]))
        elif config.get('figure_type')=='gsea':
            fields('富集曲线选择','Enrichment curve selection',('contrast_id','term_row_key','member_key'))
        else:
            keys=['contrast_id','top_n','q_column']
            if config.get('figure_type')=='enrichment':keys+=['enrichment_style']
            fields('图示选择','Displayed selection',keys)
        if config.get('figure_type') in ('volcano','enrichment'):
            fields('零值绘图下限','Zero-value display floor',('zero_q_display_floor',))
    elif kind=='result_import':
        fields('外部方法与范围','External method and scope',('original_method','original_correction_scope','observation_level','inference_scope'))
        fields('效应与缺失','Effect and missing-value rules',('contrast_id','numerator','denominator','effect_name','effect_unit','na_values','duplicate_policy','complete_tested_universe'))
        fields('系统 q 执行状态','System q execution',('system_recomputed_q',))
        add('原始字段对应','Original column mapping',config.get('columns',{}))

    if kind in ('ora','gsea_prerank'):
        if not p.get('resources'):add('资源版本','Resource release',{'resources':missing})
        for resource in p.get('resources',[]):
            selected={k:resource[k] for k in ('resource_id','release','namespace','species_taxon_id','sha256') if k in resource}
            if reader and not reader_prose(selected.get('resource_id')):
                selected.pop('resource_id', None)
            selected['source']={k:resource.get('source',{})[k] for k in ('name','institution','release_date','url') if k in resource.get('source',{})}
            if resource.get('usage'):selected['usage']=resource['usage']
            add('资源版本','Resource release',selected)
        upstream=p.get('upstream',[]) or ([dict(methods=p['upstream_methods'],inference_scope=p.get('upstream_inference_scope'))] if 'upstream_methods' in p else [])
        for item in upstream:
            add('上游比较口径','Upstream comparison',dict(inference_scope=item.get('inference_scope',missing),
                **{k:item.get('methods',{})[k] for k in ('name','correction','direction') if k in item.get('methods',{})}))
    if not reader:
        if method.get('software',{}).get('engine_version'):
            add('执行软件','Execution software',{'engine_version':method['software']['engine_version']})
        paragraphs.append('Only applicable scientific settings are summarized here. Full settings, resource descriptions, identities and software digests remain in the fixed method record and the referenced machine-readable parameters.' if en else
                          '此处汇总适用的科学设置；完整参数、资源说明、身份列表与软件摘要仍保留在固定方法记录及下列机器可读引用中。')
        paragraphs.extend([origin, pointer])
    return dict(title=title, paragraphs=paragraphs)


PROCESSED_STEP_TITLES = {
    'qc': ('质量检查', 'Quality control'),
    'transform': ('数据变换检查', 'Data transformation check'),
    'sample_clustering': ('样本聚类', 'Sample clustering'),
    '原始质量核对 / Raw quality control': ('原始质量核对', 'Raw quality control'),
    '过滤 / Filtering': ('过滤', 'Filtering'),
    '标准化 / Normalization': ('标准化', 'Normalization'),
    'log1p 转换 / Transformation': ('log1p 转换', 'log1p transformation'),
    '高变特征选择 / HVG selection': ('高变特征选择', 'HVG selection'),
    '主成分分析 / PCA': ('主成分分析（PCA）', 'PCA'),
    '邻居图 / Neighbour graph': ('邻居图', 'Neighbour graph'),
    '探索性聚类 / Exploratory Leiden clustering': ('探索性 Leiden 聚类', 'Exploratory Leiden clustering'),
    '探索性 marker / Exploratory markers': ('探索性标志特征', 'Exploratory markers'),
    'H5AD 读回核对 / Round-trip verification': ('H5AD 读回核对', 'H5AD round-trip verification'),
    'scdblfinder': ('双细胞检测（scDblFinder）', 'Doublet detection (scDblFinder)'),
    'decontx': ('环境 RNA 去污染（decontX）', 'Ambient RNA decontamination (decontX)'),
    'technical_covariates': ('技术协变量校正', 'Technical covariate adjustment'),
    'harmony': ('Harmony 批次校正', 'Harmony batch correction'),
    'cell_sample_donor_aggregation': ('按细胞、样本与供者汇总', 'Cell, sample and donor aggregation'),
}

_STEP_OUTCOMES = {
    'disabled': ('未执行（未启用）', 'Not performed (disabled)'),
    'cell_sample_donor_mapping_incomplete': ('无法计算（细胞、样本与供者的映射不完整）',
        'Not computable (incomplete cell, sample and donor mapping)'),
    'independent_donor_design_not_confirmed': ('无法计算（独立供者设计尚未确认）',
        'Not computable (independent donor design not confirmed)'),
    'not_requested': ('未请求执行', 'Not requested'),
    'not_computable': ('无法计算', 'Not computable'),
    'failed': ('执行失败', 'Failed'),
    'partial': ('部分完成', 'Partially completed'),
    'qc_candidate_only': ('未执行（本次仅生成质控候选）', 'Not performed (QC candidate only)'),
    'inherited_parent_qc': ('沿用父结果的质控', 'Inherited quality control from the parent result'),
}


def _method_status_paragraphs(description, executed, processed, en):
    status = ('Performed' if en else '已执行') if executed else ('Not performed' if en else '未执行')
    if processed and executed and description == '已执行 / Completed':
        return [status]
    prefix = '未完成 / Not completed: '
    if processed and not executed and description and description.startswith(prefix):
        reason = description[len(prefix):]
        if reason in _STEP_OUTCOMES:
            return [_STEP_OUTCOMES[reason][en]]
        return [f'Not completed: {reason}' if en else f'未完成（{reason}）']
    return [text for text in (description, status) if text]


def _bulk_reader_method(method, en):
    """Summarize only recorded settings. Exact parameters stay in the reproduction package."""
    p = method['parameters']
    config = p.get('frozen_config', {})
    if (insight_method(method) and config.get('mode') == 'bulk_counts'
            and config.get('bulk_model') == 'shared_wald_v1' and p.get('model_diagnostics')):
        paragraphs = []
        for basis in (config.get('design_basis'), config.get('independence_basis')):
            if basis and basis not in paragraphs:
                paragraphs.append(basis)
        for fit in p['model_diagnostics']:
            settings = [
                ('Model' if en else '模型', fit.get('formula')),
                ('Reference' if en else '参考组', fit.get('condition_reference')),
                ('Samples in model' if en else '建模样本数', len(fit['sample_unit_ids']) if fit.get('sample_unit_ids') else None),
                ('Rank' if en else '设计秩', fit.get('rank')),
                ('Residual degrees of freedom' if en else '残差自由度', fit.get('residual_degrees_freedom')),
                ('Features tested' if en else '进入检验的特征数', fit.get('tested_features')),
            ]
            line = (' · ').join(f'{name} {value}' for name, value in settings if value is not None)
            if line:
                paragraphs.append(line)
            paragraphs.extend(_reader_fit_warnings(fit, en))
        if p.get('correction') == 'BH_predeclared_tests_NA_internal_one':
            paragraphs.append('Benjamini–Hochberg adjustment used the prespecified test set. Missing P values were treated as one only during adjustment and remain missing in the results.'
                              if en else '预先确定的检验集合采用 Benjamini–Hochberg 校正。缺失 P 值仅在校正计算中按 1 处理，结果表仍保留缺失标记。')
        paragraphs.extend(p.get('warnings') or [])
        paragraphs.append('The reproduction package records sample assignments, exclusions, model settings and diagnostics.'
                          if en else '分组、排除清单、模型参数与诊断原文见复现资料。')
        return dict(title='Differential comparison' if en else '差异比较', paragraphs=list(dict.fromkeys(paragraphs)))
    if (method.get('source', {}).get('source_kind') == 'bio_processed_dataset_version'
            and p.get('name') == 'tabular_quantitative_v1' and p.get('assay') == 'bulk_rna_counts'):
        params = p.get('params', {})
        if params.get('normalization') == 'display_library_size' and params.get('transform') == 'none':
            text = ('Display values were normalized by library size with no additional transformation.'
                    if en else '用于展示的数值按样本文库总量标准化，未做额外数值变换。')
            if p.get('statistical_inference') == 'not_performed':
                text += (' The processing step did not perform statistical inference.' if en else '此处理阶段未进行统计推断。')
            return dict(title='Sample processing' if en else '样本定量处理', paragraphs=[text,
                'See the reproduction package for the original measurement scale and processing parameters.'
                if en else '原始测量尺度与各项处理参数见复现资料。'])
    return None


def reader_method(method, language, *, duplicate_of=None, observation_level=None, detailed=False):
    if not detailed and duplicate_of is None and method['executed'] and method.get('parameters'):
        compact = _bulk_reader_method(method, language == 'en')
        if compact is not None:
            return compact
    shown=present_method(method,language,reader=True,duplicate_of=duplicate_of)
    if shown is not None:return shown
    en=language=='en'
    description=method.get('description')
    parameters=method.get('parameters',{})
    title=method['title']
    processed=method.get('source',{}).get('source_kind')=='bio_processed_dataset_version'
    if processed and parameters.get('name')=='tabular_quantitative_v1':
        title='Sample quantitative processing' if en else '样本定量处理方法'
        if description in (parameters.get('description_en'),parameters.get('description_zh')):
            description=(parameters.get('description_en' if en else 'description_zh') or description or '')
            description=description.replace('raw_counts','raw counts' if en else '原始计数')
        parameters={key:value for key,value in parameters.items() if key not in ('name','description_en','description_zh')}
        if parameters.get('layers')=='raw, filtered, normalized and variance-stabilized layers retain explicit axes; analysis object is portable NPZ+JSON':
            parameters['layers']=('Raw, filtered, normalized and variance-stabilized measurements keep their sample and feature axes'
                                  if en else '原始、过滤后、标准化和方差稳定化层保留样本与特征轴')
    elif processed and title=='sample_clustering':
        title='Sample clustering' if en else '样本聚类'
    paragraphs=_method_status_paragraphs(description,method['executed'],processed,en)
    if title=='过滤 / Filtering' and processed:
        # The processing engine records its full configuration on the filter
        # step. Distinguish the actual filtering rules from settings for later
        # steps when displaying the frozen record.
        filter_keys={'exclude_barcodes','in_tissue_only','min_counts','max_counts','min_genes',
                     'min_spots','min_gene_spots','max_mt_fraction','mt_rule','mitochondrial_feature_ids'}
        filtering={key: value for key,value in parameters.items() if key in filter_keys}
        other={key: value for key,value in parameters.items() if key not in filter_keys and key!='output_language'}
        paragraphs.extend(_paragraphs(_details(filtering,en,reader=True,observation_level=observation_level),'Filtering rules' if en else '筛选规则'))
        paragraphs.extend(_paragraphs(_details(other,en,reader=True,observation_level=observation_level),'Other recorded analysis settings' if en else '其他已记录分析设置'))
        if other:title='Filtering and recorded analysis settings' if en else '过滤与已记录分析设置'
    else:
        paragraphs.extend(_paragraphs(_details(parameters,en,reader=True,observation_level=observation_level),'Parameters' if en else '分析参数'))
    if processed and title in PROCESSED_STEP_TITLES:
        title=PROCESSED_STEP_TITLES[title][en]
    return dict(title=title,paragraphs=paragraphs)
