import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from './server.mjs';
import { launchChrome, openSession } from './cdp.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pick(options, camel, kebab, fallback) {
  if (options[camel] !== undefined) return options[camel];
  if (options[kebab] !== undefined) return options[kebab];
  return fallback;
}

function normalizeOptions(raw = {}) {
  const evals = [];
  const rawEvals = pick(raw, 'evals', 'eval', null);
  if (Array.isArray(rawEvals)) {
    for (const item of rawEvals) if (item !== undefined && item !== null) evals.push(String(item));
  } else if (typeof rawEvals === 'string') {
    evals.push(rawEvals);
  }
  const singleEval = pick(raw, 'eval', 'eval', null);
  if (!Array.isArray(rawEvals) && typeof singleEval === 'string' && !evals.includes(singleEval)) {
    evals.push(singleEval);
  }

  const pathValue = pick(raw, 'path', 'path', '/');
  return {
    rootDir: raw.rootDir ? path.resolve(raw.rootDir) : REPO_ROOT,
    path: pathValue || '/',
    out: pick(raw, 'out', 'out', null),
    width: Number(pick(raw, 'width', 'width', 1440)),
    height: Number(pick(raw, 'height', 'height', 900)),
    waitMs: Number(pick(raw, 'waitMs', 'wait-ms', 1200)),
    waitFor: pick(raw, 'waitFor', 'wait-for', null),
    timeoutMs: Number(pick(raw, 'timeoutMs', 'timeout-ms', 15000)),
    evals,
    autoplayOk: Boolean(pick(raw, 'autoplayOk', 'autoplay-ok', false)),
    reducedMotion: Boolean(pick(raw, 'reducedMotion', 'reduced-motion', false)),
    mobile: Boolean(pick(raw, 'mobile', 'mobile', false)),
    noWebgl: Boolean(pick(raw, 'noWebgl', 'no-webgl', false)),
    report: pick(raw, 'report', 'report', null),
  };
}

function formatExceptionText(details) {
  if (!details) return 'Unknown page exception';
  const description = details.exception?.description ?? details.exception?.value;
  const text = description || details.text || 'Unknown page exception';
  return String(text);
}

function formatRemoteArg(arg) {
  if (!arg) return '';
  if (arg.value !== undefined) {
    return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  }
  if (arg.unserializableValue !== undefined) return String(arg.unserializableValue);
  if (arg.description !== undefined) return String(arg.description);
  return String(arg.type ?? '');
}

function formatConsoleArgs(args = []) {
  return args.map(formatRemoteArg).join(' ');
}

function evaluateBounded(session, expression, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    session.evaluate(expression).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function runCheck(rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  const report = {
    ok: true,
    path: options.path,
    url: null,
    title: null,
    evals: [],
    errors: [],
    consoleErrors: [],
    failedRequests: [],
    screenshot: null,
  };

  let ok = true;
  let server = null;
  let chrome = null;
  let session = null;

  try {
    server = await createStaticServer(options.rootDir);
    const targetPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
    const targetUrl = `${server.url}${targetPath}`;
    report.url = targetUrl;
    report.path = targetPath;

    chrome = await launchChrome({
      width: options.width,
      height: options.height,
      autoplayOk: options.autoplayOk,
      reducedMotion: options.reducedMotion,
      mobile: options.mobile,
      noWebgl: options.noWebgl,
      headless: true,
    });

    session = await openSession(chrome.wsUrl, 'about:blank', { timeoutMs: options.timeoutMs });

    if (options.mobile) {
      await session.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    } else {
      await session.send('Emulation.setDeviceMetricsOverride', {
        width: options.width,
        height: options.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
    }

    const requestUrls = new Map();

    session.events.on('Runtime.exceptionThrown', (event) => {
      report.errors.push(formatExceptionText(event.exceptionDetails));
    });
    session.events.on('Runtime.consoleAPICalled', (event) => {
      if (event.type !== 'error') return;
      report.consoleErrors.push(formatConsoleArgs(event.args));
    });
    session.events.on('Log.entryAdded', (event) => {
      const entry = event.entry;
      if (!entry || entry.level !== 'error') return;
      // Network failures are reported via failedRequests and must not fail ok on their own.
      if (entry.source === 'network') return;
      report.consoleErrors.push(entry.url ? `${entry.text} (${entry.url})` : String(entry.text));
    });
    session.events.on('Network.requestWillBeSent', (event) => {
      if (event.request?.url) requestUrls.set(event.requestId, event.request.url);
    });
    session.events.on('Network.responseReceived', (event) => {
      const response = event.response;
      if (response && response.status >= 400) {
        report.failedRequests.push({ url: response.url, status: response.status });
      }
    });
    session.events.on('Network.loadingFailed', (event) => {
      if (event.canceled) return;
      report.failedRequests.push({ url: requestUrls.get(event.requestId) ?? '' });
    });

    // Wait for the page load event (future-only, so about:blank's load is not replayed).
    await session.navigate(targetUrl, options.timeoutMs);

    if (options.waitFor) {
      const deadline = Date.now() + options.timeoutMs;
      let satisfied = false;
      while (Date.now() <= deadline) {
        const remaining = Math.max(1, deadline - Date.now());
        try {
          const value = await evaluateBounded(session, options.waitFor, remaining);
          if (value) {
            satisfied = true;
            break;
          }
        } catch {
          // Treat evaluation failures as falsy while polling.
        }
        const left = deadline - Date.now();
        if (left <= 0) break;
        await sleep(Math.min(100, left));
      }
      if (!satisfied) {
        report.errors.push(`wait-for timed out after ${options.timeoutMs} ms: ${options.waitFor}`);
        ok = false;
      }
    }

    if (options.waitMs > 0) await sleep(options.waitMs);

    try {
      const title = await evaluateBounded(session, 'document.title', options.timeoutMs);
      report.title = title === undefined ? null : title;
    } catch {
      report.title = null;
    }

    for (const expression of options.evals) {
      try {
        const value = await evaluateBounded(session, expression, options.timeoutMs);
        report.evals.push(value === undefined ? null : value);
      } catch (error) {
        report.evals.push(null);
        report.errors.push(`eval failed: ${expression} -> ${error.message}`);
        ok = false;
      }
    }

    if (options.out) {
      const screenshotPath = path.resolve(options.out);
      try {
        await session.captureScreenshot(screenshotPath);
        report.screenshot = screenshotPath;
      } catch (error) {
        report.errors.push(`screenshot failed: ${error.message}`);
        ok = false;
      }
    }

    // Let late console/exception events settle before finalizing.
    await sleep(50);
  } catch (error) {
    report.errors.push(error?.message ? String(error.message) : String(error));
    ok = false;
  } finally {
    if (session) {
      try {
        await session.close();
      } catch {
        // Best effort cleanup.
      }
    }
    if (chrome) {
      try {
        await chrome.close();
      } catch {
        // Best effort cleanup.
      }
    }
    if (server) {
      try {
        await server.close();
      } catch {
        // Best effort cleanup.
      }
    }
  }

  report.ok = Boolean(ok && report.errors.length === 0 && report.consoleErrors.length === 0);

  if (options.report) {
    try {
      const reportPath = path.resolve(options.report);
      await fs.mkdir(path.dirname(reportPath), { recursive: true });
      await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    } catch (error) {
      report.ok = false;
      report.errors.push(`report write failed: ${error.message}`);
    }
  }

  return report;
}

const VALUE_FLAGS = {
  '--path': 'path',
  '--out': 'out',
  '--width': 'width',
  '--height': 'height',
  '--wait-ms': 'wait-ms',
  '--wait-for': 'wait-for',
  '--timeout-ms': 'timeout-ms',
  '--eval': 'eval',
  '--report': 'report',
};

const BOOLEAN_FLAGS = {
  '--autoplay-ok': 'autoplay-ok',
  '--reduced-motion': 'reduced-motion',
  '--mobile': 'mobile',
  '--no-webgl': 'no-webgl',
};

function parseCliArgs(argv) {
  const options = { evals: [] };
  for (let i = 0; i < argv.length; i++) {
    let flag = argv[i];
    let inlineValue;
    const eq = flag.indexOf('=');
    if (flag.startsWith('--') && eq !== -1) {
      inlineValue = flag.slice(eq + 1);
      flag = flag.slice(0, eq);
    }

    if (flag === '--help' || flag === '-h') {
      return { help: true };
    }

    if (flag in BOOLEAN_FLAGS) {
      options[BOOLEAN_FLAGS[flag]] = true;
      continue;
    }

    if (flag in VALUE_FLAGS) {
      let value = inlineValue;
      if (value === undefined) {
        if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
        value = argv[++i];
      }
      const key = VALUE_FLAGS[flag];
      if (key === 'eval') {
        options.evals.push(value);
      } else {
        options[key] = value;
      }
      continue;
    }

    throw new Error(`Unknown option: ${flag}`);
  }
  return options;
}

const USAGE = `Usage: node tests/browser/run.mjs [options]

  --path <p>          path (+hash/query) appended to server origin (default /)
  --out <png>         save a screenshot
  --width <px>        viewport width (default 1440)
  --height <px>       viewport height (default 900)
  --wait-ms <ms>      settle delay after load / wait-for (default 1200)
  --wait-for <expr>   poll every 100 ms until truthy (times out at --timeout-ms)
  --timeout-ms <ms>   timeout for load / wait-for / evals (default 15000)
  --eval <expr>       evaluate expression (repeatable, awaited)
  --autoplay-ok       allow autoplay without a gesture
  --reduced-motion    emulate prefers-reduced-motion: reduce
  --mobile            emulate a 390x844 touch device at DPR 2
  --no-webgl          disable WebGL/WebGL2
  --report <path>     write the JSON report to a file

Prints the JSON report to stdout; exits 1 when ok is false.`;

async function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`run.mjs: ${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const onSignal = (signal) => {
    // process.exit triggers the cdp exit hook that kills Chrome and removes its profile dir.
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const report = await runCheck(options);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  const summary =
    `check ${report.ok ? 'PASS' : 'FAIL'} path=${report.path} title=${JSON.stringify(report.title)} ` +
    `errors=${report.errors.length} consoleErrors=${report.consoleErrors.length} ` +
    `failedRequests=${report.failedRequests.length}` +
    `${report.screenshot ? ` screenshot=${report.screenshot}` : ''}`;
  console.error(summary);
  process.exitCode = report.ok ? 0 : 1;
}

const isMain = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  await main();
}
