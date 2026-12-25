// Writes Doclight's page breaks for every file of the Word corpus.
//   node tests/layout/tools/export-layout.mjs <folder> [name prefix...]
//   tools\word-qa\qa.ps1 layout <folder>
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const { startSession } = await import('../browser.ts')
const { cli, corpusFiles } = await import('../corpus.ts')
const [folder, ...names] = process.argv.slice(2)
if (!folder || !cli) throw new Error(folder ? 'docx2json is not built' : 'missing folder')
mkdirSync(folder, { recursive: true })
const session = await startSession()
const queue = corpusFiles(names)
const work = async (page) => {
  for (let file; (file = queue.shift());) {
    const { body, parts } = file.read()
    const layout = await page.evaluate(async ([body, parts]) => {
      await harness.open(body, parts)
      return harness.exportLayout()
    }, [body, parts])
    writeFileSync(path.join(folder, `${file.name}.json`), JSON.stringify({ file: `${file.name}.docx`, sha256: file.sha256, ...layout }))
  }
}
try {
  await Promise.all([work(session.page), session.open().then(work), session.open().then(work)])
  if (session.errors.length) console.log(session.errors.slice(0, 5).join('\n'))
} finally {
  await session.close()
}
