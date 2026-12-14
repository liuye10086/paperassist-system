import type {useI18n} from '../../shared/i18n'

const names:Record<string,string>={
 raw_counts:'原始计数',normalized:'标准化表达',intensity:'信号强度',relative_abundance:'相对丰度',concentration:'浓度',
 bulk_rna:'Bulk RNA-seq',single_cell_expression:'单细胞表达数据',tpm:'TPM',fpkm:'FPKM',log:'对数转换表达',
 log1p:'ln(1+x)',log2:'log₂',log10:'log₁₀',vst:'VST',rlog:'rlog',z_score:'Z 分数',
 unknown:'未知，待核对',none:'不变换',below_lod:'低于检测限',measured_zero:'测量零值',
 ensembl_gene_id:'Ensembl 基因标识',gene_symbol:'基因符号',entrez_gene_id:'Entrez 基因标识',
 already_normalized:'上游已归一化（见尺度记录）',median:'正值矩阵中位数校正',
 display_library_size:'按文库大小归一化显示层',unit_variance:'按特征单位方差缩放',
}

export function tabularLabel(value:string,t:ReturnType<typeof useI18n>['t']){
 const key=value.toLowerCase()
 return Object.hasOwn(names,key)?t(names[key]):value
}
