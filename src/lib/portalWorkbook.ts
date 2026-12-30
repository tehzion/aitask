import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationships=(type:string,target:string)=>`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNS}/${type}" Target="${target}"/></Relationships>`;
const escapeXml=(s:string)=>Array.from(s).filter(c=>c>=' ' || '\t\n\r'.includes(c)).join('').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

// A single sheet of literal text. Never turn customer input into Excel formulas.
export function workbook(rows:string[][]) {
  const xml=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,j)=>
    `<c r="${String.fromCharCode(65+j)}${i+1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
  ).join('')+'</row>').join('');
  const bytes=zipSync({
    '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels':strToU8(relationships('officeDocument','xl/workbook.xml')),
    'xl/workbook.xml':strToU8(`<workbook xmlns="${sheetNS}" xmlns:r="${relNS}"><sheets><sheet name="AiTask" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels':strToU8(relationships('worksheet','worksheets/sheet1.xml')),
    'xl/worksheets/sheet1.xml':strToU8(`<worksheet xmlns="${sheetNS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="12" width="26" customWidth="1"/></cols><sheetData>${xml}</sheetData></worksheet>`),
  });
  return new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

export async function readTemplate(file:File) {
  if (file.size>2_000_000) throw Error();
  let size=0;
  const files=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>{
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(entry.name) && entry.name!=='xl/worksheets/sheet1.xml') throw Error();
    if (!['xl/worksheets/sheet1.xml','xl/sharedStrings.xml'].includes(entry.name)) return false;
    size+=entry.originalSize;
    if (size>6_000_000) throw Error();
    return true;
  }});
  function parse(path:string) {
    const text=strFromU8(files[path]);
    if (/<!DOCTYPE/i.test(text)) throw Error();
    const doc=new DOMParser().parseFromString(text,'application/xml');
    if (doc.querySelector('parsererror, f')) throw Error();
    return doc;
  }
  const shared='xl/sharedStrings.xml' in files ? Array.from(parse('xl/sharedStrings.xml').querySelectorAll('si'),n=>n.textContent||'') : [];
  const rows=parse('xl/worksheets/sheet1.xml').querySelectorAll('sheetData > row');
  if (!rows.length || rows.length>5001) throw Error();
  const result:string[][]=[];
  let last=0;
  for (const row of Array.from(rows)){
    const number=Number(row.getAttribute('r') || last+1);
    if (!Number.isInteger(number) || number<=last || number>5001) throw Error();
    last=number;
    const data:string[]=[];
    for (const cell of Array.from(row.querySelectorAll('c'))) {
      const raw=cell.querySelector('v')?.textContent || '';
      const type=cell.getAttribute('t');
      const value=type==='s'?shared[Number(raw)]:type==='inlineStr'?cell.querySelector('is')?.textContent:raw;
      if (type==='e' || value==null) throw Error();
      if (!value.trim()) continue;
      const ref=cell.getAttribute('r')||'';
      if (!/^[A-Z]\d+$/.test(ref)) throw Error();
      const column=ref.charCodeAt(0)-65;
      if(Number(ref.slice(1))!==number || data[column]!==undefined) throw Error();
      data[column]=value.trim();
    }
    if(data.length) result[number-1]=data;
  }
  if(!result[0]) throw Error();
  return result;
}

export function download(blob:Blob,name:string) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name;
  a.click();
  window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
