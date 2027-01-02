// Chrome for the browser tests, found, started and stopped one way. A start is ready once Chrome's DevToolsActivePort
// begins with a whole port on a line of its own (Chrome may create the file before it writes it). A start that exits,
// or isn't ready in time, is stopped and made once more with a fresh profile, and the test is told which happened, how
// long it took, how Chrome ended and the end of its stderr, which is read as it runs. No other retries.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

/** The Chrome the browser tests run: `ESIGN_TEST_CHROME`, else a usual install path. Without one they skip. */
export const chrome = process.env.ESIGN_TEST_CHROME ?? [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find(existsSync);

/**
 * How long a start may take to be ready; how long Chrome has to exit after SIGTERM, then after SIGKILL; and how long
 * the processes it started have to end after it (they share its stderr, which closes once they all have).
 */
const STARTUP_MS = 30_000, GRACE_MS = 5_000, KILL_MS = 10_000, CLOSE_MS = 2_000;
/** How much of the end of Chrome's stderr is kept. */
const STDERR_BYTES = 4096;

export type ChromeOptions = {
  /** The test's temporary folder: the profile is `chrome` in it, and `chrome-2` for a second start. */
  dir: string;
  /** The test's proxy, which Chrome sends every request through. */
  proxyPort: number;
  /** Writes a line to the test's output: its `t.diagnostic`. */
  diagnostic: (line: string) => void;
  /** For this helper's own test: a stand-in for Chrome, and shorter waits. */
  executable?: string;
  startupMs?: number;
  graceMs?: number;
};

export type Chrome = {
  /** Chrome's DevTools port on 127.0.0.1. */
  port: number;
  /** Stops Chrome and removes its profile. Calling it again waits for the same stop. */
  stop(): Promise<void>;
};

/** One start of Chrome. */
type Run = {
  child: ChildProcess;
  profile: string;
  startedAt: number;
  /** How it ended, once it has: its exit code or signal, or why it couldn't be started. */
  end?: { code: number | null; signal: NodeJS.Signals | null } | { error: Error };
  /** Resolves once `end` is set, however long ago that was. */
  ended: Promise<void>;
  /** Resolves once its stderr has closed: Chrome and every process it started have ended. */
  closed: Promise<void>;
  /** Set by a stop once Chrome has ended: how it was stopped. */
  stopped?: string;
  /** Set by a stop: whether its stderr had closed in time. */
  drained?: boolean;
  /** The end of its stderr so far. */
  stderr(): string;
};

/** Whether `promise` settles within `ms`. */
const within = (promise: Promise<unknown>, ms: number) => new Promise<boolean>(resolve => {
  const timer = setTimeout(() => resolve(false), ms);
  void promise.then(() => { clearTimeout(timer); resolve(true); });
});
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function launch(executable: string, profile: string, proxyPort: number): Run {
  // A fixed window, as the pages lay out by width: headless Chrome's default window is 756px wide on macOS and 780px on
  // Linux, either side of the 767px breakpoint. It is tall enough for the editor's toolbar and the page a field is
  // dragged onto to be on screen together.
  const child = spawn(executable, [
    '--headless=new', '--window-size=1280,1100', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--proxy-server=http://127.0.0.1:${proxyPort}`,
    '--proxy-bypass-list=<-loopback>', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let done!: () => void;
  let tail = Buffer.alloc(0), cut = false;
  const run: Run = {
    child, profile, startedAt: Date.now(),
    ended: new Promise<void>(resolve => { done = resolve; }),
    // A start without file descriptors to spare (EMFILE, ENFILE) has no stderr.
    closed: child.stderr ? new Promise<void>(resolve => child.stderr!.once('close', () => resolve())) : Promise.resolve(),
    stderr: () => (cut ? '…' : '') + tail.toString('utf8'),
  };
  child.once('exit', (code, signal) => { run.end ??= { code, signal }; done(); });
  // A start that fails has no pid and may never emit `exit`; a failed kill emits `error` too, and changes nothing.
  child.on('error', error => { if (child.pid === undefined) { run.end ??= { error }; done(); } });
  // Read continuously, so Chrome never blocks on a full pipe; only the end is kept.
  child.stderr?.on('data', (chunk: Buffer) => {
    tail = Buffer.concat([tail, chunk]);
    if (tail.length > STDERR_BYTES) { tail = tail.subarray(tail.length - STDERR_BYTES); cut = true; }
  });
  return run;
}

/** The port a whole DevToolsActivePort names, or 0 while it is missing, empty, partly written or not a port. */
async function readPort(profile: string): Promise<{ port: number; file: string | null }> {
  let file: string;
  try { file = await readFile(join(profile, 'DevToolsActivePort'), 'utf8'); } catch { return { port: 0, file: null }; }
  const match = /^(\d{1,5})\n/.exec(file), port = match ? Number(match[1]) : 0;
  return { port: port >= 1 && port <= 65535 ? port : 0, file };
}

const held = (file: string | null) =>
  file === null ? 'no DevToolsActivePort' : `DevToolsActivePort held ${JSON.stringify(file.slice(0, 40))}`;

function ending(run: Run) {
  const end = run.end;
  if (!end) return 'still running';
  if ('error' in end) return `could not be started: ${end.error.message}`;
  return end.signal ? `signal ${end.signal}` : `exit code ${end.code}`;
}

/** SIGTERM, a bounded wait, then SIGKILL, until the exit is seen; what it took. Nothing if it had already ended. */
async function halt(run: Run, graceMs: number): Promise<string> {
  if (run.end) return '';
  run.child.kill('SIGTERM');
  if (await within(run.ended, graceMs)) return 'ended by SIGTERM';
  run.child.kill('SIGKILL');
  if (await within(run.ended, KILL_MS)) return `still running ${seconds(graceMs)} after SIGTERM, then ended by SIGKILL`;
  throw new Error(`Chrome (pid ${run.child.pid}) was still running ${seconds(KILL_MS)} after SIGKILL`);
}

/**
 * Stops a run if it is still running, and gives the processes it started a moment to end; then lets go of its stderr
 * and, once Chrome has ended, removes its profile. Says how it was stopped.
 */
async function dispose(run: Run, graceMs: number): Promise<string> {
  try {
    const how = run.stopped = await halt(run, graceMs);
    run.drained = await within(run.closed, CLOSE_MS);
    return how;
  } finally {
    run.child.stderr?.destroy();
    // Chrome can still be writing its profile as it exits; retry removing it.
    if (run.end) await rm(run.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/** Waits for a run to be ready; if it isn't, stops it and says why, and whether it is still running. */
async function attempt(run: Run, startupMs: number, graceMs: number, name: string)
  : Promise<{ port: number } | { failure: string; running: boolean }> {
  let file: string | null = null;
  for (;;) {
    if (run.end) break;
    const read = await readPort(run.profile);
    if (read.port && !run.end) return { port: read.port };
    file = read.file;
    if (Date.now() - run.startedAt >= startupMs) break;
    await within(run.ended, 100);
  }
  const took = Date.now() - run.startedAt, exited = Boolean(run.end);
  let how: string, problem = '';
  try { how = await dispose(run, graceMs); }
  catch (error) {
    // Either Chrome outlived SIGKILL, or it ended and its profile couldn't be removed.
    const message = (error as Error).message;
    if (run.stopped === undefined) { how = 'not stopped'; problem = `; ${message}`; }
    else { how = run.stopped; problem = `; its profile could not be removed: ${message}`; }
  }
  const what = exited
    ? `${name} exited after ${seconds(took)} (${ending(run)})`
    : `${name} was not ready after ${seconds(took)} (${held(file)}), ${how} (${ending(run)})`;
  const open = run.drained === false
    ? `, and a process it started still held its stderr ${seconds(CLOSE_MS)} later` : '';
  const stderr = run.stderr();
  return {
    failure: `${what}${open}; its stderr ${stderr ? `ended ${JSON.stringify(stderr)}` : 'was empty'}${problem}`,
    running: !run.end,
  };
}

/**
 * Starts Chrome headless, with the profile `chrome` in `dir` and every request through the test's proxy, and waits
 * for its DevTools port. If that start exits or isn't ready within 30 s, it is stopped and Chrome is started once more
 * with a fresh profile, and the test's diagnostics say why; if the second start fails too, this throws with both. A
 * start that couldn't be stopped isn't followed by another.
 */
export async function startChrome(options: ChromeOptions): Promise<Chrome> {
  const { dir, proxyPort, diagnostic, executable = chrome, startupMs = STARTUP_MS, graceMs = GRACE_MS } = options;
  if (!executable) throw new Error('No Chrome: set ESIGN_TEST_CHROME');
  const started = (run: Run, port: number): Chrome => {
    let stopping: Promise<void> | undefined;
    return { port, stop: () => stopping ??= dispose(run, graceMs).then(() => {}) };
  };
  const first = launch(executable, join(dir, 'chrome'), proxyPort);
  const one = await attempt(first, startupMs, graceMs, 'the first start');
  if ('port' in one) return started(first, one.port);
  if (one.running) throw new Error(`Chrome did not start, and can't be started again while it runs: ${one.failure}`);
  diagnostic(`Chrome: ${one.failure}; starting it once more with a fresh profile`);
  const second = launch(executable, join(dir, 'chrome-2'), proxyPort);
  const two = await attempt(second, startupMs, graceMs, 'the second start, with a fresh profile,');
  if ('failure' in two) throw new Error(`Chrome did not start: ${one.failure}; ${two.failure}`);
  const took = seconds(Date.now() - second.startedAt);
  diagnostic(`Chrome: the second start, with a fresh profile, was ready after ${took}`);
  return started(second, two.port);
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/**
 * Runs a test's stops (Chrome's `stop` among them), the last added first, each even after one before it failed, and
 * takes them from the list. Then throws what failed: given the error the test already had, that error, first; one
 * error as it is, more as one AggregateError naming each.
 */
export async function stopAll(stops: (() => Promise<unknown>)[], error?: unknown): Promise<void> {
  const failures: unknown[] = [];
  for (const stop of stops.splice(0).reverse()) {
    try { await stop(); } catch (failure) { failures.push(failure); }
  }
  const stopped = `${failures.length} ${failures.length === 1 ? 'stop' : 'stops'} failed: ${failures.map(message).join('; ')}`;
  // Given, even as `undefined`: whatever the test threw is kept.
  if (arguments.length > 1) {
    if (failures.length) throw new AggregateError([error, ...failures], `${message(error)}; and ${stopped}`);
    throw error;
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, stopped);
}
