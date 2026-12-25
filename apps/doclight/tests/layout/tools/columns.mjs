// Floating objects in columns against Word, document by document.
//   node tests/layout/tools/columns.mjs [-v] [name prefix...]
const { startSession } = await import('../browser.ts')
const { columnsFiles, readPages, compare } = await import('../columns/compare.ts')
const { readDocx } = await import('../corpus.ts')
const names = process.argv.slice(2).filter((name) => name !== '-v')
const verbose = process.argv.includes('-v')
const session = await startSession()
const total = { lines: 0, same: 0, placed: 0, objects: 0, right: 0 }
try {
  for (const { name, reference, read } of columnsFiles(readDocx, names, process.env.FOLDER)) {
    const { body, parts } = read()
    const got = await session.page.evaluate(readPages, [body, parts])
    const score = compare(reference, got)
    for (const key in total) total[key] += score[key]
    console.log(`${name.padEnd(30)} pages ${got.pages}/${reference.pages}  starts ${score.same}/${score.lines}  places ${score.placed}/${score.lines}  objects ${score.right}/${score.objects}  drift ${got.drift.toFixed(2)}`)
    if (verbose) console.log(score.wrong.map((line) => `    ${line}`).join('\n'))
    if (process.env.SHOTS) await session.page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true })
  }
  console.log(JSON.stringify(total))
  if (session.errors.length) console.log(session.errors.slice(0, 5).join('\n'))
} finally {
  await session.close()
}
