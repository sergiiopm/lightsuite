// Opening about 300 pages, five times: editor, first page and all pages, ms.
const r=c.report(230),out=[];
for(let i=0;i<5;i++){await h.open(r.doc,r.parts);out.push(Object.values(h.timings).map(Math.round).join(' '));await new Promise(r=>setTimeout(r,300))}
return out
