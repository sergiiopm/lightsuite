// Processor time (ms) of the page for opening and typing in long documents. Run it by turns with another version of the app.
//   node tests/layout/tools/cpu.mjs [times]
const { startSession } = await import('../browser.ts')
const session = await startSession()
const { page } = session
const cdp = await page.context().newCDPSession(page)
await cdp.send('Performance.enable')
const used = async () => {
  const { metrics } = await cdp.send('Performance.getMetrics')
  return 1000 * metrics.find(({ name }) => name === 'TaskDuration').value
}
const timed = async (work, arg) => {
  const before = await used()
  await page.evaluate(work, arg)
  return (await used()) - before
}
const open = async (kind) => {
  const { content } = harness
  if (kind === 'report') {
    const { doc, parts } = content.report(230)
    await harness.open(doc, parts)
  } else {
    const words = 'some words to fill the lines of a long paragraph '
    const image = (at) => ({ type: 'image', attrs: { mediaId: 'x', width: 1905000, height: 1428750, anchor: {
      hRel: 'column', vRel: 'paragraph', hOffset: at % 2 ? 0 : 3810000, vOffset: 0, wrap: 'square', behind: false, dist: { t: 0, b: 0, l: 95250, r: 95250 },
    } } })
    const blocks = Array.from({ length: 900 }, (_, at) => content.p(at % 3 ? words.repeat(8) : [image(at), content.text(words.repeat(12))]))
    await harness.open(content.doc(...blocks), content.plainParts())
  }
  harness.layout.flush()
}
const type = async (part) => {
  const { view, layout } = harness
  let at = 0
  view.state.doc.forEach((node, pos) => { if (!at && pos > view.state.doc.content.size * part && node.isTextblock && node.childCount && node.content.size > 80) at = pos + 5 })
  harness.caret(at)
  layout.scrollToPage(layout.pageAt(at))
  for (let index = 0; index < 60; index += 1) {
    view.dispatch(view.state.tr.insertText(index % 7 ? 'e' : ' ').scrollIntoView())
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
  }
}
const found = {}
const add = (name, value) => (found[name] ??= []).push(Math.round(value))
try {
  for (let time = 0; time < Number(process.argv[2] ?? 2); time += 1) {
    for (const kind of ['report', 'objects']) {
      add(`open ${kind}`, await timed(open, kind))
      add(`type ${kind}`, await timed(type, 0.5))
    }
  }
  console.log(JSON.stringify({ ...found, pages: await page.evaluate(() => harness.layout.info.pageCount) }))
  if (session.errors.length) console.log(session.errors.slice(0, 5).join('\n'))
} finally {
  await session.close()
}
