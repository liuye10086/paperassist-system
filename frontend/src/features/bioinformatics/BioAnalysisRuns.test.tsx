import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {apiFetch} from '../../shared/api/client'
import BioAnalysisRuns from './BioAnalysisRuns'
import {processedFixture,runFixture} from './spatialFixtures'

vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks();vi.useRealTimers()})
it.each(['project','run','recipe','raw'] as const)('blocks a mismatched %s binding in saved results',async mismatch=>{
 const source={...processedFixture.source,...(mismatch==='project'?{project_id:'other'}:mismatch==='run'?{analysis_run_id:'other'}:
  mismatch==='recipe'?{recipe_version_id:'other'}:{raw_source:{...runFixture.raw_source,dataset_version_id:'other'}})}
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({items:[{...runFixture,task:{...runFixture.task,status:'succeeded'},
  result_source:source}],total:1,page:1,page_size:50}))
 render(<BioAnalysisRuns projectId="p1" active resultsOnly onNavigate={vi.fn()}/>)
 await act(async()=>{})
 expect(screen.queryByRole('button',{name:'打开固定处理结果'})).toBeNull()
 expect(screen.getByRole('alert')).toBeTruthy()
})
it('polls an active result list only until a fixed result becomes available without starting any work',async()=>{
 vi.useFakeTimers()
 let complete=false
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({items:[{...runFixture,task:{...runFixture.task,status:complete?'succeeded':'running'},
  result_source:complete?processedFixture.source:null}],total:1,page:1,page_size:50}))
 const navigate=vi.fn()
 render(<BioAnalysisRuns projectId="p1" active resultsOnly onNavigate={navigate}/>)
 await act(async()=>{})
 expect(screen.queryByRole('button',{name:'打开固定处理结果'})).toBeNull()
 complete=true
 await act(async()=>vi.advanceTimersByTimeAsync(3100))
 fireEvent.click(screen.getByRole('button',{name:'打开固定处理结果'}))
 expect(navigate).toHaveBeenCalledWith({view:'bio-result',fileId:'',processedId:processedFixture.id,tab:'qc'})
 await act(async()=>vi.advanceTimersByTimeAsync(4000))
 expect(apiFetch).toHaveBeenCalledTimes(2)
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
it('offers a direct failed task link and never retries by itself',async()=>{
 vi.mocked(apiFetch).mockImplementation(async()=>Response.json({items:[{...runFixture,task:{...runFixture.task,status:'failed',display_status:'failed'}}],total:1,page:1,page_size:50}))
 render(<BioAnalysisRuns projectId="p1" active onNavigate={vi.fn()}/>)
 expect((await screen.findByRole('link',{name:'查看任务进度与恢复'})).getAttribute('href')).toBe('#project=p1&section=tasks&task='+runFixture.task.id)
 expect(vi.mocked(apiFetch).mock.calls.every(([,init])=>!init?.method)).toBe(true)
})
