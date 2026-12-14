import {expect,it} from 'vitest'
import {suggestManualPubMedQuery} from './pubmedKeywords'

it.each(['文献[Title]', '结束]', '开始[', '词*', '“引号” AND 方案', '比较 OR 研究', '"文献"'])(
  'keeps explicit search operators untouched in %s', input => {
    expect(suggestManualPubMedQuery(input)).toBeNull()
  }
)

it('keeps simple bilingual aliases and deduplicates a supplied English synonym',()=>{
 expect(suggestManualPubMedQuery('单细胞，single cell、细胞注释')).toEqual({
  query:'(single cell) AND (cell type annotation OR cell annotation)',
  hasSecondaryTerms:true,tooLong:false,omitted:[]
 })
})
