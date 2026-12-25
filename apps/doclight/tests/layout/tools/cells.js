// Typing in a table cell: per key, script + layout, and pages laid out again.
const chan=()=>new Promise(r=>{const m=new MessageChannel();m.port1.onmessage=r;m.port2.postMessage(0)});
const q=(v,p)=>+[...v].sort((a,b)=>a-b)[Math.floor(v.length*p)].toFixed(1);
async function type(pos,n=60){h.caret(pos);const L=h.layout;L.scrollToPage(L.pageAt(pos));await new Promise(r=>setTimeout(r,500));const s={...L.stats},v=[],w=[],g=[];
 for(let i=0;i<n;i++){const a=performance.now();h.view.dispatch(h.view.state.tr.insertText(i%7?'e':' ').scrollIntoView());const d=performance.now();await null;await null;const e=performance.now();document.body.offsetHeight;const b=performance.now();v.push(b-a);w.push(d-a);g.push(e-d);await new Promise(r=>requestAnimationFrame(r))}
 return {total:[q(v,.5),q(v,.95)],dispatch:[q(w,.5),q(w,.95)],layout:[q(g,.5),q(g,.95)],pages:(L.stats.pagesLaid-s.pagesLaid)/n,measured:(L.stats.boxesMeasured-s.boxesMeasured)/n,runs:(L.stats.runs-s.runs)/n,page:L.pageAt(pos),of:L.info.pageCount}}
const cellAt=(frac)=>{let p=-1;const d=h.view.state.doc,m=d.content.size*frac;d.descendants((n,pos)=>{if(p>=0)return false;if(n.type.name==='tableCell'&&pos>m)p=pos+2;return p<0});return p};
const out={};
const r=c.report(230);await h.open(r.doc,r.parts);out.report=await type(cellAt(.5));
const big=(rows,extra)=>c.doc(...c.lines(10),c.table([c.row(['Head','B','C'],{header:true}),...Array.from({length:rows},(_,i)=>c.row(['r'+i,'words of text that go on '.repeat(1+i%5),'z']))],3),...c.lines(extra));
for(const n of [100,500,1500]){await h.open(big(n,50),c.plainParts());out['rows'+n]=await type(cellAt(.5))}
return out
