// Where Doclight and Word start each paragraph and break each line, for corpus files.
//   node tests/layout/tools/ys.mjs <name prefix...>
const { startSession } = await import('../browser.ts')
const { corpusFiles } = await import('../corpus.ts')
const { cloudFonts, hasCloudFonts } = await import('../office-fonts.ts')
const session = await startSession()
try {
  if (hasCloudFonts) await session.page.evaluate(([fonts]) => harness.core.declareFonts(fonts), [cloudFonts])
  for (const file of corpusFiles(process.argv.slice(2))) {
    const { body, parts } = file.read()
    const mine = await session.page.evaluate(async ([body, parts]) => {
      await harness.core.loadFonts(harness.core.usedFonts(body, parts))
      await harness.open(body, parts)
      return harness.exportLayout()
    }, [body, parts])
    let lines = 0, same = 0, far = 0
    for (const word of file.reference.paragraphs) {
      const own = mine.paragraphs[word.i]
      lines += word.lines?.length ?? 0
      same += word.lines?.filter((at) => own?.lines.includes(at)).length ?? 0
      if (own?.page === word.page && Math.abs(own.y - word.y) > Math.abs(far)) far = own.y - word.y
    }
    console.log(file.name, `${mine.pages}/${file.reference.pages} pages`, `${same}/${lines} lines`, `${far.toFixed(2)} pt at most`)
  }
} finally { await session.close() }
