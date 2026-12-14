import {parse} from 'csv-parse/browser/esm/sync'

function table(text:string,delimiter:string){
 const [fields,...rows]=parse(text,{delimiter,bom:true,skip_empty_lines:true})
 if(!fields||fields.length<2||!rows.length)throw Error('empty table')
 const columns=fields.map(value=>value.trim())
 if(columns.includes('')||new Set(columns).size!==columns.length)throw Error('ambiguous columns')
 return {columns,rows}
}

export function readCellLabelTable(text:string,delimiter:string,observations:string){
 const source=table(text,delimiter)
 const fixed=table(observations,'\t')
 const barcode=fixed.columns.indexOf('barcode'),kept=fixed.columns.indexOf('kept')
 if(barcode<0||kept<0)throw Error('missing observation columns')
 const retained=new Map(fixed.rows.map(row=>[row[barcode],row[kept].toLowerCase()==='true']))
 return {...source,retained}
}

export type CellLabelTable=ReturnType<typeof readCellLabelTable>
