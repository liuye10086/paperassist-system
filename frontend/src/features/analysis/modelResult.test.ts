import {readFileSync} from 'node:fs'
import {expect, test} from 'vitest'
import {isModelResult} from './modelResult'

test('Kaplan–Meier accepts archived and exact-product results only for the survival engine', () => {
  const fixture = '../backend/tests/fixtures/figure_b07/source-bundles/828b02fb-ec71-41ed-a75f-cab93b092529.json'
  const {bundle: {result}} = JSON.parse(readFileSync(fixture, 'utf8'))
  const base = `/api/v1/projects/${result.analysis_context.plan.project_id}/files/${result.file_id}`
  expect(isModelResult(result, base)).toBe(true)
  const withEngine = (id: string) => ({...result, engine: {...result.engine, id}})
  expect(isModelResult(withEngine('survival_statistics_dataset_v2'), base)).toBe(true)
  expect(isModelResult(withEngine('survival_statistics_dataset_v3'), base)).toBe(false)
  expect(isModelResult(withEngine('regression_statistics_dataset_v1'), base)).toBe(false)
})
