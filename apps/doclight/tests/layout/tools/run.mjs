// usage: node run.mjs script.js  -> evaluates the file body in the harness page; prints JSON; screenshot to script.png
import {readFileSync} from 'node:fs'
const {startSession}=await import('../browser.ts')
const f=process.argv[2];const s=await startSession()
try{const out=await s.page.evaluate(`(async()=>{const c=harness.content;const h=harness;${readFileSync(f,'utf8')}})()`)
console.log(JSON.stringify(out,null,1)?.replace(/\n\s{4,}/g,' '));await s.page.screenshot({path:f.replace(/\.js$/,'.png')})}catch(e){console.log(e.message.slice(0,1500))}
finally{console.log(s.errors.slice(0,5).join('\n').slice(0,3000));await s.close()}
