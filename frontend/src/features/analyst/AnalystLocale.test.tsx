import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { clearApiSession, setApiSession } from '../../shared/api/client'
import { setLocale, useI18n } from '../../shared/i18n'
import NativeDeliveryArtifact from './NativeDeliveryArtifact'
import ReviewedRelease from './ReviewedRelease'
import SubmittedScope from './SubmittedScope'
import IntakeGaps from '../research-intake/IntakeGaps'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  clearApiSession()
  setLocale('zh-CN')
})

it('translates the server gap messages when an analyst reviews a submitted requirement', () => {
  const messages = ['请选择至少一种交付。', '联系信息待补。', '核心问题待确认。', '优先内容待确认。',
    '材料状态或来源待补充。', '材料状态或来源待补充。', '尚未登记实验。', '尚未登记样本。',
    '供体未知；切片或空间区域不能自动视作独立生物重复。', '重复和统计单位待确认。', '样本配对或独立结构待确认。']
  const gaps = messages.map((message, i) => ({ message, path: String(i), blocking: true, code: 'research_information_pending' }))
  render(<IntakeGaps gaps={gaps} />)
  act(() => setLocale('en'))
  expect(document.body.textContent).not.toMatch(/\p{Script=Han}/u)
  expect(document.body.textContent).toContain('× 2')
  act(() => setLocale('zh-CN'))
  expect(screen.getByText('材料状态或来源待补充。 × 2')).toBeTruthy()
})

it('localizes earlier preset choices without rewriting custom scope titles', () => {
  const scope = [
    { id: 'customer.type.genomics', title: '基因组学分析' },
    { id: 'questionnaire.analysis.differential', title: '差异分析' },
    { id: 'questionnaire.analysis.enrichment', title: '客户自定义富集方案' },
    { id: 'custom', title: '差异分析' },
  ]
  render(<SubmittedScope scope={scope} />)
  act(() => setLocale('en'))
  expect(screen.getByText('Genomics analysis')).toBeTruthy()
  expect(screen.getByText('Differential analysis')).toBeTruthy()
  expect(screen.getByText('客户自定义富集方案')).toBeTruthy()
  expect(screen.getByText('差异分析')).toBeTruthy()
  act(() => setLocale('zh-CN'))
  expect(screen.getAllByText('差异分析')).toHaveLength(2)
  expect(scope[0].title).toBe('基因组学分析')
})

it('updates an untouched delivery title and keeps edits across language changes', () => {
  const release = vi.fn()
  function Form() {
    const { t } = useI18n()
    return <ReviewedRelease name={t('分析交付（{count} 个文件）', { count: 2 })}
      disabled={false} unresolved={false} onRelease={release} />
  }
  render(<Form />)
  const input = screen.getByLabelText('交付标题')
  expect(input).toHaveProperty('value', '分析交付（2 个文件）')
  act(() => setLocale('en'))
  expect(screen.getByLabelText('Delivery title')).toHaveProperty('value', 'Analysis delivery (2 files)')
  fireEvent.change(input, { target: { value: '手工填写的标题' } })
  act(() => setLocale('zh-CN'))
  expect(input).toHaveProperty('value', '手工填写的标题')
  fireEvent.change(input, { target: { value: '' } })
  act(() => setLocale('en'))
  expect(input).toHaveProperty('value', '')
  expect(release).not.toHaveBeenCalled()
})

function Artifact() {
  const { t } = useI18n()
  return <NativeDeliveryArtifact projectId="p1" deliveryTarget={{ assignmentRevision: 2 }}
    source={{ kind: 'bio_figure_png', version_id: 'v1', member_id: 'm1' }}
    name={t('UMAP 聚类图') + '.png'} />
}

it('uses the current generated filename in the delivery confirmation after a language change', async () => {
  setApiSession('csrf', 'analyst')
  const fetcher = vi.fn(async () => Response.json({ file_id: 'f1', filename: 'source.png', format: 'png' }))
  vi.stubGlobal('fetch', fetcher)
  render(<Artifact />)
  fireEvent.click(screen.getByRole('button'))
  await screen.findByText('已加入交付候选 · UMAP 聚类图.png')
  act(() => setLocale('en'))
  expect(screen.getByText('Added to delivery candidates · UMAP cluster plot.png')).toBeTruthy()
  expect(fetcher).toHaveBeenCalledOnce()
})

it('translates malformed delivery responses in both languages', async () => {
  setApiSession('csrf', 'analyst')
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
  setLocale('en')
  render(<Artifact />)
  fireEvent.click(screen.getByRole('button'))
  expect((await screen.findByRole('alert')).textContent).toBe('The delivery candidate response was invalid.')
  act(() => setLocale('zh-CN'))
  expect(screen.getByRole('alert').textContent).toBe('交付候选响应格式不正确。')
})
