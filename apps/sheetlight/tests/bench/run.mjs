/**
 * The whole benchmark in one command: `npm run bench`.
 *
 * Builds the app and the engine benchmark, runs the engine benchmark
 * (src-tauri/benches/engine.rs) and then measures the app itself: cold start,
 * idle memory, opening a big workbook, and scrolling it.
 *
 *   npm run bench                 everything, with the build of tests and betas
 *   npm run bench -- --published  with the build that is published (building takes over 10 minutes)
 *   npm run bench -- --app        only the app; --engine only the engine
 *   npm run bench -- --no-build   with what was built the last time
 *   npm run bench -- --jobs 6     threads to build with
 *
 * The app measured has its own identifier (`com.sheetlight.bench`), its own
 * browser data in a temporary folder and a window out of the screen, so it
 * neither touches nor is touched by an installed Sheetlight. Only the
 * processes started here are closed.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { cpus, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const rust = path.join(root, "src-tauri");
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const published = has("--published");
const profile = published ? "published" : "release";
const jobs = has("--jobs") ? args[args.indexOf("--jobs") + 1] : String(Math.max(1, cpus().length - 2));
const RUNS = 5;

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const percentile = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];

function build() {
  console.log(`Building (profile ${profile})…`);
  const started = Date.now();
  // One string: npm is a .cmd file on Windows.
  if (spawnSync("npm run build", { cwd: root, stdio: ["ignore", "ignore", "inherit"], shell: true }).status !== 0) throw new Error("the frontend does not build");
  const config = {
    identifier: "com.sheetlight.bench",
    app: { windows: [{ label: "main", title: "Sheetlight bench", width: 1280, height: 860, x: -4000, y: 100, focus: false, skipTaskbar: true, decorations: false, shadow: true }] },
  };
  const out = spawnSync(
    "cargo",
    ["build", "-j", jobs, "--release", "--features", "tauri/custom-protocol", "--bin", "sheetlight", "--bench", "engine", "--target-dir", "target/bench", "--message-format", "json-render-diagnostics"],
    { cwd: rust, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, TAURI_CONFIG: JSON.stringify(config), ...(published && { CARGO_PROFILE_RELEASE_LTO: "fat", CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "1" }) }, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  if (out.status !== 0) throw new Error("cargo build failed");
  const programs = {};
  for (const line of out.stdout.split("\n")) {
    if (!line.includes('"executable":"')) continue;
    const { target, executable } = JSON.parse(line);
    programs[target.name] = executable;
  }
  console.log(`Built in ${Math.round((Date.now() - started) / 1000)} s`);
  writeFileSync(programsFile, JSON.stringify(programs));
}

const programsFile = path.join(rust, "target", `bench-${profile}.json`);

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** The devtools protocol of the only page of the app. */
class Page {
  static async open(port, deadline) {
    while (Date.now() < deadline) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl && !t.url.startsWith("about:"));
        if (page) {
          const socket = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((resolve, reject) => {
            socket.onopen = resolve;
            socket.onerror = () => reject(new Error("the page does not answer"));
          });
          return new Page(socket);
        }
      } catch {
        // Not listening yet.
      }
      await sleep(50);
    }
    throw new Error("the app did not open its page");
  }

  constructor(socket) {
    this.socket = socket;
    this.waiting = new Map();
    this.last = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      const pending = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error) pending?.reject(new Error(message.error.message));
      else pending?.resolve(message.result);
    };
  }

  send(method, params = {}) {
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async until(expression, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const value = await this.eval(expression);
      if (value) return value;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${expression}`);
  }
}

/** Starts the app and calls `use(page, started, pid)`. Closes it afterwards. */
async function withApp(program, files, data, use) {
  const port = await freePort();
  const env = {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: data,
    // Out of the screen it has to draw as if it were seen.
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding`,
  };
  const started = Date.now();
  const app = spawn(program, files, { env, stdio: "ignore" });
  const exited = new Promise((resolve) => app.once("exit", resolve));
  try {
    const page = await Page.open(port, Date.now() + 30_000);
    const result = await use(page, started, app.pid);
    page.socket.close();
    return result;
  } finally {
    // Its browser processes close with it.
    app.kill();
    await exited;
    await sleep(700);
  }
}

/** Milliseconds from the start of the process until a sheet was drawn whole, the one of `file` when given. */
async function drawn(page, started, file) {
  const marks = `performance.getEntriesByName("sheetlight:sheet-drawn")`;
  await page.until(`${marks}.length > 0`, 60_000);
  if (file) {
    await page.until(`document.body.innerText.includes(${JSON.stringify(path.parse(file).name)})`, 60_000);
    // An empty sheet may have been drawn before it.
    await sleep(3000);
  }
  return (await page.eval(`performance.timeOrigin + ${marks}.at(-1).startTime`)) - started;
}

/** Memory of a process and its descendants, in MB: private, and working set (which counts shared pages several times). */
function memory(pid) {
  const script = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$ids = @(${pid}); do { $n = $ids.Count; $ids += @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId }) } while ($ids.Count -gt $n)
$p = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess }
"$(($p | Measure-Object WorkingSetPrivate -Sum).Sum) $(($p | Measure-Object WorkingSet -Sum).Sum) $($p.Count) $(($p | Where-Object { $_.IDProcess -eq ${pid} }).WorkingSetPrivate)"`;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" });
  const [own, all, processes, app] = out.trim().split(" ").map(Number);
  return { own: own / 1e6, all: all / 1e6, processes, app: app / 1e6 };
}

/** Turns the wheel for a while and gives the time between frames. */
async function scroll(page) {
  await page.eval(`(() => {
    const times = (window.__frames = []);
    const step = (t) => { times.push(t); window.__raf = requestAnimationFrame(step); };
    window.__raf = requestAnimationFrame(step);
  })()`);
  const { x, y } = await page.eval(`(() => { const r = document.querySelector(".sl-grid-scroller").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const top = await page.eval(`document.querySelector(".sl-grid-scroller").scrollTop`);
  const end = Date.now() + 4000;
  while (Date.now() < end) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 240 });
    await sleep(8);
  }
  const { frames, bottom } = await page.eval(`(() => { cancelAnimationFrame(window.__raf); return { frames: window.__frames, bottom: document.querySelector(".sl-grid-scroller").scrollTop }; })()`);
  if (!(bottom > top)) throw new Error("the grid did not scroll");
  const gaps = frames.slice(1).map((t, i) => t - frames[i]);
  return { fps: (1000 * gaps.length) / (frames.at(-1) - frames[0]), p95: percentile(gaps, 0.95), late: gaps.filter((g) => g > 25).length / gaps.length };
}

async function measureApp(program) {
  const rows = [];
  const row = (name, target, value, unit, ok, detail) => rows.push({ name, target, value, unit, verdict: ok === null ? "info" : ok ? "PASS" : "FAIL", detail });
  const data = mkdtempSync(path.join(tmpdir(), "sheetlight-bench-"));
  try {
    console.log("Measuring the app…");
    // The first start creates the browser's data, which happens once per installation.
    const first = await withApp(program, [], data, (page, started) => drawn(page, started));
    const starts = [];
    let idle;
    for (let i = 0; i < RUNS; i++) {
      starts.push(
        await withApp(program, [], data, async (page, started, pid) => {
          const ms = await drawn(page, started);
          if (i === RUNS - 1) {
            page.socket.close();
            await sleep(8000);
            idle = memory(pid);
          }
          return ms;
        }),
      );
    }
    row("start", "< 1000 ms", median(starts), "ms", median(starts) < 1000, `from starting the program to an empty sheet drawn; ${RUNS} starts, slowest ${Math.max(...starts).toFixed(0)} ms, first one with no browser data ${first.toFixed(0)} ms`);
    row("idle memory", "< 150 MB", idle.own, "MB", idle.own < 150, `private working set of ${idle.processes} processes, ${idle.app.toFixed(0)} MB of them the program and the rest WebView2; working set with shared pages ${idle.all.toFixed(0)} MB`);
    for (const [name, file] of [["100k x 20 .xlsx", "100000-big_100k.xlsx"], ["1M row CSV", "1000000-big_1M.csv"]]) {
      const big = path.join(rust, "target/bench/tmp/bench-data", file);
      if (!existsSync(big)) {
        console.log(`(no ${file}: run the engine benchmark once)`);
        continue;
      }
      await withApp(program, [big], data, async (page, started, pid) => {
        const ms = await drawn(page, started, big);
        row(`start with ${name}`, "info", ms, "ms", null, "from starting the program to the first cells of the file drawn");
        const { fps, p95, late } = await scroll(page);
        row(`scroll ${name}`, "60 fps", fps, "fps", fps > 57, `4 s of wheel; 95 % of frames within ${p95.toFixed(1)} ms, ${(late * 100).toFixed(1)} % late`);
        const m = memory(pid);
        row(`memory with ${name}`, "info", m.own, "MB", null, `private working set; the program ${m.app.toFixed(0)} MB`);
      });
    }
  } finally {
    // The folder that the app makes for its identifier, which is only ours.
    rmSync(path.join(process.env.LOCALAPPDATA, "com.sheetlight.bench"), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
  return rows;
}

if (process.platform !== "win32") throw new Error("the app benchmark needs Windows; use `cargo bench` elsewhere");
mkdirSync(path.join(rust, "target"), { recursive: true });
if (!has("--no-build")) build();
if (!existsSync(programsFile)) throw new Error("nothing built yet: run it without --no-build");
const programs = JSON.parse(readFileSync(programsFile, "utf8"));
const began = Date.now();
if (!has("--app")) {
  const engine = spawnSync(programs.engine, ["--bench"], { cwd: rust, stdio: "inherit" });
  if (engine.status !== 0) throw new Error("the engine benchmark failed");
}
if (!has("--engine")) {
  const rows = await measureApp(programs.sheetlight);
  console.log(`\nMachine: ${cpus()[0].model.trim()} · ${cpus().length} logical cores · ${Math.round(totalmem() / 2 ** 30)} GB · profile ${profile}\n`);
  console.log("| App | Target | Median | Verdict | Detail |\n|---|---|---|---|---|");
  for (const r of rows) console.log(`| ${r.name} | ${r.target} | ${r.value.toFixed(0)} ${r.unit} | ${r.verdict} | ${r.detail} |`);
  const results = path.join(here, "results");
  mkdirSync(results, { recursive: true });
  writeFileSync(path.join(results, `app-${Math.floor(Date.now() / 1000)}.json`), JSON.stringify({ profile, rows }, null, 2));
}
console.log(`\nMeasured in ${Math.round((Date.now() - began) / 1000)} s`);
