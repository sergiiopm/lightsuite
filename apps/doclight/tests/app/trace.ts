/**
 * Where the time of a key goes, from a Chromium trace of the built app. Compares builds under the
 * same load: the runs alternate, and the figures are processor time of the main thread.
 *   npx vite build --minify false --sourcemap --outDir <folder>
 *   node tests/app/trace.ts <folder> [<other folder>] [--rounds 3] [--profile] [--accessible] [--ends] [--names] [--bare]
 *
 * With --bare the last build runs with the interface hidden, to know how much of the rest is its own.
 *
 * "until paint" goes from the key to the commit of its frame. "after" is the rest until the next key.
 */
import { readFile } from "node:fs/promises";
import { SourceMap } from "node:module";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { preview } from "vite";
import { app } from "./session.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const rounds = Number(args[args.indexOf("--rounds") + 1]) || 3;
const builds = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--rounds");
const PLACES = ["body", "list", "cell", ...(flag("--ends") ? ["start", "end"] : [])];
const KEYS = 48;
const WAIT = 45;

interface Json { type: string; attrs?: Record<string, unknown>; content?: Json[]; marks?: Json[]; text?: string }
/** The longest document has no comments, so the margin would have nothing to do. */
async function documentWithNotes(): Promise<string> {
  const file = JSON.parse(await readFile(path.join(app, "src-tauri/fixtures/60-300-pages-en.json"), "utf8"));
  let count = 0;
  const blocks = file.body.content as Json[];
  const size = (node: Json): number => node.text?.length ?? (node.content ? 2 + node.content.reduce((total, child) => total + size(child), 0) : 1);
  const total = blocks.reduce((sum, block) => sum + size(block), 0);
  let before = 0;
  const starts = blocks.map((block) => (before += size(block)) - size(block));
  const half = starts.findIndex((start) => start >= total / 2);
  const near = [half, blocks.findIndex((block, index) => index >= half && block.type === "table"), starts.findIndex((start) => start >= total * 0.02), starts.findIndex((start) => start >= total * 0.97)];
  const left = near.map(() => 6);
  // Some all over the document, and some beside each place where the test types.
  blocks.forEach((block, index) => {
    const text = block.type === "paragraph" && block.content?.find((node) => node.type === "text" && node.text!.length > 10);
    const place = near.findIndex((start, at) => left[at] > 0 && index >= start - 3 && index < start + 25);
    if (!text || (place < 0 && index % 200 !== 30)) return;
    if (place >= 0) left[place] -= 1;
    const id = String(count++);
    text.marks = [...(text.marks ?? []), { type: "comment", attrs: { id } }];
    file.parts.comments[id] = {
      id, parentId: null, author: "Nora Whitfield", initials: "NW", date: "2026-01-15T09:00:00Z", resolved: false,
      doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `Please check point ${id}.` }] }] },
    };
  });
  return JSON.stringify(file);
}

interface TraceEvent { name: string; cat: string; ph: string; ts: number; dur?: number; tdur?: number; tts?: number; pid: number; tid: number; args: Record<string, any> }
const KINDS: [string, RegExp][] = [
  ["style", /^(UpdateLayoutTree|Document::updateStyle|ParseAuthorStyleSheet|Document::recalcStyle)$/],
  ["layout", /^(Layout|LocalFrameView::performLayout)$/],
  ["paint", /^(PrePaint|Paint|Layerize|UpdateLayer|Commit|CompositeLayers|UpdateLayerTree|IntersectionObserverController::computeIntersections|HitTest)$/],
  ["accessibility and input", /SyncSelection|AXObjectCache|[aA]ccessibility|TextInputState|InputMethodController|SpellCheck|ImeText|updateSelectionBounds|UpdateTextInput/],
  ["scripts", /^(FunctionCall|EvaluateScript|RunMicrotasks|EventDispatch|FireAnimationFrame|TimerFire|FireIdleCallback|v8\.callFunction|V8\..*|MinorGC|MajorGC|ResizeObserver.*|HandlePostMessage)$/],
];
const NAMES = [...KINDS.map(([name]) => name), "browser"];
type Row = { until: Record<string, number>; after: Record<string, number>; wall: number };

/** Own processor time of every event, given to the nearest kind above it. */
function readTrace(events: TraceEvent[]): Row[] {
  const typed = events.filter((event) => event.name === "EventDispatch" && event.args.data?.type === "keydown");
  const { pid, tid } = typed[0];
  const main = events.filter((event) => event.pid === pid && event.tid === tid && event.ph === "X").sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
  const starts = typed.map(({ ts }) => ts);
  const commits = main.filter(({ name }) => name === "Commit");
  const rows: Row[] = starts.map((start, index) => {
    const next = starts[index + 1] ?? start + 60_000;
    const commit = commits.find(({ ts }) => ts > start && ts < next);
    return { until: {}, after: {}, wall: commit ? (commit.ts + commit.dur! - start) / 1000 : NaN };
  });
  const paints = rows.map(({ wall }, index) => starts[index] + wall * 1000);
  const stack: { end: number; kind: string }[] = [];
  const own = new Map<TraceEvent, { time: number; kind: string }>();
  const parents: TraceEvent[] = [];
  for (const event of main) {
    while (stack.length && stack.at(-1)!.end <= event.ts) { stack.pop(); parents.pop(); }
    const kind = KINDS.find(([, test]) => test.test(event.name))?.[0] ?? stack.at(-1)?.kind ?? "browser";
    const time = event.tdur ?? 0;
    own.set(event, { time, kind });
    const parent = parents.at(-1);
    if (parent) own.get(parent)!.time -= time;
    stack.push({ end: event.ts + (event.dur ?? 0), kind });
    parents.push(event);
  }
  let at = 0;
  for (const [event, { time, kind }] of own) {
    // The task that delivers the key starts a little before the event.
    const moment = event.ts + (event.dur ?? 0) / 2;
    while (at + 1 < starts.length && moment >= starts[at + 1] - 300) at += 1;
    if (moment < starts[0] - 300) continue;
    const part = moment <= paints[at] ? rows[at].until : rows[at].after;
    if (part === rows[at].until && at > 2) names[`${kind}: ${event.name}`] = (names[`${kind}: ${event.name}`] ?? 0) + Math.max(0, time) / 1000 / rows.length;
    part[kind] = (part[kind] ?? 0) + Math.max(0, time) / 1000;
  }
  return rows.slice(3);
}

const names: Record<string, number> = {};
const sum = (part: Record<string, number>) => Object.values(part).reduce((total, value) => total + value, 0);
const at = (list: number[], part: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))] ?? NaN;
const ms = (value: number) => value.toFixed(1).padStart(6);

async function profileOf(profile: { nodes: any[]; samples: number[]; timeDeltas: number[] }, folder: string, keys: number) {
  const maps = new Map<string, SourceMap | null>();
  const parent = new Map<number, number>();
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const place = new Map<number, string>();
  for (const node of profile.nodes) {
    const { url, lineNumber, columnNumber, functionName } = node.callFrame;
    let file = "";
    if (url.includes("/assets/")) {
      const name = url.split("/").at(-1);
      if (!maps.has(name)) maps.set(name, new SourceMap(JSON.parse(await readFile(path.join(folder, "assets", `${name}.map`), "utf8"))));
      file = (maps.get(name)!.findEntry(lineNumber, columnNumber) as { originalSource?: string }).originalSource ?? "";
      file = file.replace(/^.*node_modules\//, "").replace(/^.*\/src\//, "src/");
    }
    place.set(node.id, `${file} ${functionName || "(anonymous)"}`);
  }
  const own: Record<string, number> = {};
  const whole: Record<string, number> = {};
  profile.samples.forEach((id, index) => {
    const time = profile.timeDeltas[index] / 1000 / keys;
    const name = place.get(id)!;
    if (/\((idle|program)\)/.test(name)) return;
    own[name] = (own[name] ?? 0) + time;
    const seen = new Set<string>();
    for (let node: number | undefined = id; node !== undefined; node = parent.get(node)) seen.add(place.get(node)!);
    for (const one of seen) if (one.startsWith("src/")) whole[one] = (whole[one] ?? 0) + time;
  });
  void nodes;
  const list = (from: Record<string, number>, count: number) => Object.entries(from).sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, time]) => `  ${time.toFixed(2)} ${name}`).join("\n");
  console.log(`own time per key\n${list(own, 22)}\nwith what they call\n${list(whole, 60)}`);
}

const content = await documentWithNotes();
const servers = await Promise.all(builds.map((outDir) => preview({ root: app, configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" })));
const launch = (): Promise<Browser> => chromium.launch({
  ...(process.env.DOCLIGHT_CHROMIUM && { executablePath: process.env.DOCLIGHT_CHROMIUM }), args: flag("--accessible") ? ["--force-renderer-accessibility"] : [],
});
const results = builds.map(() => ({} as Record<string, Row[]>));

async function run(index: number, last: boolean) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "es-ES" });
    page.on("pageerror", (error) => console.log("ERROR", error.message));
    await page.route("**/src-tauri/fixtures/**", (route) => {
      const { pathname } = new URL(route.request().url());
      return pathname.endsWith("60-300-pages-en.json") ? route.fulfill({ contentType: "application/json", body: content }) 
        : route.fulfill({ path: path.join(app, pathname) }).catch(() => route.fulfill({ status: 404 }));
    });
    await page.goto(`${servers[index].resolvedUrls!.local[0]}?open=60-300-pages-en.docx`);
    await page.waitForSelector(".scroll:not(.is-hidden) .dl-sheet", { timeout: 30_000 });
    const bare = flag("--bare") && index === builds.length - 1;
    if (bare) await page.addStyleTag({ content: "header, aside, footer, nav, .bar, .outline, .status, [class*=fx-m] { display: none !important }" });
    await page.waitForTimeout(2500);
    const cdp = await page.context().newCDPSession(page);
    for (const place of PLACES) {
      await page.evaluate((where) => {
        const view = document.querySelector(".scroll:not(.is-hidden) .dl-stage > .ProseMirror") as HTMLElement & { editor: any };
        const { state } = view.editor;
        let found = -1;
        state.doc.descendants((node: any, pos: number, parent: any) => {
          if (found >= 0) return false;
          if (pos < state.doc.content.size * (where === "start" ? 0.02 : where === "end" ? 0.97 : 0.5) || node.type.name !== "paragraph") return true;
          const inCell = parent.type.name === "tableCell";
          if (inCell === (where === "cell") && node.childCount === 1 && node.textContent.length > (inCell ? 2 : 60) && !node.attrs.numbering) found = pos + Math.min(9, node.content.size);
          return true;
        });
        view.editor.commands.setTextSelection(found);
        view.editor.commands.focus();
        view.editor.commands.scrollIntoView();
      }, place);
      if (place === "list") await page.keyboard.press("Control+Shift+L");
      await page.waitForTimeout(1200);
      const state = await page.evaluate(() => [document.querySelector(".tools")!.getAttribute("data-context"), document.querySelectorAll(".outline button").length, document.querySelectorAll("[class*=fx-note], [class*=fx-marker]").length]);
      if (last) console.log(place, "bar", state[0], "| headings", state[1], "| notes", state[2]);
      const type = async () => {
        for (let key = 0; key < KEYS; key += 1) {
          const letter = "the quick brown fox "[key % 20];
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: letter, key: letter, unmodifiedText: letter });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: letter });
          await page.waitForTimeout(WAIT);
        }
      };
      if (flag("--profile")) {
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
        await cdp.send("Profiler.start");
        await type();
        const { profile } = await cdp.send("Profiler.stop");
        console.log(`\n== ${place}`);
        await profileOf(profile as never, builds[index], KEYS);
        continue;
      }
      await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink", "accessibility", "toplevel", "v8"] });
      await type();
      const { traceEvents } = JSON.parse((await browser.stopTracing()).toString());
      (results[index][place] ??= []).push(...readTrace(traceEvents));
    }
  } finally {
    await browser.close();
  }
}

try {
  const turns = flag("--profile") ? 1 : rounds;
  for (let round = 0; round < turns; round += 1) {
    const order = builds.map((_, index) => index);
    if (round % 2) order.reverse();
    for (const index of order) await run(index, round === 0);
  }
  if (!flag("--profile")) for (const place of PLACES) {
    results.forEach((result, index) => {
      const rows = result[place];
      const label = `${place} ${path.basename(builds[index])}${flag("--bare") && index === builds.length - 1 ? " bare" : ""}`.padEnd(18);
      const totals = rows.map(({ until }) => sum(until));
      console.log(label, "until paint, processor p50", ms(at(totals, 0.5)), "p95", ms(at(totals, 0.95)), "| clock p50", ms(at(rows.map(({ wall }) => wall), 0.5)), "p95", ms(at(rows.map(({ wall }) => wall), 0.95)), "| keys", rows.length);
      for (const part of ["until", "after"] as const) {
        console.log(`   ${part.padEnd(6)}`, NAMES.map((name) => `${name} ${(rows.reduce((total, row) => total + (row[part][name] ?? 0), 0) / rows.length).toFixed(1)}`).join(", "));
      }
      console.log("   after, p95 processor", ms(at(rows.map(({ after }) => sum(after)), 0.95)));
    });
  }
  if (flag("--names")) console.log(Object.entries(names).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([name, time]) => `${time.toFixed(2)} ${name}`).join("\n"));
} finally {
  await Promise.all(servers.map((server) => server.close()));
}
