import { spawn } from 'node:child_process';
import { promises as fs, rmSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = () => process.env.SERENITY_CHROME || '/usr/bin/google-chrome';
const TMP_BASE = '/tmp/opencode';

const activeChromes = new Set();
let exitHookInstalled = false;

function cleanupSync(cleanup) {
  try {
    cleanup();
  } catch {
    // Best effort on process exit.
  }
}

function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on('exit', () => {
    for (const cleanup of activeChromes) cleanupSync(cleanup);
    activeChromes.clear();
  });
}

function makeProfileDir() {
  try {
    return mkdtempSync(path.join(TMP_BASE, 'chrome-profile-'));
  } catch {
    return mkdtempSync(path.join(os.tmpdir(), 'serenity-chrome-profile-'));
  }
}

export function launchChrome({
  width = 1440,
  height = 900,
  autoplayOk = false,
  reducedMotion = false,
  mobile = false,
  noWebgl = false,
  headless = true,
} = {}) {
  installExitHook();

  const profileDir = makeProfileDir();
  const args = [
    '--remote-debugging-port=0',
    `--window-size=${width},${height}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ];
  if (headless) args.unshift('--headless=new');
  if (autoplayOk) args.push('--autoplay-policy=no-user-gesture-required');
  if (reducedMotion) args.push('--force-prefers-reduced-motion');
  if (noWebgl) args.push('--disable-webgl', '--disable-webgl2');

  let child;
  let stderrText = '';
  let closed = false;

  const killChild = () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Process group may already be gone.
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  };

  const cleanupSyncNow = () => {
    killChild();
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      // Profile dir cleanup is best effort on hard exit.
    }
  };

  const close = async () => {
    if (closed) return;
    closed = true;
    activeChromes.delete(cleanupSyncNow);
    killChild();
    if (child && child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    try {
      await fs.rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Ignore: Chrome may have already removed or still hold a lock briefly.
    }
  };

  activeChromes.add(cleanupSyncNow);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeChromes.delete(cleanupSyncNow);
      cleanupSyncNow();
      reject(error);
    };

    try {
      child = spawn(CHROME(), args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: process.platform !== 'win32',
      });
    } catch (error) {
      fail(new Error(`Failed to spawn Chrome: ${error.message}`));
      return;
    }

    child.on('error', (error) => {
      fail(new Error(`Failed to spawn Chrome (${CHROME()}): ${error.message}`));
    });

    child.on('exit', (code, signal) => {
      if (!settled) {
        fail(new Error(`Chrome exited before DevTools was ready (code=${code}, signal=${signal})\n${stderrText}`));
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrText += chunk;
      if (stderrText.length > 65536) stderrText = stderrText.slice(-32768);
      const match = stderrText.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ wsUrl: match[1], close });
      }
    });

    timer = setTimeout(() => {
      fail(new Error(`Timed out waiting for Chrome DevTools (10 s)\n${stderrText}`));
    }, 10000);
  });
}

function formatException(details) {
  if (!details) return 'Unknown exception';
  const description = details.exception?.description ?? details.exception?.value;
  const text = description || details.text || 'Unknown exception';
  const location = details.url || details.stackTrace?.callFrames?.[0]?.url;
  if (location && !String(text).includes(location)) {
    return `${text} (${location})`;
  }
  return String(text);
}

async function connectWebSocket(wsUrl, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(new Error(`Timed out connecting to ${wsUrl}`));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to connect to ${wsUrl}`));
    });
  });
}

export async function openSession(wsUrl, url, { timeoutMs = 15000 } = {}) {
  const ws = await connectWebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  let pageSessionId = null;
  let targetId = null;
  let closed = false;
  let closing = false;

  const listeners = new Map();
  const buffered = [];

  const emit = (name, params) => {
    const set = listeners.get(name);
    if (set) {
      for (const fn of [...set]) {
        try {
          fn(params);
        } catch {
          // Listener errors must not break the CDP message pump.
        }
      }
    }
  };

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(`${entry.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }
    if (msg.method) {
      if (msg.sessionId && pageSessionId && msg.sessionId !== pageSessionId) return;
      if (msg.sessionId && pageSessionId) {
        buffered.push({ name: msg.method, params: msg.params ?? {} });
        if (buffered.length > 10000) buffered.splice(0, buffered.length - 10000);
        emit(msg.method, msg.params ?? {});
      } else if (!msg.sessionId) {
        emit(`browser:${msg.method}`, msg.params ?? {});
      }
    }
  });

  const rejectAllPending = (reason) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  };

  ws.addEventListener('close', () => {
    closed = true;
    rejectAllPending('CDP websocket closed');
    emit('__closed', {});
  });
  ws.addEventListener('error', () => {
    closed = true;
    rejectAllPending('CDP websocket error');
  });

  const sendRaw = (method, params = {}, sessionId = undefined, commandTimeout = 30000) => {
    if (closed) return Promise.reject(new Error(`${method}: CDP connection is closed`));
    const id = nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`${method}: timed out after ${commandTimeout} ms`));
      }, commandTimeout);
      pending.set(id, { resolve, reject, timer, method });
      try {
        ws.send(JSON.stringify(message));
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  };

  const waitForEvent = (name, waitMs = timeoutMs) => {
    return new Promise((resolve, reject) => {
      let timer = null;
      const handler = (params) => {
        clearTimeout(timer);
        listeners.get(name)?.delete(handler);
        cleanupClosed();
        resolve(params);
      };
      const cleanupClosed = () => {
        listeners.get('__closed')?.delete(closedHandler);
      };
      const closedHandler = () => {
        clearTimeout(timer);
        listeners.get(name)?.delete(handler);
        reject(new Error(`Connection closed while waiting for ${name}`));
      };
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(handler);
      if (!listeners.has('__closed')) listeners.set('__closed', new Set());
      listeners.get('__closed').add(closedHandler);
      timer = setTimeout(() => {
        listeners.get(name)?.delete(handler);
        cleanupClosed();
        reject(new Error(`Timed out after ${waitMs} ms waiting for ${name}`));
      }, waitMs);
    });
  };

  // Future-only listener for protocol waits (does not replay history).
  const onceFuture = (name, waitMs) => waitForEvent(name, waitMs);

  const session = {
    get targetId() {
      return targetId;
    },
    get sessionId() {
      return pageSessionId;
    },
    send(method, params = {}) {
      return sendRaw(method, params, pageSessionId);
    },
    async evaluate(expression, options = {}) {
      const result = await session.send('Runtime.evaluate', {
        expression,
        awaitPromise: options.awaitPromise ?? true,
        returnByValue: options.returnByValue ?? true,
        userGesture: options.userGesture ?? false,
      });
      if (result.exceptionDetails) {
        throw new Error(formatException(result.exceptionDetails));
      }
      return result.result?.value;
    },
    events: {
      on(name, fn) {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(fn);
        for (const entry of buffered) {
          if (entry.name === name) {
            try {
              fn(entry.params);
            } catch {
              // ignore listener errors
            }
          }
        }
        return () => listeners.get(name)?.delete(fn);
      },
    },
    async navigate(targetUrl, navTimeoutMs = timeoutMs) {
      if (targetUrl === 'about:blank') {
        const res = await session.send('Page.navigate', { url: targetUrl });
        if (res.errorText) throw new Error(`Page.navigate failed: ${res.errorText}`);
        return;
      }
      const loaded = onceFuture('Page.loadEventFired', navTimeoutMs);
      // Attach a no-op rejection handler in case navigate fails first.
      loaded.catch(() => {});
      const res = await session.send('Page.navigate', { url: targetUrl });
      if (res.errorText) throw new Error(`Page.navigate failed: ${res.errorText} (${targetUrl})`);
      await loaded;
    },
    async captureScreenshot(filePath) {
      const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
      await fs.mkdir(path.dirname(path.resolve(filePath)), { recursive: true });
      await fs.writeFile(filePath, Buffer.from(data, 'base64'));
      return filePath;
    },
    async close() {
      if (closing) return;
      closing = true;
      if (targetId && !closed) {
        try {
          await sendRaw('Target.closeTarget', { targetId }, undefined, 3000);
        } catch {
          // Target may already be gone.
        }
      }
      closed = true;
      rejectAllPending('Session closed');
      try {
        ws.close();
      } catch {
        // ignore
      }
      await new Promise((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, 1000);
        ws.addEventListener('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      listeners.clear();
      buffered.length = 0;
    },
  };

  try {
    const created = await sendRaw('Target.createTarget', { url: 'about:blank' });
    targetId = created.targetId;
    const attached = await sendRaw('Target.attachToTarget', { targetId, flatten: true });
    pageSessionId = attached.sessionId;
    if (!pageSessionId) throw new Error('Target.attachToTarget returned no sessionId');

    await session.send('Runtime.enable');
    await session.send('Page.enable');
    await session.send('Log.enable');
    await session.send('Network.enable');

    if (url) await session.navigate(url, timeoutMs);
    return session;
  } catch (error) {
    await session.close().catch(() => {});
    throw error;
  }
}
