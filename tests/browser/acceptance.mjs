// Serenity browser acceptance suite.
// Runs sequential headless-Chrome checks through runCheck() and asserts the
// full user-facing behaviour described in the spec (§9, §7.12–7.17).
//
// CLI:  node tests/browser/acceptance.mjs [--report <path>] [--filter <text>]
// API:  const report = await runAcceptance({ report?, screenshotsDir?, filter? })

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runCheck } from './run.mjs';
import { STOPS } from '../../js/scenes/manifest.js';

const DEFAULT_SCREENSHOTS_DIR = '/tmp/opencode/screenshots/acceptance';
const STOP_IDS = ['stillwater', 'cloudfield', 'hush', 'quietgarden', 'silentink'];
const STOPS_BY_ID = new Map(STOPS.map((stop) => [stop.id, stop]));

// ---------------------------------------------------------------------------
// Page-side helpers, injected into each eval expression.
// ---------------------------------------------------------------------------

const PAGE_HELPERS = `
  const __sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const __raf = () => new Promise((r) => requestAnimationFrame(() => r()));
  const __until = async (fn, ms = 10000) => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      try { if (fn()) return true; } catch { /* keep polling */ }
      await __sleep(50);
    }
    return false;
  };
  const __diag = () => window.__serenity.diagnostics();
  const __key = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const __gesture = () => {
    window.dispatchEvent(new PointerEvent('pointerdown', { clientX: 1, clientY: 1, pointerId: 99, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 1, clientY: 1, pointerId: 99, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0, bubbles: true }));
  };
  const __pointerMove = (x, y, id = 1, type = 'mouse') => window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId: id, pointerType: type, isPrimary: true, bubbles: true }));
  const __pointerDown = (x, y, id = 1, type = 'mouse', primary = true) => document.getElementById('stage').dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: id, pointerType: type, isPrimary: primary, button: 0, buttons: 1, bubbles: true }));
  const __pointerUp = (x, y, id = 1, type = 'mouse', primary = true) => window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, pointerId: id, pointerType: type, isPrimary: primary, button: 0, buttons: 0, bubbles: true }));
  const __wheel = (x, y, deltaY = 120) => window.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: x, clientY: y, bubbles: true }));
`;

function page(body) {
  return `(async () => {\n${PAGE_HELPERS}\n${body}\n})()`;
}

// ---------------------------------------------------------------------------
// Assertion collector
// ---------------------------------------------------------------------------

function short(value) {
  let text;
  try {
    text = typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

function createChecks() {
  const failures = [];
  const facts = [];
  let count = 0;
  return {
    check(cond, label, actual) {
      count += 1;
      if (!cond) failures.push(actual === undefined ? label : `${label} (got ${short(actual)})`);
    },
    eq(actual, expected, label) {
      count += 1;
      if (actual !== expected) failures.push(`${label}: expected ${short(expected)}, got ${short(actual)}`);
    },
    note(fact) {
      const text = String(fact);
      if (text && facts.length < 14) facts.push(text);
    },
    result() {
      return { count, failures, facts };
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario definitions
// ---------------------------------------------------------------------------

function buildScenarios() {
  const scenarios = [];

  // 1. hub-load ------------------------------------------------------------
  scenarios.push({
    name: 'hub-load',
    screenshot: 'hub-load.png',
    check: {
      path: '/',
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 500,
      evals: [page(`
        const d = __diag();
        const links = [...document.querySelectorAll('#stop-list a')];
        return {
          diag: d,
          linkCount: links.length,
          hrefs: links.map((a) => a.getAttribute('href')),
          stops: links.map((a) => a.dataset.stop),
          view: document.body.dataset.view,
          hubHidden: document.getElementById('hub').hidden,
          stopHudHidden: document.getElementById('stop-hud').hidden,
          title: document.title,
        };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      const d = r.diag;
      c.eq(d.view, 'hub', 'view');
      c.eq(d.sceneId, 'hub', 'sceneId');
      c.eq(d.route, 'hub', 'route');
      c.eq(d.state, 'idle', 'state');
      c.eq(d.webgl, 'on', 'webgl');
      c.eq(r.linkCount, 5, 'stop link count');
      c.eq(r.hrefs.join(','), STOP_IDS.map((id) => `#/${id}`).join(','), 'chip hrefs order');
      c.eq(r.stops.join(','), STOP_IDS.join(','), 'chip stop order');
      c.eq(d.audio.context, 'none', 'audio.context before gesture');
      c.eq(d.audio.mode, 'off', 'audio.mode before gesture');
      c.eq(d.audio.unlocked, false, 'audio.unlocked before gesture');
      c.eq(d.errors.length, 0, 'diagnostics errors');
      c.eq(r.hubHidden, false, 'hub visible');
      c.eq(r.stopHudHidden, true, 'stop HUD hidden');
      c.eq(r.title, 'Serenity — a place to linger', 'document title');
      c.check(d.scene && d.scene.id === 'hub', 'hub scene present');
      c.check(d.scene && d.scene.lanterns === 5, 'five hub lanterns');
      c.eq(report.failedRequests.length, 0, 'failed requests');
      c.note('view=hub');
      c.note('scene=hub, lanterns=5');
      c.note('webgl=on');
      c.note('audio.context=none');
      c.note('chips=5 in manifest order');
    },
  });

  // 2. stop-direct-<id> ×5 ------------------------------------------------
  for (const id of STOP_IDS) {
    const stop = STOPS_BY_ID.get(id);
    scenarios.push({
      name: `stop-direct-${id}`,
      screenshot: `stop-${id}.png`,
      check: {
        path: `/#/${id}`,
        autoplayOk: true,
        waitFor: "window.__serenity && window.__serenity.state === 'idle'",
        waitMs: 600,
        evals: [page(`
          const d = __diag();
          return {
            diag: d,
            title: document.title,
            stopTitle: document.getElementById('stop-title').textContent,
            stopLine: document.getElementById('stop-line').textContent,
            activeId: document.activeElement ? document.activeElement.id : null,
            hubHidden: document.getElementById('hub').hidden,
            stopHudHidden: document.getElementById('stop-hud').hidden,
            hash: location.hash,
            bodyView: document.body.dataset.view,
            stopData: document.body.dataset.stop || '',
          };
        `)],
      },
      verify(report, c) {
        const r = report.evals[0];
        const d = r.diag;
        c.eq(d.view, 'stop', 'view');
        c.eq(d.sceneId, id, 'sceneId');
        c.eq(d.route, id, 'route');
        c.eq(d.state, 'idle', 'state');
        c.eq(d.webgl, 'on', 'webgl');
        c.eq(r.title, `${stop.title} — Serenity`, 'document title');
        c.eq(r.stopTitle, stop.title, '#stop-title text');
        c.eq(r.stopLine, stop.line, '#stop-line text');
        c.eq(r.activeId, 'stop-title', 'focus on #stop-title');
        c.eq(r.hubHidden, true, 'hub hidden');
        c.eq(r.stopHudHidden, false, 'stop HUD visible');
        c.eq(r.hash, `#/${id}`, 'location hash');
        c.eq(r.bodyView, 'stop', 'body data-view');
        c.eq(r.stopData, id, 'body data-stop');
        c.check(d.scene && d.scene.id === id, 'scene.id');
        for (const key of ['presses', 'moves', 'wheels']) {
          c.check(d.scene && typeof d.scene[key] === 'number', `scene.${key} numeric`, d.scene?.[key]);
        }
        // Direct deep links never start audio before a user gesture, even when
        // the browser allows autoplay.
        c.eq(d.audio.context, 'none', 'audio.context before gesture');
        c.eq(d.audio.mode, 'off', 'audio.mode before gesture');
        c.eq(d.errors.length, 0, 'diagnostics errors');
        c.eq(report.failedRequests.length, 0, 'failed requests');
        c.note(`view=stop route=${id}`);
        c.note(`title="${r.title}"`);
        c.note('focus=#stop-title');
        c.note('audio.context=none (pre-gesture)');
      },
    });
  }

  // 3. stop-interaction-<id> ×5 ------------------------------------------
  const interactions = {
    stillwater: {
      press: [720, 620],
      sweep: [[420, 600], [560, 630], [720, 620]],
      effect(scene) {
        return scene.rings >= 1;
      },
      effectLabel: 'rings >= 1',
      note(scene) {
        return `rings=${scene.rings}`;
      },
    },
    cloudfield: {
      press: [760, 470],
      sweep: [[480, 500], [620, 480], [760, 470]],
      effect(scene) {
        return scene.pulses >= 1;
      },
      effectLabel: 'pulses >= 1',
      note(scene) {
        return `pulses=${scene.pulses}`;
      },
    },
    hush: {
      press: [285, 635],
      sweep: [[420, 560], [340, 600], [285, 635]],
      effect(scene) {
        return scene.emberBursts >= 1 && scene.lastPressTarget === 'fire';
      },
      effectLabel: 'emberBursts >= 1 and lastPressTarget=fire',
      note(scene) {
        return `emberBursts=${scene.emberBursts}, target=${scene.lastPressTarget}`;
      },
    },
    quietgarden: {
      press: [760, 520],
      sweep: [[560, 580], [640, 550], [710, 530], [760, 520]],
      effect(scene) {
        return scene.rakeDistance > 0 && scene.lastPressTarget === 'sand';
      },
      effectLabel: 'rakeDistance > 0 and lastPressTarget=sand',
      note(scene) {
        return `rakeDistance=${Number(scene.rakeDistance).toFixed(2)}, target=${scene.lastPressTarget}`;
      },
    },
    silentink: {
      press: [720, 420],
      sweep: [[460, 470], [600, 450], [720, 420]],
      effect(scene) {
        return scene.blooms >= 1;
      },
      effectLabel: 'blooms >= 1',
      note(scene) {
        return `blooms=${scene.blooms}`;
      },
    },
  };

  for (const id of STOP_IDS) {
    const spec = interactions[id];
    const [px, py] = spec.press;
    const sweep = spec.sweep;
    scenarios.push({
      name: `stop-interaction-${id}`,
      screenshot: `stop-interaction-${id}.png`,
      check: {
        path: `/#/${id}`,
        autoplayOk: true,
        waitFor: "window.__serenity && window.__serenity.state === 'idle'",
        waitMs: 700,
        timeoutMs: 40000,
        evals: [
          page(`
            await __raf(); await __raf();
            const sweep = ${JSON.stringify(sweep)};
            for (let s = 0; s < sweep.length - 1; s++) {
              const [ax, ay] = sweep[s];
              const [bx, by] = sweep[s + 1];
              for (let i = 1; i <= 6; i++) {
                __pointerMove(ax + (bx - ax) * i / 6, ay + (by - ay) * i / 6);
                await __sleep(30);
              }
            }
            await __sleep(150);
            __pointerDown(${px}, ${py});
            await __sleep(80);
            __pointerUp(${px}, ${py});
            await __sleep(150);
            for (let i = 0; i < 3; i++) {
              __wheel(${px}, ${py}, 120);
              await __sleep(60);
            }
            await __sleep(500);
            const d = __diag();
            return { scene: d.scene, diag: d };
          `),
          page(`
            const sx = ${px - 60};
            const sy = ${py + 20};
            __pointerDown(sx, sy);
            await __sleep(40);
            for (let i = 1; i <= 5; i++) {
              __pointerMove(sx + 8 * i, sy);
              await __sleep(25);
            }
            await __sleep(40);
            __pointerUp(sx + 40, sy);
            await __sleep(250);
            const d = __diag();
            return { scene: d.scene, diag: d };
          `),
        ],
      },
      verify(report, c) {
        const first = report.evals[0];
        const second = report.evals[1];
        const s1 = first.scene;
        const s2 = second.scene;
        c.check(Boolean(s1) && s1.id === id, 'scene id', s1?.id);
        c.eq(s1.presses, 1, 'presses after one press');
        c.check(s1.moves > 0, 'moves > 0 after pointer sweep', s1.moves);
        c.eq(s1.wheels, 3, 'wheels after 3 wheel events');
        c.check(spec.effect(s1), spec.effectLabel, s1);
        // Drag > 10 px from press start must not emit a press.
        c.eq(s2.presses, 1, 'presses unchanged after 40 px drag');
        c.eq(s2.wheels, 3, 'wheels unchanged after drag');
        c.eq(first.diag.errors.length, 0, 'diagnostics errors');
        c.eq(second.diag.errors.length, 0, 'diagnostics errors after drag');
        c.note(`presses=1 moves=${s1.moves} wheels=3`);
        c.note(spec.note(s1));
        c.note('drag 40px did not add a press');
      },
    });
  }

  // 4. hub-to-stop-transition ---------------------------------------------
  scenarios.push({
    name: 'hub-to-stop-transition',
    screenshot: 'hub-to-stop-stillwater.png',
    check: {
      path: '/',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 400,
      timeoutMs: 40000,
      evals: [page(`
        await __raf(); await __raf();
        const bootId = window.__serenity.bootId;
        const link = document.querySelector('#stop-list a[data-stop="stillwater"]');
        const rect = link.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        // A real gesture at the link position unlocks audio, then the click navigates.
        window.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 5, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, bubbles: true }));
        window.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, pointerId: 5, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0, bubbles: true }));
        link.click();
        const arrived = await __until(() => __diag().state === 'idle' && __diag().view === 'stop', 6000);
        const arrival = {
          diag: __diag(),
          hash: location.hash,
          title: document.title,
          bodyView: document.body.dataset.view,
          navEntries: performance.getEntriesByType('navigation').length,
        };
        await __sleep(2500);
        return {
          bootId,
          arrival,
          after: __diag(),
          bootIdAfter: window.__serenity.bootId,
        };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.arrival.diag.state, 'idle', 'state after click');
      c.check(r.arrival.diag.view === 'stop', 'view after click', r.arrival.diag.view);
      c.eq(r.arrival.diag.sceneId, 'stillwater', 'sceneId after click');
      c.eq(r.arrival.diag.route, 'stillwater', 'route after click');
      c.eq(r.arrival.hash, '#/stillwater', 'hash after click');
      c.eq(r.arrival.title, 'Stillwater — Serenity', 'title after click');
      c.eq(r.arrival.bodyView, 'stop', 'body data-view');
      c.eq(r.arrival.navEntries, 1, 'single navigation entry');
      c.eq(r.bootIdAfter, r.bootId, 'bootId unchanged (no reload)');
      c.eq(r.arrival.diag.audio.unlocked, true, 'audio unlocked by gesture');
      c.check(r.arrival.diag.audio.context === 'running', 'audio context running', r.arrival.diag.audio.context);
      c.check(r.after.audio.mode === 'track' || r.after.audio.mode === 'bed', 'audio mode track|bed after 2.5 s', r.after.audio.mode);
      c.check(r.after.audio.mode !== 'off', 'audio not off after gesture', r.after.audio.mode);
      c.eq(r.after.audio.stopId, 'stillwater', 'audio stopId');
      c.eq(r.after.errors.length, 0, 'diagnostics errors');
      c.eq(report.failedRequests.length, 0, 'failed requests');
      c.note(`bootId unchanged, hash=${r.arrival.hash}`);
      c.note(`audio.mode=${r.after.audio.mode} stopId=${r.after.audio.stopId}`);
    },
  });

  // 5. stop-to-stop-next ---------------------------------------------------
  scenarios.push({
    name: 'stop-to-stop-next',
    check: {
      path: '/#/silentink',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 500,
      timeoutMs: 40000,
      evals: [page(`
        const next = document.getElementById('next-stop');
        const before = {
          route: __diag().route,
          href: next.getAttribute('href'),
          text: next.textContent,
          bootId: window.__serenity.bootId,
        };
        next.click();
        const okWrap = await __until(() => __diag().state === 'idle' && __diag().route === 'stillwater', 9000);
        const midDiag = __diag();
        const mid = {
          diag: midDiag,
          hash: location.hash,
          href: next.getAttribute('href'),
          text: next.textContent,
        };
        next.click();
        const okNext = await __until(() => __diag().state === 'idle' && __diag().route === 'cloudfield', 9000);
        const end = { diag: __diag(), hash: location.hash, bootId: window.__serenity.bootId };
        return { before, okWrap, mid, okNext, end };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.before.route, 'silentink', 'starting route');
      c.eq(r.before.href, '#/stillwater', 'last stop next href wraps to stillwater');
      c.check(r.before.text.includes('Stillwater'), 'next label names wrapped stop', r.before.text);
      c.check(r.okWrap, 'wrapped transition settles', r.mid);
      c.eq(r.mid.diag.route, 'stillwater', 'wrapped route');
      c.eq(r.mid.diag.sceneId, 'stillwater', 'wrapped sceneId');
      c.eq(r.mid.diag.state, 'idle', 'wrapped state idle');
      c.eq(r.mid.hash, '#/stillwater', 'wrapped hash');
      c.eq(r.mid.diag.audio.stopId, 'stillwater', 'audio stopId tracks wrapped stop');
      c.eq(r.mid.href, '#/cloudfield', 'next href updates to cloudfield');
      c.check(r.okNext, 'next transition settles', r.end);
      c.eq(r.end.diag.route, 'cloudfield', 'next route');
      c.eq(r.end.diag.sceneId, 'cloudfield', 'next sceneId');
      c.eq(r.end.diag.state, 'idle', 'next state idle');
      c.eq(r.end.hash, '#/cloudfield', 'next hash');
      c.eq(r.end.diag.audio.stopId, 'cloudfield', 'audio stopId tracks next stop');
      c.eq(r.end.bootId, r.before.bootId, 'bootId unchanged');
      c.eq(r.end.diag.errors.length, 0, 'diagnostics errors');
      c.note('silentink -> stillwater (wrap) -> cloudfield');
      c.note('bootId unchanged');
    },
  });

  // 6. back-forward --------------------------------------------------------
  scenarios.push({
    name: 'back-forward',
    check: {
      path: '/',
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 400,
      timeoutMs: 40000,
      evals: [page(`
        const bootId = window.__serenity.bootId;
        document.querySelector('#stop-list a[data-stop="hush"]').click();
        const toHush = await __until(() => __diag().state === 'idle' && __diag().route === 'hush', 9000);
        const atHush = { diag: __diag(), hash: location.hash };
        history.back();
        const backHub = await __until(() => __diag().state === 'idle' && __diag().route === 'hub', 9000);
        const atHub = { diag: __diag(), hash: location.hash };
        history.forward();
        const fwdHush = await __until(() => __diag().state === 'idle' && __diag().route === 'hush', 9000);
        const fwd = { diag: __diag(), hash: location.hash };
        __key('Escape');
        const escHub = await __until(() => __diag().state === 'idle' && __diag().route === 'hub', 9000);
        const final = { diag: __diag(), hash: location.hash, bootId: window.__serenity.bootId };
        return { bootId, toHush, atHush, backHub, atHub, fwdHush, fwd, escHub, final };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.check(r.toHush, 'navigate to hush', r.atHush?.diag?.state);
      c.eq(r.atHush.diag.route, 'hush', 'hush route');
      c.eq(r.atHush.diag.sceneId, 'hush', 'hush scene');
      c.check(r.backHub, 'history.back returns to hub', r.atHub?.hash);
      c.eq(r.atHub.diag.view, 'hub', 'back view hub');
      c.eq(r.atHub.diag.route, 'hub', 'back route hub');
      c.check(r.fwdHush, 'history.forward returns to hush', r.fwd?.hash);
      c.eq(r.fwd.diag.route, 'hush', 'forward route hush');
      c.eq(r.fwd.diag.sceneId, 'hush', 'forward scene hush');
      c.check(r.escHub, 'Escape returns to hub', r.final?.hash);
      c.eq(r.final.diag.view, 'hub', 'final view hub');
      c.eq(r.final.diag.route, 'hub', 'final route hub');
      c.eq(r.final.diag.state, 'idle', 'final state idle');
      c.eq(r.final.hash, '#/', 'final hash #/');
      c.eq(r.final.bootId, r.bootId, 'bootId unchanged');
      c.eq(r.final.diag.errors.length, 0, 'diagnostics errors');
      c.note('hub -> hush -> back hub -> forward hush -> Esc hub');
      c.note('bootId unchanged');
    },
  });

  // 7. unknown-hash --------------------------------------------------------
  scenarios.push({
    name: 'unknown-hash',
    check: {
      path: '/#/nope',
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 400,
      timeoutMs: 40000,
      evals: [page(`
        await __sleep(200);
        const d = __diag();
        return {
          diag: d,
          hash: location.hash,
          href: location.href,
          linkCount: document.querySelectorAll('#stop-list a').length,
          hubHidden: document.getElementById('hub').hidden,
          stopHudHidden: document.getElementById('stop-hud').hidden,
          title: document.title,
        };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.diag.view, 'hub', 'view');
      c.eq(r.diag.route, 'hub', 'route');
      c.eq(r.diag.sceneId, 'hub', 'sceneId');
      c.eq(r.diag.state, 'idle', 'state idle');
      c.eq(r.hash, '#/', 'hash replaced with #/');
      c.check(!r.href.endsWith('#/nope'), 'unknown hash removed from URL', r.href);
      c.eq(r.linkCount, 5, 'hub chips rendered');
      c.eq(r.hubHidden, false, 'hub visible');
      c.eq(r.stopHudHidden, true, 'stop HUD hidden');
      c.eq(r.title, 'Serenity — a place to linger', 'document title');
      c.eq(r.diag.errors.length, 0, 'diagnostics errors');
      c.eq(report.failedRequests.length, 0, 'failed requests');
      c.note('view=hub, hash replaced with #/');
      c.note('chips=5, no errors');
    },
  });

  // 8. rapid-switches ------------------------------------------------------
  scenarios.push({
    name: 'rapid-switches',
    screenshot: 'rapid-switches.png',
    check: {
      path: '/#/stillwater',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 600,
      timeoutMs: 45000,
      evals: [
        page(`
          await __raf(); await __raf();
          const bootId = window.__serenity.bootId;
          __gesture();
          await __sleep(120);
          document.getElementById('next-stop').click();
          await __sleep(120);
          location.hash = '#/quietgarden';
          await __sleep(120);
          location.hash = '#/silentink';
          return { bootId, hash: location.hash, state: __diag().state };
        `),
        page(`
          const settled = await __until(() => __diag().state === 'idle', 12000);
          await __sleep(500);
          const d = __diag();
          const veil = document.getElementById('veil');
          const cs = getComputedStyle(veil);
          return {
            settled,
            diag: d,
            hash: location.hash,
            bodyView: document.body.dataset.view,
            bodyStop: document.body.dataset.stop || '',
            transitioning: document.body.dataset.transitioning || null,
            veilingClass: document.documentElement.classList.contains('is-veiling'),
            veilHidden: veil.hidden,
            veilOpacity: cs.opacity,
            veilVisibility: cs.visibility,
            veilAnimations: typeof veil.getAnimations === 'function' ? veil.getAnimations().length : 0,
            sceneIdFromHandle: d.scene ? d.scene.id : null,
            title: document.title,
          };
        `),
      ],
    },
    verify(report, c) {
      const trigger = report.evals[0];
      const r = report.evals[1];
      const d = r.diag;
      c.check(r.settled, 'reaches idle', d.state);
      c.eq(d.state, 'idle', 'final state');
      c.eq(d.view, 'stop', 'final view');
      c.check(STOP_IDS.includes(d.route), 'exactly one stop active', d.route);
      c.eq(d.route, 'silentink', 'newest request wins');
      c.eq(d.sceneId, 'silentink', 'sceneId matches active stop');
      c.eq(r.sceneIdFromHandle, 'silentink', 'only the active scene handle is live');
      c.eq(r.bodyView, 'stop', 'body data-view');
      c.eq(r.bodyStop, 'silentink', 'body data-stop');
      c.eq(r.hash, '#/silentink', 'hash');
      c.eq(r.transitioning, null, 'data-transitioning cleared');
      c.eq(r.veilingClass, false, 'is-veiling class cleared');
      c.eq(r.veilHidden, true, 'veil hidden');
      c.eq(r.veilOpacity, '0', 'veil opacity 0');
      c.eq(r.veilVisibility, 'hidden', 'veil visibility hidden');
      c.eq(r.veilAnimations, 0, 'no running veil animations');
      c.eq(d.audio.stopId, d.sceneId, 'audio stopId matches active scene');
      c.check(d.audio.mode === 'track' || d.audio.mode === 'bed', 'audio playing after gesture', d.audio.mode);
      c.check(d.audio.mode !== 'off', 'audio not off', d.audio.mode);
      c.eq(d.errors.length, 0, 'diagnostics errors');
      c.eq(r.title, 'Silent Ink — Serenity', 'title matches final stop');
      c.eq(d.bootId, trigger.bootId, 'bootId unchanged across switches');
      c.note(`stillwater -> hush / quietgarden / silentink in flight; settled on ${d.route}`);
      c.note('veil hidden, no stuck transitioning, audio stopId matches');
      c.note(`audio.mode=${d.audio.mode}, bootId unchanged`);
    },
  });

  // 9. keyboard ------------------------------------------------------------
  scenarios.push({
    name: 'keyboard',
    check: {
      path: '/',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 400,
      timeoutMs: 50000,
      evals: [
        page(`
          const bootId = window.__serenity.bootId;
          const focusables = [...document.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])')]
            .filter((el) => !el.closest('[hidden]') && el.getClientRects().length > 0)
            .map((el) => el.id || el.dataset.stop || '');
          const link = document.querySelector('#stop-list a[data-stop="stillwater"]');
          link.focus();
          const focused = document.activeElement === link;
          link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          link.click();
          const arrived = await __until(() => __diag().state === 'idle' && __diag().route === 'stillwater', 9000);
          __gesture();
          await __sleep(300);
          return {
            bootId,
            focusables,
            focused,
            arrived,
            activeId: document.activeElement ? document.activeElement.id : null,
            diag: __diag(),
            hash: location.hash,
          };
        `),
        page(`
          const out = {};
          __key('b');
          await __sleep(150);
          out.breatheOn = {
            breathing: __diag().rituals.breathing,
            haloHidden: document.getElementById('breathe-halo').hidden,
            haloDisplay: getComputedStyle(document.getElementById('breathe-halo')).display,
          };
          __key('b');
          await __sleep(150);
          out.breatheOff = {
            breathing: __diag().rituals.breathing,
            haloHidden: document.getElementById('breathe-halo').hidden,
          };
          __key('m');
          await __sleep(100);
          out.soundOff = {
            sound: __diag().hud.sound,
            enabled: __diag().audio.enabled,
            label: document.getElementById('sound-label').textContent,
          };
          __key('m');
          await __sleep(100);
          out.soundOn = {
            sound: __diag().hud.sound,
            enabled: __diag().audio.enabled,
            label: document.getElementById('sound-label').textContent,
          };
          __key('?');
          await __sleep(250);
          const help = document.getElementById('help');
          out.helpOpen = {
            open: help.matches(':popover-open'),
            activeId: document.activeElement ? document.activeElement.id : null,
          };
          __key('Escape');
          await __sleep(250);
          out.helpClosed = {
            open: help.matches(':popover-open'),
            activeId: document.activeElement ? document.activeElement.id : null,
            route: __diag().route,
            state: __diag().state,
          };
          __key('Escape');
          out.toHub = await __until(() => __diag().state === 'idle' && __diag().route === 'hub', 9000);
          out.hub = {
            diag: __diag(),
            hash: location.hash,
            activeId: document.activeElement ? document.activeElement.id : null,
          };
          __key('2');
          out.toCloudfield = await __until(() => __diag().state === 'idle' && __diag().route === 'cloudfield', 9000);
          out.cloudfield = { diag: __diag(), hash: location.hash };
          return out;
        `),
      ],
    },
    verify(report, c) {
      const first = report.evals[0];
      const r = report.evals[1];
      const expectedTabOrder = ['brand', 'sound-toggle', 'help-toggle', ...STOP_IDS];
      c.eq(first.focusables.slice(0, 3).join(','), 'brand,sound-toggle,help-toggle', 'top-bar tab order');
      c.eq(first.focusables.slice(3, 8).join(','), STOP_IDS.join(','), 'stop chip tab order');
      c.check(expectedTabOrder.length === first.focusables.length, 'only expected hub focusables', first.focusables);
      c.check(first.focused, 'first stop link can receive focus');
      c.check(first.arrived, 'Enter on link navigates to stillwater', first.diag.state);
      c.eq(first.diag.route, 'stillwater', 'route after link');
      c.eq(first.activeId, 'stop-title', 'focus moves to #stop-title');
      c.eq(first.hash, '#/stillwater', 'hash after link');

      c.eq(r.breatheOn.breathing, true, 'b toggles breathe on');
      c.eq(r.breatheOn.haloHidden, false, 'breathe halo visible');
      c.check(r.breatheOn.haloDisplay !== 'none', 'breathe halo displayed', r.breatheOn.haloDisplay);
      c.eq(r.breatheOff.breathing, false, 'b toggles breathe off');
      c.eq(r.breatheOff.haloHidden, true, 'breathe halo hidden');

      c.eq(r.soundOff.sound, 'off', 'm turns sound off');
      c.eq(r.soundOff.enabled, false, 'audio disabled after m');
      c.eq(r.soundOff.label, 'Sound off', 'sound label off');
      c.eq(r.soundOn.sound, 'on', 'm turns sound on');
      c.eq(r.soundOn.enabled, true, 'audio enabled after m');
      c.eq(r.soundOn.label, 'Sound on', 'sound label on');

      c.eq(r.helpOpen.open, true, '? opens help');
      c.eq(r.helpOpen.activeId, 'help-close', 'focus moves into help');
      c.eq(r.helpClosed.open, false, 'Escape closes help');
      c.eq(r.helpClosed.activeId, 'help-toggle', 'Escape returns focus to help toggle');
      c.eq(r.helpClosed.route, 'stillwater', 'first Escape stays on stop');
      c.check(r.toHub, 'second Escape returns to hub', r.hub?.diag?.state);
      c.eq(r.hub.diag.view, 'hub', 'hub view');
      c.eq(r.hub.diag.route, 'hub', 'hub route');
      c.eq(r.hub.hash, '#/', 'hub hash');
      c.check(r.toCloudfield, 'digit 2 navigates to cloudfield', r.cloudfield?.diag?.state);
      c.eq(r.cloudfield.diag.route, 'cloudfield', 'digit 2 route');
      c.eq(r.cloudfield.diag.sceneId, 'cloudfield', 'digit 2 scene');
      c.eq(r.cloudfield.hash, '#/cloudfield', 'digit 2 hash');
      c.eq(r.cloudfield.diag.errors.length, 0, 'diagnostics errors');
      c.note('tab order: brand, sound, help, 5 chips');
      c.note('Enter->stillwater, focus #stop-title');
      c.note('b/m/?/Escape order and digit 2 verified');
    },
  });

  // 10a. reduced-motion (emulated) ----------------------------------------
  scenarios.push({
    name: 'reduced-motion',
    screenshot: 'reduced-motion-cloudfield.png',
    check: {
      path: '/#/stillwater',
      reducedMotion: true,
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 600,
      timeoutMs: 40000,
      evals: [page(`
        await __raf(); await __raf();
        const start = __diag();
        const t0 = performance.now();
        document.getElementById('next-stop').click();
        const arrived = await __until(() => __diag().state === 'idle' && __diag().route === 'cloudfield', 9000);
        const elapsedMs = Math.round(performance.now() - t0);
        const after = __diag();
        return { start, arrived, elapsedMs, after, hash: location.hash, calmAttr: document.body.dataset.calm };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.start.reducedMotion, true, 'emulated reducedMotion');
      c.eq(r.start.calmMotion, false, 'calmMotion preference still false');
      c.eq(r.start.state, 'idle', 'start idle');
      c.check(r.start.scene && r.start.scene.id === 'stillwater', 'stillwater scene present');
      c.eq(r.start.scene.reduced, true, 'scene reduced flag');
      c.eq(r.calmAttr, 'on', 'body data-calm on');
      c.check(r.arrived, 'reduced-motion transition completes', r.after.state);
      c.eq(r.after.route, 'cloudfield', 'route after next');
      c.eq(r.after.state, 'idle', 'idle after next');
      c.eq(r.after.sceneId, 'cloudfield', 'scene after next');
      c.check(r.after.scene && r.after.scene.id === 'cloudfield', 'cloudfield scene present');
      c.eq(r.after.scene.reduced, true, 'next scene reduced');
      c.eq(r.after.reducedMotion, true, 'reducedMotion persists across transition');
      c.eq(r.hash, '#/cloudfield', 'hash after next');
      c.eq(r.after.errors.length, 0, 'diagnostics errors');
      c.note(`reducedMotion=true, calmMotion=false, transition ${r.elapsedMs} ms`);
      c.note('stillwater -> cloudfield completes under reduced motion');
    },
  });

  // 10b. calm-motion-toggle ------------------------------------------------
  scenarios.push({
    name: 'calm-motion-toggle',
    check: {
      path: '/',
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 400,
      timeoutMs: 40000,
      evals: [page(`
        const bootId = window.__serenity.bootId;
        const before = __diag();
        __key('?');
        await __sleep(250);
        const helpOpen = document.getElementById('help').matches(':popover-open');
        const toggle = document.getElementById('calm-motion-toggle');
        toggle.click();
        await __sleep(200);
        const dOn = __diag();
        const on = {
          reducedMotion: dOn.reducedMotion,
          calmMotion: dOn.calmMotion,
          bodyCalm: document.body.dataset.calm,
          stored: localStorage.getItem('serenity.motion'),
          ariaChecked: toggle.getAttribute('aria-checked'),
          sceneReduced: dOn.scene ? dOn.scene.reduced : null,
        };
        toggle.click();
        await __sleep(150);
        const dOff = __diag();
        const off = {
          reducedMotion: dOff.reducedMotion,
          calmMotion: dOff.calmMotion,
          bodyCalm: document.body.dataset.calm,
          stored: localStorage.getItem('serenity.motion'),
          ariaChecked: toggle.getAttribute('aria-checked'),
          sceneReduced: dOff.scene ? dOff.scene.reduced : null,
        };
        return { bootId, before, helpOpen, on, off, errors: __diag().errors, bootIdAfter: window.__serenity.bootId };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.before.reducedMotion, false, 'reducedMotion before');
      c.eq(r.before.calmMotion, false, 'calmMotion before');
      c.eq(r.helpOpen, true, 'help opened via ?');
      c.eq(r.on.reducedMotion, true, 'reducedMotion after toggle on');
      c.eq(r.on.calmMotion, true, 'calmMotion after toggle on');
      c.eq(r.on.bodyCalm, 'on', 'body data-calm after toggle on');
      c.eq(r.on.stored, 'calm', 'localStorage serenity.motion after toggle on');
      c.eq(r.on.ariaChecked, 'true', 'switch aria-checked true');
      c.eq(r.on.sceneReduced, true, 'hub scene receives reduced motion');
      c.eq(r.off.reducedMotion, false, 'reducedMotion after toggle off');
      c.eq(r.off.calmMotion, false, 'calmMotion after toggle off');
      c.eq(r.off.bodyCalm, 'off', 'body data-calm after toggle off');
      c.eq(r.off.stored, 'auto', 'localStorage serenity.motion after toggle off');
      c.eq(r.off.ariaChecked, 'false', 'switch aria-checked false');
      c.eq(r.off.sceneReduced, false, 'hub scene reduced motion off');
      c.eq(r.bootIdAfter, r.bootId, 'bootId unchanged');
      c.eq(r.errors.length, 0, 'diagnostics errors');
      c.note('calm toggle on -> reducedMotion=true, data-calm=on, serenity.motion=calm');
      c.note('toggling off restores auto/off live');
    },
  });

  // 11. audio-toggle-and-fallback -----------------------------------------
  scenarios.push({
    name: 'audio-toggle-and-fallback',
    check: {
      path: '/#/stillwater',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 500,
      timeoutMs: 40000,
      evals: [page(`
        const beforeGesture = __diag();
        __gesture();
        await __sleep(2500);
        const afterUnlock = __diag();
        document.getElementById('sound-toggle').click();
        await __sleep(650);
        const dOff = __diag();
        const offUi = {
          label: document.getElementById('sound-label').textContent,
          pressed: document.getElementById('sound-toggle').getAttribute('aria-pressed'),
          state: document.getElementById('sound-toggle').dataset.soundState,
        };
        document.getElementById('sound-toggle').click();
        await __sleep(700);
        const dOn = __diag();
        const onUi = {
          label: document.getElementById('sound-label').textContent,
          pressed: document.getElementById('sound-toggle').getAttribute('aria-pressed'),
          state: document.getElementById('sound-toggle').dataset.soundState,
        };
        return { beforeGesture, afterUnlock, off: dOff, offUi, on: dOn, onUi };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.beforeGesture.audio.context, 'none', 'no AudioContext before gesture');
      c.eq(r.beforeGesture.audio.unlocked, false, 'locked before gesture');
      c.eq(r.afterUnlock.audio.unlocked, true, 'unlocked after gesture');
      c.eq(r.afterUnlock.audio.context, 'running', 'context running');
      c.eq(r.afterUnlock.audio.enabled, true, 'audio enabled');
      c.eq(r.afterUnlock.audio.stopId, 'stillwater', 'stopId stillwater');
      // All five stops ship verified tracks (see CREDITS.md), so a track must win.
      c.eq(r.afterUnlock.audio.mode, 'track', 'track mode after unlock + 2.5 s');
      c.check(
        r.afterUnlock.audio.mode === 'bed' || r.afterUnlock.audio.mode === 'track',
        'fallback mode never off after unlock',
        r.afterUnlock.audio.mode,
      );
      c.eq(r.off.audio.enabled, false, 'audio.enabled false after sound toggle');
      c.eq(r.off.audio.context, 'running', 'context stays running when muted');
      c.eq(r.off.hud.sound, 'off', 'hud sound off');
      c.eq(r.offUi.label, 'Sound off', 'sound label');
      c.eq(r.offUi.pressed, 'false', 'aria-pressed false');
      c.eq(r.on.audio.enabled, true, 'audio.enabled true after second toggle');
      c.eq(r.on.hud.sound, 'on', 'hud sound on');
      c.check(r.on.audio.mode === 'track' || r.on.audio.mode === 'bed', 'audio resumes in track|bed', r.on.audio.mode);
      c.eq(r.onUi.label, 'Sound on', 'sound label on');
      c.eq(r.onUi.pressed, 'true', 'aria-pressed true');
      c.eq(r.on.errors.length, 0, 'diagnostics errors');
      c.eq(report.failedRequests.length, 0, 'failed requests');
      c.note('gesture unlock -> context running, track mode');
      c.note('sound toggle off/on updates UI + enabled');
    },
  });

  // 11b. audio-track-per-stop ---------------------------------------------
  scenarios.push({
    name: 'audio-track-per-stop',
    check: {
      path: '/#/stillwater',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 500,
      timeoutMs: 70000,
      evals: [page(`
        __gesture();
        const results = [];
        for (let i = 0; i < ${JSON.stringify(STOP_IDS)}.length; i++) {
          const id = ${JSON.stringify(STOP_IDS)}[i];
          let arrived = true;
          if (i > 0) {
            document.getElementById('next-stop').click();
            arrived = await __until(() => __diag().state === 'idle' && __diag().route === id, 10000);
          }
          let gotTrack = false;
          if (arrived) {
            await __sleep(900);
            gotTrack = await __until(() => {
              const a = __diag().audio;
              return a.mode === 'track' && a.stopId === id;
            }, 6000);
          }
          const d = __diag();
          results.push({ id, arrived, gotTrack, audio: d.audio, route: d.route, state: d.state });
        }
        return { results, errors: __diag().errors, bootId: window.__serenity.bootId };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.results.length, STOP_IDS.length, 'stop count');
      for (const item of r.results) {
        c.check(item.arrived, `${item.id}: transition settles`, item);
        c.check(item.gotTrack, `${item.id}: own track plays`, item.audio);
        c.eq(item.audio.stopId, item.id, `${item.id}: audio stopId`);
        if (item.gotTrack) c.eq(item.audio.mode, 'track', `${item.id}: track mode`);
      }
      c.eq(r.errors.length, 0, 'diagnostics errors');
      c.eq(report.failedRequests.length, 0, 'failed requests');
      c.note('stillwater, cloudfield, hush, quietgarden, silentink each reach track mode');
    },
  });

  // 12. hidden-tab-pause ---------------------------------------------------
  scenarios.push({
    name: 'hidden-tab-pause',
    check: {
      path: '/#/stillwater',
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 500,
      timeoutMs: 40000,
      evals: [
        page(`
          __gesture();
          await __sleep(500);
          const unlocked = __diag().audio;
          document.getElementById('drift-toggle').click();
          await __sleep(150);
          const menuOpen = document.getElementById('drift-menu').matches(':popover-open');
          document.querySelector('#drift-menu [data-minutes="5"]').click();
          await __sleep(450);
          const d = __diag();
          return {
            unlocked,
            menuOpen,
            diag: d,
            status: document.getElementById('drift-status').textContent,
            menuStillOpen: document.getElementById('drift-menu').matches(':popover-open'),
          };
        `),
        page(`
          const before = __diag();
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
          await __sleep(1500);
          const hidden = __diag();
          return { before, hidden, hiddenFlag: Boolean(document.hidden) };
        `),
        page(`
          let restored = true;
          try { delete document.hidden; } catch { restored = false; }
          if (!restored || Boolean(document.hidden)) {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
          }
          document.dispatchEvent(new Event('visibilitychange'));
          await __sleep(900);
          const shown = __diag();
          return {
            shown,
            hiddenFlag: Boolean(document.hidden),
            status: document.getElementById('drift-status').textContent,
            errors: shown.errors,
          };
        `),
      ],
    },
    verify(report, c) {
      const start = report.evals[0];
      const hidden = report.evals[1];
      const back = report.evals[2];
      const a0 = start.unlocked;
      c.eq(a0.unlocked, true, 'audio unlocked');
      c.eq(a0.context, 'running', 'audio running before hide');
      c.check(start.menuOpen, 'drift menu opened', start.menuStillOpen);
      c.eq(start.menuStillOpen, false, 'drift menu closes after selection');
      c.eq(start.diag.rituals.driftMinutes, 5, 'driftMinutes=5');
      c.check(start.diag.rituals.remainingMs > 4 * 60000, 'drift countdown started', start.diag.rituals.remainingMs);
      c.check(/^drifting off in 0[45]:\d\d$/.test(start.status), 'drift status format', start.status);

      c.check(hidden.hiddenFlag, 'document.hidden overridden true');
      c.eq(hidden.hidden.audio.context, 'suspended', 'audio context suspended while hidden');
      const delta = Math.abs(hidden.hidden.rituals.remainingMs - hidden.before.rituals.remainingMs);
      c.check(delta <= 50, 'drift remainingMs frozen while hidden (<= 50 ms)', { before: hidden.before.rituals.remainingMs, after: hidden.hidden.rituals.remainingMs });
      c.eq(hidden.hidden.rituals.driftMinutes, 5, 'drift still active while hidden');
      c.eq(hidden.hidden.rituals.sleeping, false, 'not sleeping while hidden');
      c.eq(hidden.hidden.rituals.fading, false, 'not fading while hidden');

      c.eq(back.hiddenFlag, false, 'document.hidden restored false');
      c.eq(back.shown.audio.context, 'running', 'audio context resumed on return');
      c.check(
        back.shown.rituals.remainingMs <= hidden.before.rituals.remainingMs - 200,
        'drift remainingMs resumes decreasing',
        { before: hidden.before.rituals.remainingMs, resumed: back.shown.rituals.remainingMs },
      );
      c.eq(back.shown.rituals.driftMinutes, 5, 'drift still active after return');
      c.check(/^drifting off in 0[45]:\d\d$/.test(back.status), 'drift status restored', back.status);
      c.eq(back.errors.length, 0, 'diagnostics errors');
      c.note(`context suspended while hidden; remainingMs frozen at ${hidden.before.rituals.remainingMs}`);
      c.note('context running and countdown resumed after return');
    },
  });

  // 13. mobile-touch -------------------------------------------------------
  scenarios.push({
    name: 'mobile-touch',
    screenshot: 'mobile-touch.png',
    check: {
      path: '/#/stillwater',
      mobile: true,
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 700,
      timeoutMs: 45000,
      evals: [
        page(`
          await __raf(); await __raf();
          const stop = __diag();
          const bar = document.getElementById('ritual-bar');
          const barRect = bar.getBoundingClientRect().toJSON();
          const barControls = [...bar.querySelectorAll('button, a')].map((el) => {
            const r = el.getBoundingClientRect();
            return { id: el.id, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          });
          const iw = innerWidth;
          const ih = innerHeight;
          location.hash = '#/';
          const atHub = await __until(() => __diag().state === 'idle' && __diag().route === 'hub', 9000);
          const chips = [...document.querySelectorAll('#stop-list a')].map((a) => {
            const r = a.getBoundingClientRect();
            return { stop: a.dataset.stop, href: a.getAttribute('href'), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          });
          const hub = {
            atHub,
            chipCount: chips.length,
            chips,
            hubHidden: document.getElementById('hub').hidden,
            stopHudHidden: document.getElementById('stop-hud').hidden,
          };
          location.hash = '#/stillwater';
          const back = await __until(() => __diag().state === 'idle' && __diag().route === 'stillwater', 9000);
          return {
            iw,
            ih,
            stopDiag: { view: stop.view, route: stop.route, webgl: stop.webgl, coarsePointer: stop.coarsePointer, dpr: stop.dpr, quality: stop.quality },
            barRect,
            barControls,
            hub,
            back,
          };
        `),
        page(`
          await __raf(); await __raf();
          const count = () => __diag().scene.presses;
          const start = count();
          // drag 50 px on the canvas: wake only, no press
          __pointerDown(200, 430, 11, 'touch', true);
          await __sleep(40);
          for (let i = 1; i <= 5; i++) {
            __pointerMove(200 + 10 * i, 430, 11, 'touch');
            await __sleep(30);
          }
          await __sleep(40);
          __pointerUp(250, 430, 11, 'touch', true);
          await __sleep(150);
          const afterDrag = count();
          // simple tap: one press
          __pointerDown(195, 440, 11, 'touch', true);
          await __sleep(60);
          __pointerUp(195, 440, 11, 'touch', true);
          await __sleep(150);
          const afterTap = count();
          // multi-touch: secondary down+up must not press; primary release presses once
          __pointerDown(210, 450, 11, 'touch', true);
          await __sleep(40);
          __pointerDown(280, 500, 12, 'touch', false);
          await __sleep(40);
          __pointerUp(280, 500, 12, 'touch', false);
          await __sleep(100);
          const afterSecondary = count();
          __pointerUp(212, 451, 11, 'touch', true);
          await __sleep(150);
          const afterMulti = count();
          const d = __diag();
          return {
            start,
            afterDrag,
            afterTap,
            afterSecondary,
            afterMulti,
            scene: d.scene,
            errors: d.errors,
            state: d.state,
            route: d.route,
          };
        `),
      ],
    },
    verify(report, c) {
      const layout = report.evals[0];
      const touch = report.evals[1];
      c.eq(layout.iw, 390, 'innerWidth');
      c.eq(layout.ih, 844, 'innerHeight');
      c.eq(layout.stopDiag.view, 'stop', 'mobile stop view');
      c.eq(layout.stopDiag.route, 'stillwater', 'mobile stop route');
      c.eq(layout.stopDiag.webgl, 'on', 'mobile webgl on');
      c.eq(layout.stopDiag.coarsePointer, true, 'coarse pointer detected');
      c.check(layout.barRect.left >= 0 && layout.barRect.right <= layout.iw, 'ritual bar within viewport width', layout.barRect);
      c.check(layout.barRect.top >= 0 && layout.barRect.bottom <= layout.ih, 'ritual bar within viewport height', layout.barRect);
      for (const ctrl of layout.barControls) {
        c.check(ctrl.left >= 0 && ctrl.right <= layout.iw && ctrl.top >= 0 && ctrl.bottom <= layout.ih, `ritual control ${ctrl.id} inside viewport`, ctrl);
      }
      c.check(layout.hub.atHub, 'returns to hub', layout.hub);
      c.eq(layout.hub.chipCount, 5, 'hub chips count');
      c.eq(layout.hub.hubHidden, false, 'hub visible');
      c.eq(layout.hub.stopHudHidden, true, 'stop HUD hidden on hub');
      for (const chip of layout.hub.chips) {
        c.check(chip.left >= 0 && chip.right <= layout.iw && chip.top >= 0 && chip.bottom <= layout.ih, `chip ${chip.stop} within viewport`, chip);
      }
      c.check(layout.back, 'returns to stillwater', layout.route);

      c.eq(touch.start, 0, 'initial presses');
      c.eq(touch.afterDrag, touch.start, 'touch drag 50 px emits no press');
      c.eq(touch.afterTap, touch.start + 1, 'tap emits one press');
      c.eq(touch.afterSecondary, touch.afterTap, 'secondary touch down+up emits no press');
      c.eq(touch.afterMulti, touch.afterTap + 1, 'primary release emits exactly one press');
      c.check(touch.scene && touch.scene.moves > 0, 'touch moves counted', touch.scene?.moves);
      c.eq(touch.errors.length, 0, 'diagnostics errors');
      c.note('390x844, chips + ritual bar within viewport');
      c.note('drag no press; tap +1; multi-touch secondary ignored, primary +1');
    },
  });

  // 14. no-webgl -----------------------------------------------------------
  scenarios.push({
    name: 'no-webgl',
    screenshot: 'no-webgl-stillwater.png',
    check: {
      path: '/',
      noWebgl: true,
      autoplayOk: true,
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 400,
      timeoutMs: 40000,
      evals: [page(`
        const hub = {
          diag: __diag(),
          chipCount: document.querySelectorAll('#stop-list a').length,
          hubHidden: document.getElementById('hub').hidden,
          bodyBg: getComputedStyle(document.body).backgroundImage,
          bodyWebgl: document.body.dataset.webgl,
        };
        __gesture();
        await __sleep(120);
        document.querySelector('#stop-list a[data-stop="stillwater"]').click();
        const arrived = await __until(() => __diag().state === 'idle' && __diag().route === 'stillwater', 9000);
        await __sleep(2200);
        const stop = __diag();
        return {
          hub,
          arrived,
          stop,
          hash: location.hash,
          title: document.title,
          stopTitle: document.getElementById('stop-title').textContent,
          stopLine: document.getElementById('stop-line').textContent,
          hubHidden: document.getElementById('hub').hidden,
          stopHudHidden: document.getElementById('stop-hud').hidden,
          activeId: document.activeElement ? document.activeElement.id : null,
          bodyBg: getComputedStyle(document.body).backgroundImage,
          bodyWebgl: document.body.dataset.webgl,
          bodyView: document.body.dataset.view,
        };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      const stopMeta = STOPS_BY_ID.get('stillwater');
      c.eq(r.hub.diag.webgl, 'off', 'hub webgl off');
      c.eq(r.hub.diag.view, 'hub', 'hub view');
      c.eq(r.hub.diag.state, 'idle', 'hub state idle');
      c.eq(r.hub.diag.scene, null, 'hub has no WebGL scene');
      c.eq(r.hub.chipCount, 5, 'hub chips rendered');
      c.eq(r.hub.hubHidden, false, 'hub visible');
      c.eq(r.hub.bodyWebgl, 'off', 'body data-webgl off');
      c.check(r.hub.bodyBg !== 'none' && r.hub.bodyBg.includes('gradient'), 'hub gradient fallback painted', r.hub.bodyBg);

      c.check(r.arrived, 'stop still navigates without WebGL', r.stop.state);
      c.eq(r.stop.webgl, 'off', 'stop webgl off');
      c.eq(r.stop.view, 'stop', 'stop view');
      c.eq(r.stop.route, 'stillwater', 'stop route');
      c.eq(r.stop.sceneId, 'stillwater', 'stop sceneId follows route');
      c.eq(r.stop.state, 'idle', 'stop state idle');
      c.eq(r.stop.scene, null, 'stop has no WebGL scene');
      c.eq(r.bodyWebgl, 'off', 'body data-webgl off on stop');
      c.eq(r.bodyView, 'stop', 'body data-view stop');
      c.eq(r.hash, '#/stillwater', 'hash');
      c.eq(r.title, 'Stillwater — Serenity', 'title');
      c.eq(r.stopTitle, stopMeta.title, '#stop-title');
      c.eq(r.stopLine, stopMeta.line, '#stop-line');
      c.eq(r.hubHidden, true, 'hub hidden on stop');
      c.eq(r.stopHudHidden, false, 'stop HUD visible');
      c.eq(r.activeId, 'stop-title', 'focus #stop-title');
      c.check(r.bodyBg !== 'none' && r.bodyBg.includes('gradient'), 'stop gradient fallback painted', r.bodyBg);
      c.eq(r.stop.audio.unlocked, true, 'audio unlocked after gesture without WebGL');
      c.check(r.stop.audio.mode === 'track' || r.stop.audio.mode === 'bed', 'audio plays without WebGL', r.stop.audio.mode);
      c.check(r.stop.audio.mode !== 'off', 'audio not off without WebGL', r.stop.audio.mode);
      c.eq(r.stop.audio.stopId, 'stillwater', 'audio stopId');
      c.eq(r.stop.errors.length, 0, 'diagnostics errors');
      c.eq(report.failedRequests.length, 0, 'failed requests');
      c.note('webgl=off, gradient fallback on hub + stop');
      c.note(`stop navigates, audio.mode=${r.stop.audio.mode}, zero errors`);
    },
  });

  // 15. drift-off-ui -------------------------------------------------------
  scenarios.push({
    name: 'drift-off-ui',
    check: {
      path: '/#/hush',
      waitFor: "window.__serenity && window.__serenity.state === 'idle'",
      waitMs: 500,
      timeoutMs: 40000,
      evals: [page(`
        const toggle = document.getElementById('drift-toggle');
        const menu = document.getElementById('drift-menu');
        toggle.click();
        await __sleep(180);
        const open = {
          popover: menu.matches(':popover-open'),
          expanded: toggle.getAttribute('aria-expanded'),
        };
        document.querySelector('#drift-menu [data-minutes="5"]').click();
        await __sleep(350);
        const d = __diag();
        const selected = {
          popover: menu.matches(':popover-open'),
          expanded: toggle.getAttribute('aria-expanded'),
          status: document.getElementById('drift-status').textContent,
          rituals: d.rituals,
          state: d.state,
          route: d.route,
        };
        __key('Escape');
        const atHub = await __until(() => __diag().state === 'idle' && __diag().route === 'hub', 9000);
        const hub = {
          diag: __diag(),
          status: document.getElementById('drift-status').textContent,
          hash: location.hash,
          stopHudHidden: document.getElementById('stop-hud').hidden,
        };
        return { open, selected, atHub, hub };
      `)],
    },
    verify(report, c) {
      const r = report.evals[0];
      c.eq(r.open.popover, true, 'drift menu opens');
      c.eq(r.open.expanded, 'true', 'drift toggle aria-expanded true');
      c.eq(r.selected.popover, false, 'drift menu closes after choosing');
      c.eq(r.selected.expanded, 'false', 'drift toggle aria-expanded false');
      c.check(/^drifting off in 0[45]:\d\d$/.test(r.selected.status), 'drift status text', r.selected.status);
      c.eq(r.selected.rituals.driftMinutes, 5, 'driftMinutes=5');
      c.check(r.selected.rituals.remainingMs > 0, 'remainingMs positive', r.selected.rituals.remainingMs);
      c.eq(r.selected.rituals.sleeping, false, 'not sleeping yet');
      c.eq(r.selected.rituals.fading, false, 'not fading yet');
      c.eq(r.selected.route, 'hush', 'still on hush');
      c.check(r.atHub, 'Escape returns to hub', r.hub?.diag?.state);
      c.eq(r.hub.diag.view, 'hub', 'hub view');
      c.eq(r.hub.diag.route, 'hub', 'hub route');
      c.eq(r.hub.diag.rituals.driftMinutes, 0, 'driftMinutes cleared on hub');
      c.eq(r.hub.diag.rituals.remainingMs, 0, 'remainingMs cleared on hub');
      c.eq(r.hub.status, '', 'drift status cleared');
      c.eq(r.hub.hash, '#/', 'hash #/');
      c.eq(r.hub.stopHudHidden, true, 'stop HUD hidden');
      c.eq(r.hub.diag.errors.length, 0, 'diagnostics errors');
      c.note('drift menu open -> 5 min selected -> status shows countdown');
      c.note('Escape to hub cancels drift and clears status');
    },
  });

  return scenarios;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export async function runAcceptance(options = {}) {
  const screenshotsDir = path.resolve(options.screenshotsDir ?? DEFAULT_SCREENSHOTS_DIR);
  const filter = options.filter ? String(options.filter) : null;
  await fs.mkdir(screenshotsDir, { recursive: true });

  const scenarios = [];
  const screenshots = [];
  const definitions = buildScenarios().filter((def) => !filter || def.name.includes(filter));

  for (const def of definitions) {
    const out = def.screenshot ? path.join(screenshotsDir, def.screenshot) : undefined;
    const checkOptions = {
      timeoutMs: 40000,
      waitMs: 300,
      ...def.check,
    };
    if (out) checkOptions.out = out;

    const report = await runCheck(checkOptions);
    const c = createChecks();
    c.check(report.ok, 'runCheck clean', {
      errors: report.errors,
      consoleErrors: report.consoleErrors,
    });
    if (report.ok) {
      try {
        def.verify(report, c);
      } catch (error) {
        c.check(false, `verify threw: ${error?.message ?? error}`);
      }
    }

    if (report.screenshot) screenshots.push(report.screenshot);
    const { failures, facts } = c.result();
    const ok = report.ok && failures.length === 0;
    const entry = {
      name: def.name,
      ok,
      details: ok ? facts : failures,
    };
    if (!ok) entry.report = report;
    scenarios.push(entry);

    const detail = ok ? facts.join('; ') : failures.join('; ');
    console.log(`${ok ? 'PASS' : 'FAIL'} ${def.name} — ${detail}`);
  }

  const passed = scenarios.filter((s) => s.ok).length;
  const failed = scenarios.length - passed;
  const result = {
    ok: failed === 0 && scenarios.length > 0,
    passed,
    failed,
    scenarios,
    screenshots,
  };

  if (options.report) {
    try {
      const reportPath = path.resolve(options.report);
      await fs.mkdir(path.dirname(reportPath), { recursive: true });
      await fs.writeFile(reportPath, `${JSON.stringify(result, null, 2)}\n`);
    } catch (error) {
      result.ok = false;
      result.reportError = `report write failed: ${error?.message ?? error}`;
    }
  }

  return result;
}

const USAGE = `Usage: node tests/browser/acceptance.mjs [options]

  --report <path>   write the JSON acceptance report to <path>
  --filter <text>   only run scenarios whose name includes <text>
  -h, --help        show this help

Prints one PASS/FAIL line per scenario and exits 1 when any scenario fails.
Screenshots are saved under /tmp/opencode/screenshots/acceptance/.`;

function parseCliArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--report' || arg === '--filter') {
      let value = inline;
      if (value === undefined) {
        if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
        value = argv[++i];
      }
      options[arg === '--report' ? 'report' : 'filter'] = value;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

async function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`acceptance.mjs: ${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const onSignal = (signal) => {
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const report = await runAcceptance(options);
  const total = report.passed + report.failed;
  console.log(`\n${report.ok ? 'ACCEPTANCE PASS' : 'ACCEPTANCE FAIL'} — ${report.passed}/${total} passed, ${report.failed} failed`);
  if (report.screenshots.length) {
    console.log(`screenshots: ${report.screenshots.length} under /tmp/opencode/screenshots/acceptance/`);
  }
  if (report.reportError) console.error(report.reportError);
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
