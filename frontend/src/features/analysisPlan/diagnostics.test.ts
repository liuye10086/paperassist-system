import { expect, test } from 'vitest'
import { setLocale, translate } from '../../shared/i18n'
import { workflowNotice } from '../../shared/i18n/workflowMessages'
import { issueDescription, limitationDescription } from './diagnostics'

test('translates plan diagnostics by stable code and rules while retaining range data', () => {
  setLocale('en')
  expect(translate(issueDescription('numeric_precision', '数值超出安全精度或可表示范围，请修订字段或重新整理。'))).toContain('precision')
  expect(translate(limitationDescription('分析使用已确认整理版本的 C5:D10 区域，保留区域内空行；普通小数采用 binary64，可能存在浮点误差。'))).toContain('C5:D10')
  expect(translate(limitationDescription('数值最小值和最大值是观察范围，不是临床或业务合理范围。'))).toContain('observed range')
  setLocale('zh-CN')
})

test('localizes prepared-data notices in the profile and plan while keeping user text unchanged', () => {
  const filtered = '分析使用已确认整理版本的 42 条保留记录；源区域 C5:D100 仅表示坐标边界。普通小数采用 binary64，可能存在浮点误差。'
  const notices = [
    filtered,
    '分析使用已确认整理版本的 C5:D10 区域，保留区域内空行；普通小数采用 binary64，可能存在浮点误差。',
    '存在合并单元格，覆盖格未自动补值。',
    '部分字段单位尚未确认；整理确认不代表数据真实性已核验。',
  ]
  setLocale('en')
  for (const source of notices) {
    const label = workflowNotice(source, translate)
    expect(label).not.toMatch(/\p{Script=Han}/u)
    expect(translate(limitationDescription(source))).toBe(label)
  }
  expect(workflowNotice(filtered, translate)).toMatch(/42 .*C5:D100 .*binary64/)
  expect(workflowNotice('备注 ' + filtered, translate)).toBe('备注 ' + filtered)
  setLocale('zh-CN')
  for (const source of notices) expect(workflowNotice(source, translate)).toBe(source)
})
