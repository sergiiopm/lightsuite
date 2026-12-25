// Differences between an exported layout (export-layout.mjs) and Word's: node diff.mjs <folder> <name prefix> [max]
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const [folder, prefix, max = 12] = process.argv.slice(2)
const file = readdirSync(folder).find((name) => name.startsWith(prefix))
const mine = JSON.parse(readFileSync(path.join(folder, file), 'utf8'))
const word = JSON.parse(readFileSync(new URL(`../../../../../tests/docx-corpus/reference/${file}`, import.meta.url), 'utf8'))
let left = +max
for (const { page, paragraph, offset } of word.breaks) {
  const got = mine.breaks.find((item) => item.page === page)
  if ((got?.paragraph !== paragraph || got?.offset !== offset) && left-- > 0) console.log('page', page, 'word', paragraph, offset, 'got', got?.paragraph, got?.offset, word.paragraphs[paragraph].text)
}
left = +max
let shift = 0
for (const row of word.paragraphs) {
  const got = mine.paragraphs.find((item) => item.i === row.i)
  if (!got) { console.log('missing', row.i, row.text); continue }
  const lines = row.lines && String(row.lines) !== String(got.lines)
  const moved = row.y !== undefined && (got.page !== row.page || Math.abs(got.y - row.y - shift) > 1.5)
  if (moved && got.page === row.page) shift = got.y - row.y
  if ((lines || moved) && left-- > 0) console.log(row.i, JSON.stringify(row.text.slice(0, 24)), `page ${row.page}/${got.page} y ${row.y}/${got.y}`, lines ? `lines ${row.lines} / ${got.lines}` : '')
}
