// many features
const f=(n)=>c.p(`Filler ${n} `+'words of text that go on '.repeat(12));
const parts=c.plainParts({footnotes:{1:c.doc(c.p('A note '.repeat(40),{styleId:'FootnoteText'})),2:c.doc(c.p('Short note'))}, stories:{h:{kind:'header',doc:c.doc(c.p('Header text'))},f:{kind:'footer',doc:c.doc(c.p([c.text('Page '),{type:'field',attrs:{kind:'page',instr:'PAGE'},content:[c.text('1')]}]))}}});
parts.sections.final={...parts.sections.final,headers:{default:'h'},footers:{default:'f'}};
const big=(n)=>Array.from({length:n},(_,i)=>c.p('Cell line '+(i+1)));
const doc=c.doc(...c.lines(38), c.table([c.row(['Head A','Head B','Head C'],{header:true}), c.row([c.cell(big(20)),'short',c.cell(big(9))]), c.row(['a','b','c']), ...Array.from({length:60},(_,i)=>c.row(['r'+i,'x','y']))],3),
 f(1), c.p([c.text('With note'),c.footnote('1'),c.text(' and more')]), ...c.lines(30,'After'), c.p([c.text('Second'),c.footnote('2')]), c.p([c.text('before break'),{type:'pageBreak'},c.text('after break')]), c.p([c.text('end break'),{type:'pageBreak'}]), ...c.lines(5,'Last'), c.p('Shaded '.repeat(900),{shading:'DDEEFF'}));
await h.open(doc,parts);
h.layout.scrollToPage(1); 
document.querySelector('#scroller').scrollTop=1000; await new Promise(r=>setTimeout(r,100));
const L=h.layout,o=[];let prev=0;
L.pages.forEach((pg,i)=>pg.placed.forEach(pl=>{if(L.pagesOf(pl.box.index)[0]!==i)return;const el=L.elementOf(pl.box);const d=L.toStage(el.getBoundingClientRect().top)-L.tops[i]-pl.y;if(Math.abs(d-prev)>0.01){o.push([i+1,pl.box.index,+d.toFixed(3), pg.breaks.map(x=>x.at+x.gap.toFixed(3)).join()])}prev=d}));
return {o,s:h.starts(),n:L.info.pageCount, notes:Array.from({length:L.info.pageCount},(_,i)=>L.pageInfo(i+1).notes)}
