import { expect, it } from 'vitest'
import { prepareSciSettings, restoreSciSettingsDraft, sciSettingsDraft } from './sciProjectSettings'

const keywords = ['atlas', 'cell', 'sequencing', 'expression']

it('round-trips the body word range and lets the customer change or clear it', () => {
  const saved = sciSettingsDraft({article_type:'research', proposed_title:'Atlas', keywords, figure_findings:[],
    target_journal:{choice:'science', name:null}, body_length:{unit:'words', min:1800, max:2100}})
  expect(prepareSciSettings(saved)).toMatchObject({settings:{body_length:{unit:'words', min:1800, max:2100}}})
  const upperOnly = prepareSciSettings({...saved, body_length:{unit:'hanzi', min:'', max:'3000'}})
  expect('settings' in upperOnly && upperOnly.settings.body_length).toEqual({unit:'hanzi', max:3000})
  const cleared = prepareSciSettings({...saved, body_length:{unit:'words', min:'', max:''}})
  expect('settings' in cleared && !('body_length' in cleared.settings)).toBe(true)
  for (const min of ['4000', '-1', '1.5']) {
    expect(prepareSciSettings({...saved, body_length:{unit:'words', min, max:'3000'}})).toHaveProperty('error')
  }
})

it.each(['research', 'narrative_review'] as const)('saves %s intent with a selected journal and no results', article_type => {
  const result = prepareSciSettings({ ...sciSettingsDraft(), article_type, proposed_title: 'Single-cell atlas', keywords,
    target_journal: { selection: 'Nature Communications', customName: '' } })
  expect(result).toMatchObject({ settings: { article_type, proposed_title: 'Single-cell atlas',
    target_journal: { choice: 'other', name: 'Nature Communications' } } })
})

it('maps a saved journal to its preset and keeps older custom journal drafts', () => {
  const saved = sciSettingsDraft({ article_type: 'research', proposed_title: 'Atlas', keywords, figure_findings: [],
    target_journal: { choice: 'other', name: 'PLOS ONE' } })
  expect(saved.target_journal).toEqual({ selection: 'PLOS ONE', customName: '' })
  const restored = restoreSciSettingsDraft({ ...saved, target_journal: { choice: 'nature_subjournal', name: 'Nature Methods' } })
  expect(restored.target_journal).toEqual({ selection: 'other', customName: 'Nature Methods' })
})

it('saves review basics after restoring an old draft with an unfinished subsection', () => {
  const restored = restoreSciSettingsDraft({
    ...sciSettingsDraft(), article_type: 'narrative_review', proposed_title: 'Single-cell atlas', keywords,
    target_journal: { selection: 'Science', customName: '' },
    review_sections: [{ id: 'unused', heading: 'Old heading', content: '' }],
  })
  expect(prepareSciSettings(restored)).toMatchObject({ settings: {
    article_type: 'narrative_review', proposed_title: 'Single-cell atlas', review_sections: [],
  } })
})
