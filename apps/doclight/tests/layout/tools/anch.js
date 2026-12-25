const parts=c.plainParts();const emu=x=>Math.round(x*9525);
const sh=(anchor,w=150,hh=120)=>({type:'shape',attrs:{geometry:'rect',width:emu(w),height:emu(hh),fill:'88AADD',anchor}});
const T='Text that flows around the object placed on the page and keeps going. ';
const d={t:0,r:emu(12),b:0,l:emu(12)};
await h.open(c.doc(c.p(T.repeat(5)),c.p([sh({wrap:'square',hRel:'column',hAlign:'right',vRel:'paragraph',vOffset:emu(30),dist:d}),c.text(T.repeat(8))]),c.p(T.repeat(6)),
 c.p([sh({wrap:'square',hRel:'column',hOffset:0,vRel:'paragraph',vOffset:0,dist:d}),c.text(T.repeat(3))]),c.p(T.repeat(4)),
 c.p([sh({wrap:'topAndBottom',hRel:'margin',hAlign:'center',vRel:'paragraph',vOffset:emu(20),dist:d},200,60),c.text(T.repeat(5))]),c.p(T.repeat(3)),
 c.p([sh({wrap:'none',behind:true,hRel:'page',hOffset:emu(20),vRel:'page',vOffset:emu(20)},80,80),sh({wrap:'none',hRel:'page',hAlign:'right',vRel:'page',vAlign:'top'},60,60),c.text('Anchor para')]),...c.lines(40)),parts);
const st=document.createElement('style');st.textContent='.dl-shape{background:#8ad8}';document.head.append(st);
return {a:h.layout.audit(),n:h.layout.info.pageCount,stats:h.layout.stats,ex:h.layout.exclusions.map(e=>e.key)}
