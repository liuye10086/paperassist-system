import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {correlationResult} from './correlationFixtures'
import type {Result} from './StatisticsResults'
import ConfirmedRunArtifacts from './ConfirmedRunArtifacts'
vi.mock('../figure-workbench/FigureWorkbench',()=>({default:({runId}:{runId:string})=><button>{runId}</button>}))
vi.mock('../report-collections/ReportCollections',()=>({default:()=>null}))
vi.mock('../manuscripts/SendAnalysisToWriting',()=>({default:()=>null}))
vi.mock('../datasetPreparation/QualityProvenance',()=>({default:()=>null}))
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('tracks the latest completed run until a historical result is explicitly selected',async()=>{
 const props={base:'/api/v1/projects/p1/files/f1',disabled:false,onHistoricalSelection:vi.fn()}
 const first=correlationResult as Result
 const second={...first,id:'new-run'}
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({items:[first,second]})))
 const view=render(<ConfirmedRunArtifacts {...props} current={first}/>)
 expect(screen.getByRole('button',{name:first.id})).toBeTruthy()
 view.rerender(<ConfirmedRunArtifacts {...props} current={second}/>)
 expect(screen.getByRole('button',{name:second.id})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'查看历史已确认结果'}))
 fireEvent.change(await screen.findByRole('combobox'),{target:{value:first.id}})
 expect(props.onHistoricalSelection).toHaveBeenCalledWith(true)
 view.rerender(<ConfirmedRunArtifacts {...props} current={{...second,id:'third'}}/>)
 expect(screen.getByRole('button',{name:first.id})).toBeTruthy()
 expect(screen.queryByRole('button',{name:'third'})).toBeNull()
})
