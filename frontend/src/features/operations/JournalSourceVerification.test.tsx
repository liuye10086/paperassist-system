import {cleanup,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import JournalSourceVerification from './JournalSourceVerification'
import {setLocale} from '../../shared/i18n'
afterEach(()=>{cleanup();setLocale('zh-CN')})
it('keeps null verification unknown and synthetic provenance visible, and renders an actual source date in English',()=>{setLocale('en');render(<JournalSourceVerification sources={[{id:'synthetic',verified_on:null,verification_scope:'synthetic_material_only',official_verification:'not_established'},{id:'official_local',verified_on:'2026-10-20',verification_scope:'local_source_record_only',official_verification:'not_established'}]}/>);expect(screen.getByText('Verification date unknown')).toBeTruthy();expect(screen.getByText(/Synthetic material only/)).toBeTruthy();expect(screen.getByText('2026-10-20')).toBeTruthy();expect(screen.getByText('Local records only. No official online verification has been established.')).toBeTruthy()})
