import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {apiFetch} from '../../shared/api/client'
import BioMatrixPreview from './BioMatrixPreview'
vi.mock('../../shared/api/client',()=>({apiFetch:vi.fn(),getApiUserId:()=> 'owner1',onApiSessionChanged:()=>()=>{}}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('jumps independently along both axes without loading intermediate matrix pages',async()=>{
 vi.mocked(apiFetch).mockImplementation(async url=>{
  const q=new URL(String(url),'http://localhost').searchParams
  return Response.json({features:['gene-'+q.get('features_page')],observations:['cell-'+q.get('observations_page')],
   features_total:64102,observations_total:960,features_page:Number(q.get('features_page')),observations_page:Number(q.get('observations_page')),values:[[0]]})
 })
 render(<BioMatrixPreview projectId="p1" processedId="processed1"/>)
 fireEvent.click(screen.getByText('预览所选数据层'))
 const features=await screen.findByRole('navigation',{name:'特征分页'})
 fireEvent.click(within(features).getByRole('button',{name:'最后一页'}))
 expect(screen.getByText('gene-1')).toBeTruthy()
 expect(within(features).getByText('1–40，共 64102 条')).toBeTruthy()
 await screen.findByText('gene-1603')
 expect(screen.getByText('cell-1')).toBeTruthy()
 const observations=screen.getByRole('navigation',{name:'观测分页'})
 fireEvent.click(within(observations).getByRole('button',{name:'最后一页'}))
 expect(screen.getByText('cell-1')).toBeTruthy()
 await screen.findByText('cell-48')
 expect(screen.getByText('gene-1603')).toBeTruthy()
 expect(screen.getByText('0')).toBeTruthy()
 expect(vi.mocked(apiFetch)).toHaveBeenCalledTimes(3)
})
it('loads the explicitly selected processed layer while retaining stable feature identity',async()=>{vi.mocked(apiFetch).mockResolvedValue(Response.json({features:[{id:'ENSG1',symbol:'DUP'},{id:'ENSG2',symbol:'DUP'}],observations:['AA-1'],values:[[0,2.5]]}));render(<BioMatrixPreview projectId="p1" processedId="processed1"/>);fireEvent.change(screen.getByLabelText('矩阵数据层'),{target:{value:'normalized'}});fireEvent.click(screen.getByText('预览所选数据层'));await screen.findByText('ENSG2');expect(vi.mocked(apiFetch).mock.calls[0][0]).toContain('layer=normalized');expect(screen.getByText('2.5')).toBeTruthy();expect(screen.getAllByText('DUP')).toHaveLength(2)})
