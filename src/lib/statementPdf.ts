import { PDFDocument } from 'pdf-lib';

// Use the same Unicode fonts as the browser for mixed Chinese and English client names.
export async function statementPdf(title:string, company:string, period:string, summary:string[][], table:string[][]) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title + ' · ' + company);
  const canvas = document.createElement('canvas');
  canvas.width=2380;
  canvas.height=1684;
  const ctx=canvas.getContext('2d');
  if (!ctx) throw new Error();
  await document.fonts.ready;
  ctx.scale(2,2);
  function line(value:string, x:number, y:number, width:number, size=12, bold=false, right=false, color='#17212c') {
    ctx.fillStyle=color;
    ctx.font=(bold?'bold ':'')+size+'px sans-serif';
    ctx.textAlign=right?'right':'left';
    ctx.fillText(value,right?x+width:x,y,width);
  }
  const widths=table[0].length===3 ? [250,250,610] : [93,125,160,88,102,80,70,80,76,83,77,76];
  // Keep wide management records readable without squeezing them into a single line.
  if(table[0].length===3){
    const split=(value:string,width:number)=>{
      ctx.font='12px sans-serif';
      const lines:string[]=[];
      let current='';
      for(const ch of value){
        if(ctx.measureText(current+ch).width>width-12){
          lines.push(current);
          current='';
        }
        current+=ch;
      }
      return [...lines,current];
    };
    table=[table[0],...table.slice(1).flatMap(row=>{
      const cells=row.map((v,j)=>split(v,widths[j]));
      return Array.from({length:Math.max(...cells.map(c=>c.length))},(_,i)=>cells.map(c=>c[i]||''));
    })];
  }
  const perPage=15;
  const pages=Math.ceil((table.length-1)/perPage);
  for(let i=0;i<pages;i++) {
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,1190,842);
    line('AiTask   /   '+title,40,53,700,23,true);
    line(period,650,53,500,14,false,true);
    line(company,40,91,1110,20,true);
    summary.forEach(([label,value],idx)=>{
      const x=40+(idx%4)*280, y=130+Math.floor(idx/4)*54;
      line(label,x,y,255,13,false,false,'#526475');
      line(value,x,y+23,255,17,true);
    });
    const entries=table.slice(1+i*perPage,1+(i+1)*perPage);
    [table[0],...entries].forEach((row,index)=>{
      let x=40;
      const y=227+index*34;
      ctx.fillStyle=index===0?'#253443':index%2?'#f0f4f8':'#ffffff';
      ctx.fillRect(x,y,1110,34);
      row.forEach((value,j)=>{
        line(value,x+4,y+22,widths[j]-8,j===2?11:12,!index,j>=5,index?'#17212c':'white');
        x+=widths[j];
      });
    });
    line('MYR',40,808,200,12,true);
    line((i+1)+' / '+pages,950,808,200,12,false,true);
    const image=await pdf.embedPng(canvas.toDataURL('image/png'));
    pdf.addPage([842,595]).drawImage(image,{x:0,y:0,width:842,height:595});
  }
  return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'});
}
