import {readFileSync} from 'node:fs'
const {startSession}=await import('../browser.ts')
const s=await startSession();const p=s.page
try{
await p.evaluate(async([css,ARGPAGES])=>{const c=harness.content,h=harness;const r=c.report(+(document.title=ARGPAGES));await h.open(r.doc,r.parts);if(css){const st=document.createElement('style');st.textContent=css;document.head.append(st)}
const L=h.layout;let i=ARGPAGES*6;while(L.boxes[i].kind!=='text'||L.boxes[i].notes.length||L.pagesOf(i).length>1||L.boxes[i].h<60)i++;L.scrollToPage(L.pagesOf(i)[0]+1);h.caret(L.boxes[i].pos+8)},[process.env.CSS??''].concat([+(process.env.PAGES??230)]))
const cdp=await p.context().newCDPSession(p)
await s.browser.startTracing(p,{categories:['devtools.timeline','disabled-by-default-devtools.timeline']})
await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:200});await cdp.send('Profiler.start')
const N=100;
await p.evaluate(async N=>{for(let i=0;i<N;i++){harness.view.dispatch(harness.view.state.tr.insertText(i%7?'e':' ').scrollIntoView());await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,3)))}},N)
const {profile}=await cdp.send('Profiler.stop');const tr=JSON.parse((await s.browser.stopTracing()).toString())
const sum={};for(const e of tr.traceEvents)if(e.ph==='X'&&/Layout|UpdateLayoutTree|Paint|Layerize|Commit|HitTest|IntersectionObserver|RasterTask|EvaluateScript|FunctionCall|RunMicrotasks/.test(e.name))sum[e.name]=(sum[e.name]??0)+e.dur/1000/N
console.log(Object.fromEntries(Object.entries(sum).filter(x=>x[1]>.05).map(([k,v])=>[k,+v.toFixed(2)])))
const self={},dt=profile.timeDeltas,by=new Map(profile.nodes.map(n=>[n.id,n]));profile.samples.forEach((id,i)=>{const n=by.get(id);const k=n.callFrame.functionName+' '+n.callFrame.url.split('/').slice(-2).join('/')+':'+n.callFrame.lineNumber;self[k]=(self[k]??0)+dt[i]/1000/N})
console.log(Object.entries(self).sort((a,b)=>b[1]-a[1]).slice(0,22).map(([k,v])=>v.toFixed(2)+' '+k).join('\n'))
}finally{console.log(s.errors.slice(0,3).join('\n'));await s.close()}
