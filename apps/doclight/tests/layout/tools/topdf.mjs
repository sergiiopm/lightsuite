// PDF and first-page picture of corpus files or of any .docx, as Doclight prints them.
//   node tests/layout/tools/topdf.mjs <folder> [name prefix or path of a .docx...]
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const { startSession } = await import('../browser.ts')
const { cli, corpusFiles } = await import('../corpus.ts')
const [folder, ...names] = process.argv.slice(2)
const paths = names.filter((name) => name.endsWith('.docx'))
const prefixes = names.filter((name) => !name.endsWith('.docx'))
const any = (source) => ({
  name: path.basename(source, '.docx'),
  read() {
    const target = path.join(folder, 'model.json')
    execFileSync(cli, [source, target], { stdio: 'ignore' })
    return JSON.parse(readFileSync(target, 'utf8'))
  },
})
mkdirSync(folder, { recursive: true })
const session = await startSession()
try {
  for (const file of [...paths.map(any), ...(prefixes.length || !paths.length ? corpusFiles(prefixes) : [])]) {
    const { body, parts } = file.read()
    await session.page.evaluate(async ([body, parts]) => { await harness.open(body, parts); void harness.print() }, [body, parts])
    await session.page.waitForFunction(() => document.documentElement.dataset.print === 'ready')
    writeFileSync(path.join(folder, `${file.name}.pdf`), await session.page.pdf({ preferCSSPageSize: true, printBackground: true }))
    await session.page.evaluate(() => harness.endPrint())
  }
} finally { await session.close() }
