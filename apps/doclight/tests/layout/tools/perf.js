const r=c.report(230); // ~300 pages
await h.open(r.doc,r.parts); const L=h.layout; const t={...h.timings};
const out={t,pages:L.info.pageCount,blocks:L.boxes.length,stats:{...L.stats},audit:L.audit(),nodes:document.querySelectorAll('*').length};
const chan=()=>new Promise(r=>{const m=new MessageChannel();m.port1.onmessage=r;m.port2.postMessage(0)});
async function type(block,n){const pos=L.boxes[block].pos+8;h.caret(pos);await chan();const js=[],all=[];
 for(let i=0;i<n;i++){const ch=i%7?'e':' ';await new Promise(r=>setTimeout(r,2));const a=performance.now();h.view.dispatch(h.view.state.tr.insertText(ch).scrollIntoView());await null;await null;const b=performance.now();
  document.body.offsetHeight;js.push(b-a);
  const x=await new Promise(res=>requestAnimationFrame(()=>{const s=performance.now();const m=new MessageChannel();m.port1.onmessage=()=>res(performance.now()-s);m.port2.postMessage(0)}));all.push(b-a+x)}
 const q=(v,p)=>+v.sort((a,b)=>a-b)[Math.floor(v.length*p)].toFixed(2);return {js:[q(js,.5),q(js,.95),q(js,1-1/n)],withPaint:[q(all,.5),q(all,.95),q(all,1-1/n)]}}
const plain=(from)=>{let i=from;while(L.boxes[i].kind!=='text'||L.boxes[i].notes.length||L.pagesOf(i).length>1||L.boxes[i].h<60)i++;return i};
const split=(from)=>{let i=from;while(L.boxes[i].kind!=='text'||L.pagesOf(i).length<2)i++;return i};
L.scrollToPage(5);await new Promise(r=>setTimeout(r,50));
let s0={...L.stats};out.start=await type(plain(40),150);
const mid=plain(1500);L.scrollToPage(L.pagesOf(mid)[0]+1);await new Promise(r=>setTimeout(r,50));out.middle=await type(mid,150);
const sp=split(1500);L.scrollToPage(L.pagesOf(sp)[0]+1);await new Promise(r=>setTimeout(r,50));out.split=await type(sp,100);
out.after={...L.stats,b:s0};out.audit2=L.audit();return out;
