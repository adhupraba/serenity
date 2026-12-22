// Audio unlock with REAL trusted gestures and the default autoplay policy.
//
// The acceptance suite passes --autoplay-ok (no gesture required), so it cannot
// see autoplay-policy bugs. On touch devices, pointerdown fires BEFORE the
// browser grants user activation (activation arrives at pointerup/touchend/
// click), so a pointerdown-only unlock leaves the AudioContext suspended and
// never plays music. This check drives trusted CDP touch/mouse input with
// autoplay enforced and asserts the music actually starts.
//
// Usage: node tests/browser/gesture-unlock.mjs [--report <path>]
// Exit code 0 when every scenario passes, 1 otherwise.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from './server.mjs';
import { launchChrome, openSession } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(session, expression, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await session.evaluate(expression)) return true;
    } catch {
      // page may be mid-navigation
    }
    await wait(80);
  }
  return false;
}

async function touchTap(session, x, y, id = 1) {
  const point = { x, y, id, radiusX: 8, radiusY: 8, force: 1 };
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await wait(60);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function mouseClick(session, x, y) {
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await wait(40);
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

const centerOf = (selector) =>
  `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`;

const SNAPSHOT = `(() => {
  const d = window.__serenity.diagnostics();
  const pill = document.getElementById('sound-toggle');
  return {
    state: d.state, view: d.view, sceneId: d.sceneId, route: d.route,
    audio: d.audio,
    pillText: document.getElementById('sound-label').textContent,
    pillPressed: pill.getAttribute('aria-pressed'),
    stored: localStorage.getItem('serenity.sound'),
    live: document.getElementById('live').textContent,
    errors: d.errors,
  };
})()`;

function assertStarted(snapshot, stopId) {
  const problems = [];
  if (!snapshot.audio.unlocked) problems.push('audio.unlocked is false');
  if (snapshot.audio.context !== 'running') problems.push(`audio.context is ${snapshot.audio.context}`);
  if (snapshot.audio.mode !== 'track') problems.push(`audio.mode is ${snapshot.audio.mode}`);
  if (snapshot.audio.stopId !== stopId) problems.push(`audio.stopId is ${snapshot.audio.stopId}`);
  if (snapshot.pillText !== 'Sound on') problems.push(`pill text is "${snapshot.pillText}"`);
  if (snapshot.pillPressed !== 'true') problems.push(`pill aria-pressed is ${snapshot.pillPressed}`);
  if (snapshot.stored === 'off') problems.push('preference was persisted as off');
  if (Array.isArray(snapshot.errors) && snapshot.errors.length) problems.push(`page errors: ${snapshot.errors.join('; ')}`);
  return problems;
}

async function withSession({ width, height, mobile }, fn) {
  const server = await createStaticServer(ROOT);
  const chrome = await launchChrome({ width, height, mobile, autoplayOk: false });
  try {
    const session = await openSession(chrome.wsUrl, 'about:blank');
    const pageErrors = [];
    session.events.on('Runtime.exceptionThrown', (p) => {
      pageErrors.push(String(p?.exceptionDetails?.text || 'exception'));
    });
    session.events.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        pageErrors.push((p.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });
    if (mobile) {
      await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    }
    try {
      return await fn(session, server.url, pageErrors);
    } finally {
      await session.close().catch(() => {});
    }
  } finally {
    await chrome.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

async function runScenario(name, options, fn) {
  let problems;
  let snapshot = null;
  try {
    await withSession(options, async (session, baseUrl, pageErrors) => {
      problems = [];
      const res = await fn(session, baseUrl);
      snapshot = res?.snapshot ?? null;
      problems.push(...(res?.problems ?? []));
      if (pageErrors.length) problems.push(`page errors: ${pageErrors.join('; ')}`);
    });
  } catch (error) {
    problems = [`threw: ${error?.message || error}`];
  }
  return { name, ok: problems.length === 0, details: problems.length ? problems : 'ok', snapshot };
}

export async function runGestureChecks() {
  const scenarios = [];

  scenarios.push(await runScenario('mobile-touch-chip-tap', { width: 390, height: 844, mobile: true }, async (session, baseUrl) => {
    await session.send('Page.navigate', { url: baseUrl + '/' });
    await waitFor(session, 'Boolean(window.__serenity && window.__serenity.state === "idle")');
    const chip = await session.evaluate(centerOf('[data-stop="stillwater"]'));
    if (!chip) return { problems: ['Stillwater chip not found'] };
    await touchTap(session, chip[0], chip[1]);
    const landed = await waitFor(session, '(() => { const d = window.__serenity.diagnostics(); return d.state === "idle" && d.route === "stillwater"; })()');
    if (!landed) return { problems: ['tap did not navigate to Stillwater'] };
    await wait(2600);
    const snapshot = await session.evaluate(SNAPSHOT);
    return { snapshot, problems: assertStarted(snapshot, 'stillwater') };
  }));

  scenarios.push(await runScenario('mobile-touch-deeplink-pill-tap', { width: 390, height: 844, mobile: true }, async (session, baseUrl) => {
    await session.send('Page.navigate', { url: baseUrl + '/#/hush' });
    await waitFor(session, 'Boolean(window.__serenity && window.__serenity.state === "idle")');
    const before = await session.evaluate(SNAPSHOT);
    if (before.audio.unlocked) return { snapshot: before, problems: ['audio was already unlocked before any gesture'] };
    if (before.pillText !== 'Tap for sound') return { snapshot: before, problems: [`expected locked pill, got "${before.pillText}"`] };
    const pill = await session.evaluate(centerOf('#sound-toggle'));
    if (!pill) return { snapshot: before, problems: ['sound pill not found'] };
    await touchTap(session, pill[0], pill[1], 2);
    await wait(2800);
    const snapshot = await session.evaluate(SNAPSHOT);
    const problems = assertStarted(snapshot, 'hush');
    if (!/Sound on\./.test(snapshot.live)) problems.push(`expected live announcement "Sound on.", got "${snapshot.live}"`);
    return { snapshot, problems };
  }));

  scenarios.push(await runScenario('desktop-mouse-chip-click', { width: 1440, height: 900, mobile: false }, async (session, baseUrl) => {
    await session.send('Page.navigate', { url: baseUrl + '/' });
    await waitFor(session, 'Boolean(window.__serenity && window.__serenity.state === "idle")');
    const chip = await session.evaluate(centerOf('[data-stop="cloudfield"]'));
    if (!chip) return { problems: ['Cloudfield chip not found'] };
    await mouseClick(session, chip[0], chip[1]);
    const landed = await waitFor(session, '(() => { const d = window.__serenity.diagnostics(); return d.state === "idle" && d.route === "cloudfield"; })()');
    if (!landed) return { problems: ['click did not navigate to Cloudfield'] };
    await wait(2600);
    const snapshot = await session.evaluate(SNAPSHOT);
    return { snapshot, problems: assertStarted(snapshot, 'cloudfield') };
  }));

  const failed = scenarios.filter((s) => !s.ok).length;
  return { ok: failed === 0, passed: scenarios.length - failed, failed, scenarios };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  let reportPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--report' && args[i + 1]) {
      reportPath = args[i + 1];
      i += 1;
    }
  }
  const result = await runGestureChecks();
  if (reportPath) {
    await fs.promises.mkdir(path.dirname(path.resolve(reportPath)), { recursive: true });
    await fs.promises.writeFile(reportPath, JSON.stringify(result, null, 2));
  }
  for (const s of result.scenarios) {
    console.log(`${s.ok ? 'PASS' : 'FAIL'} ${s.name}${s.ok ? '' : ' — ' + JSON.stringify(s.details)}`);
  }
  console.log(JSON.stringify({ ok: result.ok, passed: result.passed, failed: result.failed }));
  process.exit(result.ok ? 0 : 1);
}
