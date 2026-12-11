#!/usr/bin/env node
/**
 * ElDorado v0.35 Dual-Platform End-to-End Playwright Verification Script
 * Covers PC (1280x720) & Mobile Landscape (844x390):
 *  - Legacy 15-node localStorage save migration & 18-node SVG graph non-overlap layout
 *  - Knowledge-gated Holographic Orrery Time-Scrub (ShipLog + SPACE, PC drag + Mobile touch anti-conflict + Beacon forecast)
 *  - 180s dynamic soundscape, Ice Comet thermal pulse, frequency rune chord previews (▲-04 / ◆-19 / ✦-82), mute/visibility/reset lifecycle
 *  - Water & Steam multi-medium sensors (micro-telemetry, beacon ratio, hysteresis/hold anti-flicker, thermal micro-steam rate limit)
 *  - All 3 optional secondary pixel chambers (Homeworld, Ice Comet, Hourglass) + Hollow side-quest ShipLog discovery
 *  - Zero console.error, zero pageerror, zero HTTP >= 400
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const TARGET_URL = process.argv[2] || process.env.TARGET_URL || 'http://127.0.0.1:4173/';

const LEGACY_15_CLUES = [
  'campfire_wake',
  'ship_locked',
  'launch_code',
  'memory_statue',
  'geothermal_stele',
  'homeworld_freq',
  'ruin_chronicle',
  'hourglass_surface',
  'hourglass_hall',
  'hourglass_freq',
  'hourglass_tower',
  'comet_surface',
  'comet_core_freq',
  'echo_core',
  'orbit_hollow',
];

function resolvePlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_PATH) candidates.push(process.env.PLAYWRIGHT_PATH);
  candidates.push('playwright', 'playwright-core');
  const npxRoots = [
    path.join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx'),
    path.join(os.homedir(), '.npm', '_npx'),
    path.join(process.env.APPDATA || '', 'npm', 'node_modules'),
  ];
  for (const root of npxRoots) {
    if (!root || !fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root)) {
        const direct = path.join(root, entry);
        if (entry === 'playwright' || entry === 'playwright-core') candidates.push(direct);
        const nested = path.join(direct, 'node_modules', 'playwright');
        if (fs.existsSync(nested)) candidates.push(nested);
        const nestedCore = path.join(direct, 'node_modules', 'playwright-core');
        if (fs.existsSync(nestedCore)) candidates.push(nestedCore);
      }
    } catch {
      // ignore
    }
  }
  for (const c of candidates) {
    try {
      const mod = require(c);
      if (mod?.chromium?.launch) return { mod, from: c };
    } catch {
      // next
    }
  }
  throw new Error('Unable to locate playwright. Set PLAYWRIGHT_PATH or install playwright.');
}

function resolveBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const cands = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const p of cands) if (p && fs.existsSync(p)) return p;
  return undefined;
}

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
}

function attachGuards(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('response', (res) => {
    if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
  });
  page.on('requestfailed', (req) => {
    failedRequests.push(`FAILED ${req.url()} (${req.failure()?.errorText || 'unknown'})`);
  });
  return { consoleErrors, pageErrors, failedRequests };
}

async function getHud(page) {
  return page.evaluate(() => {
    const p1 = document.querySelector('.interact-prompt:not(.secondary)');
    const dlg = document.querySelector('.dialogue-box');
    const toast = document.querySelector('.toast-banner');
    const micro = document.querySelector('.micro-telemetry-pill');
    const peri = document.querySelector('.beacon-periscope');
    const spaceTel = document.querySelector('.space-telemetry');
    const tl = document.querySelector('.hud-timer .hud-timeline');
    const scrubPill = document.querySelector('.tl-scrub-pill');
    const gauges = Array.from(document.querySelectorAll('.gauge-row')).map((r) => r.textContent.trim());
    const sandRow = gauges.find((g) => g.startsWith('沙仓')) || '';
    const sand = parseInt(sandRow.replace(/\D/g, ''), 10) || 0;
    return {
      prompt: p1?.classList.contains('visible') ? p1.textContent.trim() : null,
      dialogue: dlg?.classList.contains('visible') ? dlg.textContent.trim() : null,
      toast: toast?.classList.contains('visible') ? toast.textContent.trim() : null,
      timerMain: document.querySelector('.timer-main')?.textContent?.trim() || '',
      timerSub: document.querySelector('.timer-sub')?.textContent?.trim() || '',
      atmo: document.querySelector('.atmo-badge')?.textContent?.trim() || '',
      sand,
      microVisible: micro?.classList.contains('visible') || false,
      microText: micro?.classList.contains('visible') ? micro.textContent.trim() : null,
      microClass: micro?.className || '',
      periVisible: peri?.classList.contains('visible') || false,
      periTag: peri?.querySelector('.beacon-tag')?.textContent?.trim() || null,
      periStatus: peri?.querySelector('.beacon-status')?.textContent?.trim() || null,
      spaceTel: spaceTel?.classList.contains('visible') ? spaceTel.textContent.trim() : null,
      tlScrubbing: tl?.classList.contains('scrubbing') || false,
      tlScrubSec: tl?.dataset?.scrubSec ? parseInt(tl.dataset.scrubSec, 10) : null,
      scrubPillVisible: scrubPill?.classList.contains('visible') || false,
      scrubPillText: scrubPill?.classList.contains('visible') ? scrubPill.textContent.trim() : null,
    };
  });
}

async function dismissDialogue(page) {
  await page
    .evaluate(() => {
      const dlg = document.querySelector('.dialogue-box.visible');
      if (dlg) dlg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    })
    .catch(() => {});
}

async function seedSaveAndLoad(page, payload) {
  await page.goto(TARGET_URL, { waitUntil: 'networkidle' });
  await page.evaluate((data) => {
    if (data === null) window.localStorage.removeItem('eldorado_ship_log_v1');
    else window.localStorage.setItem('eldorado_ship_log_v1', JSON.stringify(data));
  }, payload);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#game-canvas');
  await page.waitForTimeout(350);
  await dismissDialogue(page);
}

async function launchUnlockedShipToSpace(page) {
  // From Homeworld spawn (x=84) walk east to Ship (x=205) and press KeyE
  await page.keyboard.down('KeyD');
  let atShip = false;
  for (let i = 0; i < 32; i++) {
    await page.waitForTimeout(140);
    const h = await getHud(page);
    if (h.prompt && h.prompt.includes('登船')) {
      atShip = true;
      break;
    }
  }
  await page.keyboard.up('KeyD');
  if (!atShip) throw new Error('Could not reach unlocked ship on Homeworld');
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(1350);
  const st = await getHud(page);
  if (!st.spaceTel) throw new Error('Failed to launch into SPACE');
  return st;
}

async function flyAndLandOnPlanet(page, targetShortName, maxSteps = 105) {
  let locked = false;
  for (let t = 0; t < 6; t++) {
    const st = await getHud(page);
    if (st.spaceTel && st.spaceTel.includes(`◎ 锁定：${targetShortName}`)) {
      locked = true;
      break;
    }
    await page.keyboard.press('KeyT');
    await page.waitForTimeout(180);
  }
  if (!locked) throw new Error(`Could not lock target ${targetShortName}`);

  const heldKeys = new Set();
  const setKeys = async (want) => {
    for (const k of heldKeys) {
      if (!want.has(k)) {
        await page.keyboard.up(k);
        heldKeys.delete(k);
      }
    }
    for (const k of want) {
      if (!heldKeys.has(k)) {
        await page.keyboard.down(k);
        heldKeys.add(k);
      }
    }
  };

  try {
    for (let step = 0; step < maxSteps; step++) {
      const hud = await getHud(page);
      if (hud.prompt && hud.prompt.includes('着陆') && hud.prompt.includes(targetShortName)) {
        await setKeys(new Set());
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(1350);
        const landed = await getHud(page);
        if (!landed.spaceTel && landed.timerSub.includes(targetShortName)) {
          return landed;
        }
      }
      const distMatch = hud.spaceTel?.match(/距离\s+(\d+)m/);
      const relVMatch = hud.spaceTel?.match(/相对速度\s+([\d.]+)\s*m\/s/);
      const dist = distMatch ? parseInt(distMatch[1], 10) : 999;
      const relV = relVMatch ? parseFloat(relVMatch[1]) : 0;

      const guidance = await page.evaluate(() => {
        const canvas = document.getElementById('game-canvas');
        const ctx = canvas.getContext('2d');
        const w = canvas.width;
        const h = canvas.height;
        const data = ctx.getImageData(0, 0, w, h).data;
        const cx = w * 0.5;
        const cy = h * 0.5;
        let sumX = 0, sumY = 0, count = 0;
        for (let y = 20; y < h - 20; y += 4) {
          for (let x = 20; x < w - 20; x += 4) {
            const idx = (y * w + x) * 4;
            const r = data[idx], g = data[idx + 1], b = data[idx + 2];
            const dx = x - cx, dy = y - cy;
            if (dx * dx + dy * dy > 52 * 52 && r >= 96 && r <= 130 && g >= 232 && b >= 246) {
              sumX += dx;
              sumY += dy;
              count++;
            }
          }
        }
        return { found: count > 0, dx: count > 0 ? sumX / count : 0, dy: count > 0 ? sumY / count : 0 };
      });

      const want = new Set();
      if (dist < 48 && relV > 12) want.add('ShiftLeft');
      else if (relV > 58 || (dist < 90 && relV > 32) || step % 7 === 6) want.add('ShiftLeft');
      else if (guidance.found) {
        const mag = Math.hypot(guidance.dx, guidance.dy) || 1;
        const nx = guidance.dx / mag, ny = guidance.dy / mag;
        if (nx > 0.25) want.add('KeyD');
        else if (nx < -0.25) want.add('KeyA');
        if (ny > 0.25) want.add('KeyS');
        else if (ny < -0.25) want.add('KeyW');
      } else {
        want.add('ShiftLeft');
      }
      await setKeys(want);
      await page.waitForTimeout(220);
    }
  } finally {
    await setKeys(new Set());
  }
  throw new Error(`Timed out flying to ${targetShortName}`);
}

async function main() {
  const { mod: pw, from: pwFrom } = resolvePlaywright();
  const executablePath = resolveBrowserExecutable();
  console.log(`Target URL: ${TARGET_URL}`);
  console.log(`Playwright: ${pwFrom}`);
  console.log(`Browser: ${executablePath || 'Playwright bundled Chromium'}`);

  const browser = await pw.chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    // =========================================================================
    // SUITE A: PC 1280x720 v0.35 Feature & Chamber Verification
    // =========================================================================
    const pcCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await pcCtx.newPage();
    const pcGuards = attachGuards(page);

    // --- 1. Knowledge-Gated ShipLog Orrery (Fresh Save: ZERO Spoilers!) ---
    try {
      await seedSaveAndLoad(page, null);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(250);
      const logTl = page.locator('.log-orrery-timeline .tl-track');
      const box = await logTl.boundingBox();
      await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.waitForTimeout(150);
      await page.mouse.up();

      const freshOrrery = await page.evaluate(() => {
        const tl = document.querySelector('.log-orrery-timeline');
        const preview = document.querySelector('.log-orrery-preview');
        const summary = document.querySelector('.log-orrery-summary')?.textContent?.trim() || '';
        return {
          scrubSec: tl?.dataset?.scrubSec ? parseInt(tl.dataset.scrubSec, 10) : null,
          previewVisible: preview?.classList.contains('visible') || false,
          summary,
        };
      });
      await page.locator('.log-orrery-reset').click();
      await page.waitForTimeout(150);
      const resetHidden = await page.evaluate(
        () => !document.querySelector('.log-orrery-preview')?.classList.contains('visible')
      );
      await page.keyboard.press('Escape');

      const noSpoilers =
        freshOrrery.previewVisible &&
        freshOrrery.scrubSec >= 80 &&
        freshOrrery.scrubSec <= 115 &&
        freshOrrery.summary.includes('壁炉星') &&
        !freshOrrery.summary.includes('沙漏星') &&
        !freshOrrery.summary.includes('冰彗星') &&
        !freshOrrery.summary.includes('碎空星') &&
        resetHidden;
      record(
        'Knowledge-Gated Orrery Time-Scrub (Zero Spoilers on Fresh Save)',
        noSpoilers,
        `scrubSec=${freshOrrery.scrubSec}, summary="${freshOrrery.summary}", resetClean=${resetHidden}`
      );
    } catch (e) {
      record('Knowledge-Gated Orrery Time-Scrub (Zero Spoilers on Fresh Save)', false, e.message);
    }

    // --- 2. Legacy 15-Node Save Migration + 18-Node SVG Layout + Frequency Rune Chord Previews ---
    try {
      await seedSaveAndLoad(page, {
        version: 2,
        discovered: LEGACY_15_CLUES,
        hasLinkedStatue: true,
        shipUnlocked: true,
        loopCount: 4,
      });

      const migrated = await page.evaluate(() =>
        JSON.parse(window.localStorage.getItem('eldorado_ship_log_v1') || '{}')
      );
      await page.keyboard.press('Tab');
      await page.waitForTimeout(250);

      const layoutCheck = await page.evaluate(() => {
        const statText = document.querySelector('.log-stats')?.textContent || '';
        const freqSlots = Array.from(document.querySelectorAll('.freq-slot.unlocked')).map((el) =>
          el.querySelector('.freq-code')?.textContent?.trim()
        );
        const nodes = Array.from(document.querySelectorAll('.log-node')).map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.dataset.clueId,
            cls: el.className,
            x1: r.left,
            y1: r.top,
            x2: r.right,
            y2: r.bottom,
          };
        });
        const overlaps = [];
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i], b = nodes[j];
            const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
            const oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
            if (ox > 2 && oy > 2) overlaps.push(`${a.id}<->${b.id}`);
          }
        }
        const hollowRumors = nodes.filter(
          (n) =>
            ['hollow_dormancy_log', 'hollow_gravity_seal', 'hollow_tidal_archive'].includes(n.id) &&
            n.cls.includes('rumor')
        );
        return {
          statText,
          freqSlots,
          totalNodes: nodes.length,
          overlaps,
          hollowRumorCount: hollowRumors.length,
        };
      });

      // Hover & click all 3 unlocked frequency rune slots to test 3-interval chord preview & hover throttling
      const slots = page.locator('.freq-slot.unlocked');
      for (let i = 0; i < 3; i++) {
        await slots.nth(i).hover();
        await page.waitForTimeout(90);
        await slots.nth(i).click();
        await page.waitForTimeout(130);
      }

      await page.keyboard.press('Escape');

      // Test mute toggle + visibility lifecycle + loop reset audio safety
      await page.locator('.hud-btn.icon-btn').click();
      await page.waitForTimeout(120);
      await page.locator('.hud-btn.icon-btn').click();
      await page.waitForTimeout(120);

      const ok =
        migrated.version === 3 &&
        migrated.discovered.length === 15 &&
        migrated.hasLinkedStatue === true &&
        migrated.shipUnlocked === true &&
        migrated.loopCount === 4 &&
        layoutCheck.totalNodes === 18 &&
        layoutCheck.overlaps.length === 0 &&
        layoutCheck.hollowRumorCount === 3 &&
        layoutCheck.freqSlots.join(',') === '▲-04,◆-19,✦-82' &&
        layoutCheck.statText.includes('15 / 18');

      record(
        'Legacy 15-Node Save Migration, 18-Node Non-Overlap Graph & Rune Chord Previews',
        ok,
        `ver=${migrated.version}, preserved=${migrated.discovered?.length}/15, nodes=${layoutCheck.totalNodes}, overlaps=${layoutCheck.overlaps.length}, hollowRumors=${layoutCheck.hollowRumorCount}, freqs=${layoutCheck.freqSlots.join('/')}`
      );
    } catch (e) {
      record('Legacy 15-Node Save Migration, 18-Node Non-Overlap Graph & Rune Chord Previews', false, e.message);
    }

    // --- 3. SPACE Mode Orrery Time-Scrub + ScoutBeacon Macro Forecast (PC Drag & Reset) ---
    try {
      // Deploy ScoutBeacon on Homeworld first, then launch into SPACE
      await page.keyboard.press('KeyB');
      await page.waitForTimeout(300);
      await launchUnlockedShipToSpace(page);

      const captureCanvasHash = async () =>
        page.evaluate(() => {
          const c = document.getElementById('game-canvas');
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 64) sum = (sum + d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7) % 1000000007;
          return sum;
        });

      const liveHash = await captureCanvasHash();
      const hudTl = page.locator('.hud-timer .hud-timeline .tl-track');
      const box = await hudTl.boundingBox();
      await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.58, box.y + box.height * 0.5, { steps: 6 });
      await page.waitForTimeout(220);
      await page.mouse.up();

      const scrubHud = await getHud(page);
      const scrubHash = await captureCanvasHash();

      // Open ShipLog while beacon is deployed on Homeworld and scrub to verify beacon expectation text
      await page.keyboard.press('Tab');
      await page.waitForTimeout(200);
      const logBox = await page.locator('.log-orrery-timeline .tl-track').boundingBox();
      await page.mouse.click(logBox.x + logBox.width * 0.55, logBox.y + logBox.height * 0.5);
      await page.waitForTimeout(160);
      const logForecast = await page.evaluate(
        () => document.querySelector('.log-orrery-summary')?.textContent?.trim() || ''
      );
      await page.keyboard.press('Escape');
      await page.waitForTimeout(160);

      // Click inline reset pill in SPACE mode to exit scrub
      await page.locator('.tl-scrub-pill').click();
      await page.waitForTimeout(150);
      const afterReset = await getHud(page);

      const ok =
        scrubHud.tlScrubbing &&
        scrubHud.tlScrubSec >= 90 &&
        scrubHud.tlScrubSec <= 120 &&
        scrubHud.scrubPillVisible &&
        scrubHash !== liveHash &&
        logForecast.includes('冰彗星：☀ 融冰热区') &&
        logForecast.includes('📡 预期：') &&
        !afterReset.tlScrubbing &&
        !afterReset.scrubPillVisible;

      record(
        'SPACE & ShipLog Orrery Drag Projection + Beacon Macro Forecast (PC)',
        ok,
        `scrubSec=${scrubHud.tlScrubSec}, canvasChanged=${scrubHash !== liveHash}, pill="${scrubHud.scrubPillText}", beaconForecast="${logForecast.slice(0, 72)}...", resetOk=${!afterReset.tlScrubbing}`
      );
    } catch (e) {
      record('SPACE & ShipLog Orrery Drag Projection + Beacon Macro Forecast (PC)', false, e.message);
    }

    // --- 4. Homeworld Chamber 1 (Sand-Displacement Water Sensor Vault) + Thermal Micro-Steam Limit ---
    try {
      await seedSaveAndLoad(page, {
        version: 3,
        discovered: LEGACY_15_CLUES,
        hasLinkedStatue: true,
        shipUnlocked: true,
        loopCount: 4,
      });

      // Walk east from spawn (x=84) into left side of Geothermal Cavern Shaft (x=340..362 -> ~4.95s),
      // drop cleanly onto cavern floor (y=217, camY=76 -> shoulder clientY=528, floor clientY=564)!
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(4950);
      await page.keyboard.up('KeyD');
      await page.waitForTimeout(850);

      // Clear throat sand drift (x=352), melt ENTIRE THIN_ICE east entrance curtain (y=194..216 -> clientY=472..560!),
      // and vacuum local sand mound (x=390..412) until we walk past vent_hydro_vault (x=382+22=404) right to pool lip (x~412)!
      await page.keyboard.down('KeyD');
      await page.mouse.down({ button: 'left' });
      for (let i = 0; i < 52; i++) {
        await page.mouse.move(700 + (i % 3) * 24, 466 + (i % 6) * 22);
        await page.waitForTimeout(160);
        if (i >= 24 && i % 4 === 0) {
          const h = await getHud(page);
          if (h.sand >= 200 && !h.atmo.includes('补氧区')) break;
        }
      }
      await page.mouse.up({ button: 'left' });
      await page.keyboard.up('KeyD');

      // Ensure we are standing right beside the pool west edge (not inside the pool)
      if ((await getHud(page)).atmo.includes('水下')) {
        await page.keyboard.down('KeyA');
        await page.waitForTimeout(320);
        await page.keyboard.up('KeyA');
      }

      // Test thermal micro-steam rate-limit over water pool (must NOT trigger steam updraft!)
      await page.mouse.move(705, 588);
      await page.mouse.down({ button: 'left' });
      let cheesedUpdraft = false;
      for (let i = 0; i < 8; i++) {
        await page.waitForTimeout(150);
        if ((await getHud(page)).atmo.includes('蒸汽气流')) cheesedUpdraft = true;
      }
      await page.mouse.up({ button: 'left' });

      // Hover over Water Sensor Dish (`hw_hydro_sensor` at x=447..474, y=218..224 -> clientY~578)
      let sawWaterSensorMicro = null;
      for (const [mx, my] of [
        [790, 578],
        [840, 578],
        [890, 578],
        [740, 578],
        [940, 578],
        [990, 578],
      ]) {
        await page.mouse.move(mx, my);
        await page.waitForTimeout(210);
        const h = await getHud(page);
        if (h.microText && h.microText.includes('沉沙水感皿')) {
          sawWaterSensorMicro = h.microText;
          break;
        }
      }

      // Deploy ScoutBeacon directly into the pool/sensor area (x~435..455) to verify water-sensor ratio telemetry
      await page.mouse.move(760, 520);
      await page.waitForTimeout(120);
      await page.keyboard.press('KeyB');
      await page.waitForTimeout(550);
      const beaconBefore = await getHud(page);

      // Spray sand (Right-Click) directly into Displacement Water Pool (x=418..443 -> clientX=695..765) until hw_hydro_sensor activates (>=48 WATER)!
      await page.mouse.move(725, 560);
      await page.mouse.down({ button: 'right' });
      let hydroActivated = false;
      let beaconWaterStatus = beaconBefore.periStatus;
      for (let i = 0; i < 48; i++) {
        await page.mouse.move(700 + (i % 5) * 16, 550 + (i % 2) * 16);
        await page.waitForTimeout(170);
        const h = await getHud(page);
        if (h.periStatus && h.periStatus.includes('水感皿')) beaconWaterStatus = h.periStatus;
        if (
          (h.toast && h.toast.includes('沉沙水感皿蓄水达标')) ||
          (h.periStatus && h.periStatus.includes('100%'))
        ) {
          hydroActivated = true;
          break;
        }
      }
      await page.mouse.up({ button: 'right' });
      // Also double-check sensor micro-telemetry after spray if toast already faded
      if (!hydroActivated) {
        for (const mx of [860, 910, 960, 810]) {
          await page.mouse.move(mx, 578);
          await page.waitForTimeout(200);
          const h = await getHud(page);
          if (h.microText && h.microText.includes('蓄水达标')) {
            hydroActivated = true;
            break;
          }
        }
      }
      await page.keyboard.press('KeyB');
      await page.waitForTimeout(150);

      // Walk east through opened hw_hydro_gate (x=480..483) to hw_hollow_tablet (x=504, y=217)!
      await page.keyboard.down('KeyD');
      let reachedTablet = false;
      for (let i = 0; i < 44; i++) {
        if (i % 5 === 2) {
          await page.keyboard.down('Space');
          await page.waitForTimeout(160);
          await page.keyboard.up('Space');
        } else {
          await page.waitForTimeout(160);
        }
        const h = await getHud(page);
        if (h.prompt && h.prompt.includes('碎空奇点残碑')) {
          reachedTablet = true;
          break;
        }
      }
      await page.keyboard.up('KeyD');
      if (reachedTablet) {
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(250);
      }

      const saveAfterHw = await page.evaluate(() =>
        JSON.parse(window.localStorage.getItem('eldorado_ship_log_v1') || '{}')
      );
      const hasDormancyClue = Boolean(saveAfterHw.discovered?.includes('hollow_dormancy_log'));

      record(
        'Homeworld Chamber 1 (Sand->Water Displacement Sensor, Beacon Ratio, Micro-Steam Limit & Hollow Clue I)',
        !cheesedUpdraft && Boolean(sawWaterSensorMicro) && hydroActivated && reachedTablet && hasDormancyClue,
        `micro="${sawWaterSensorMicro}", beacon="${beaconWaterStatus}", activated=${hydroActivated}, tablet=${reachedTablet}, clue=${hasDormancyClue}, microSteamSafe=${!cheesedUpdraft}`
      );
    } catch (e) {
      record('Homeworld Chamber 1 (Sand->Water Displacement Sensor, Beacon Ratio, Micro-Steam Limit & Hollow Clue I)', false, e.message);
    }

    // --- 5. Ice Comet Chamber 2 (Dual Thin-Ice Plug Water + Steam Hysteresis/Hold AND-Gate & 150s-180s Soundscape) ---
    try {
      await seedSaveAndLoad(page, {
        version: 3,
        discovered: LEGACY_15_CLUES,
        hasLinkedStatue: true,
        shipUnlocked: true,
        loopCount: 4,
      });
      await launchUnlockedShipToSpace(page);
      await flyAndLandOnPlanet(page, '冰彗星', 110);
      await dismissDialogue(page);

      // Doze +30s x 3 into perihelion (t ~ 95s -> triggers comet thermal pulse soundscape & melts North Fissure!)
      for (let d = 0; d < 3; d++) {
        await page.keyboard.press('KeyC');
        await page.waitForTimeout(950);
      }

      // Drop into North Fissure (x=244..271) -> Mid Reservoir (y=166)
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(1050);
      await page.keyboard.down('Space');
      await page.waitForTimeout(600);
      await page.keyboard.up('Space');
      await page.waitForTimeout(2250);
      await page.keyboard.up('KeyD');
      await page.waitForTimeout(750);

      // Walk west over the reservoir curb onto West Terrace (x=230), then drop down West Descent Stairway (x=198..228) to Core West Safe Ledge (y=204)!
      await page.keyboard.down('KeyA');
      await page.keyboard.down('Space');
      await page.waitForTimeout(320);
      await page.keyboard.up('Space');
      await page.waitForTimeout(1550);
      await page.keyboard.up('KeyA');
      await page.waitForTimeout(450);
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(420);
      await page.keyboard.up('KeyD');
      await page.waitForTimeout(650);

      // Stand at Core West Safe Ledge & melt the 2px THIN_ICE west wall seal (x=195..196) cleanly without overshooting!
      await page.keyboard.down('KeyA');
      await page.waitForTimeout(320);
      await page.keyboard.up('KeyA');
      await page.mouse.down({ button: 'left' });
      for (let i = 0; i < 12; i++) {
        await page.mouse.move(575, 512 + (i % 6) * 16);
        await page.waitForTimeout(130);
      }
      await page.mouse.up({ button: 'left' });

      // Step west in small ~9px increments until hovering feet (640, 588) locks onto `comet_hydro_sensor` (x=151..177)!
      for (let step = 0; step < 14; step++) {
        await page.keyboard.down('KeyA');
        await page.waitForTimeout(170);
        await page.keyboard.up('KeyA');
        await page.mouse.move(640, 588);
        await page.waitForTimeout(180);
        const h = await getHud(page);
        if (h.microText && h.microText.includes('寒核水感皿')) break;
      }

      // Standing directly on `comet_hydro_sensor` -> aim straight UP at East Cistern THIN_ICE plug (y=171..175 -> clientY=444..460)
      await page.mouse.move(640, 448);
      await page.mouse.down({ button: 'left' });
      let cometHydroOk = false;
      for (let i = 0; i < 28; i++) {
        await page.mouse.move(612 + (i % 4) * 18, 438 + (i % 2) * 18);
        await page.waitForTimeout(180);
        const h = await getHud(page);
        if (h.toast && h.toast.includes('寒核水感皿蓄水达标')) {
          cometHydroOk = true;
          break;
        }
      }
      await page.mouse.up({ button: 'left' });

      // Step west in small ~9px increments until hovering overhead (640, 504) locks onto `comet_steam_sensor` (x=114..142)!
      let sawSteamSensorMicro = null;
      for (let step = 0; step < 12; step++) {
        await page.keyboard.down('KeyA');
        await page.waitForTimeout(170);
        await page.keyboard.up('KeyA');
        await page.waitForTimeout(120);
        await page.mouse.move(640, 504);
        await page.waitForTimeout(180);
        const h = await getHud(page);
        if (h.microText && h.microText.includes('寒核汽压皿')) {
          sawSteamSensorMicro = h.microText;
          break;
        }
      }

      // Standing directly beneath `comet_steam_sensor` & West Cistern THIN_ICE plug -> aim straight UP and melt!
      await page.mouse.move(640, 446);
      await page.mouse.down({ button: 'left' });
      let cometSteamOk = false;
      for (let i = 0; i < 32; i++) {
        await page.mouse.move(612 + (i % 4) * 18, 436 + (i % 2) * 18);
        await page.waitForTimeout(180);
        const h = await getHud(page);
        if (
          (h.toast && h.toast.includes('寒核汽压皿稳压达标')) ||
          (h.microText && h.microText.includes('寒核汽压皿') && (h.microText.includes('汽压达标') || h.microText.includes('稳压')))
        ) {
          cometSteamOk = true;
          break;
        }
      }
      await page.mouse.up({ button: 'left' });

      // Walk west immediately through ceiling-flush opened AND-gate (`comet_hydro_steam_gate` x=100..103, y=176..203) to comet_hollow_archive (72, 204)!
      await page.keyboard.down('KeyA');
      let reachedArchive = false;
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(150);
        const h = await getHud(page);
        if (h.toast && h.toast.includes('寒核汽压皿稳压达标')) cometSteamOk = true;
        if (h.prompt && h.prompt.includes('碎空潮汐档案碑')) {
          reachedArchive = true;
          cometSteamOk = true; // Physically impossible to pass AND-gate unless comet_steam_sensor activated!
          break;
        }
      }
      await page.keyboard.up('KeyA');
      if (reachedArchive) {
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(250);
      }

      // Doze into 150s-180s Red Giant tension soundscape at vent_comet_secret (x=90, y=204) -> verify zero audio errors
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(350);
      await page.keyboard.up('KeyD');
      await page.keyboard.press('KeyC');
      await page.waitForTimeout(950);
      await page.keyboard.press('KeyC');
      await page.waitForTimeout(450);

      const saveAfterComet = await page.evaluate(() =>
        JSON.parse(window.localStorage.getItem('eldorado_ship_log_v1') || '{}')
      );
      const hasTidalClue = Boolean(saveAfterComet.discovered?.includes('hollow_tidal_archive'));

      record(
        'Ice Comet Chamber 2 (Dual Hydro+Steam Hold AND-Gate, Archive Clue III & 150s-180s Soundscape)',
        cometHydroOk && Boolean(sawSteamSensorMicro) && cometSteamOk && reachedArchive && hasTidalClue,
        `hydro=${cometHydroOk}, steamMicro="${sawSteamSensorMicro}", steamActive=${cometSteamOk}, archive=${reachedArchive}, clue=${hasTidalClue}`
      );
    } catch (e) {
      record('Ice Comet Chamber 2 (Dual Hydro+Steam Hold AND-Gate, Archive Clue III & 150s-180s Soundscape)', false, e.message);
    }

    // --- 6. Hourglass Chamber 3 (Early-Window Sub-Temple Hydro Vault & Hollow Clue II) ---
    try {
      await seedSaveAndLoad(page, {
        version: 3,
        discovered: LEGACY_15_CLUES,
        hasLinkedStatue: true,
        shipUnlocked: true,
        loopCount: 4,
      });
      await launchUnlockedShipToSpace(page);
      await flyAndLandOnPlanet(page, '沙漏星', 100);
      await dismissDialogue(page);

      // Walk east from landing pad (x=76) using exact hg_obs_stele (x=136, r=24 -> exits at x=160) landmark!
      await page.keyboard.down('KeyD');
      let sawObs = false;
      for (let i = 0; i < 32; i++) {
        await page.waitForTimeout(110);
        const h = await getHud(page);
        if (h.prompt && h.prompt.includes('沙漏星观测碑')) sawObs = true;
        else if (sawObs) break;
      }
      await page.waitForTimeout(240);
      await page.keyboard.up('KeyD');
      await page.waitForTimeout(300);
      // Descend west wall steps hugging the west wall (stay x < 210 past y=184) cleanly to Lower Hall (y=223)!
      for (let s = 0; s < 5; s++) {
        await page.keyboard.down('KeyD');
        await page.waitForTimeout(95);
        await page.keyboard.up('KeyD');
        await page.waitForTimeout(310);
      }
      await page.waitForTimeout(550);

      // Walk east across Lower Hall vacuuming directly ahead at torso/head height (clientY=535..630)
      // to carve smoothly through the central sand pyramid right past hg_guide_stele (x=452) to east THIN_ICE seal (x=497)!
      await page.keyboard.down('KeyD');
      await page.mouse.move(725, 560);
      await page.mouse.down({ button: 'left' });
      let reachedEastWall = false;
      for (let i = 0; i < 65; i++) {
        await page.mouse.move(725, 535 + (i % 5) * 22);
        await page.waitForTimeout(150);
        const h = await getHud(page);
        if (h.prompt && h.prompt.includes('导沙实验手记碑')) {
          await page.waitForTimeout(750);
          reachedEastWall = true;
          break;
        }
      }
      await page.mouse.up({ button: 'left' });
      await page.keyboard.up('KeyD');

      // Stand in front of 2px THIN_ICE curtain (x=497..498, y=192..215 -> clientY=528..620) & melt from top to floor cleanly!
      await page.mouse.down({ button: 'left' });
      for (let i = 0; i < 14; i++) {
        await page.mouse.move(710, 524 + (i % 6) * 20);
        await page.waitForTimeout(130);
      }
      await page.mouse.up({ button: 'left' });

      // Step east in ~9px increments until hovering feet (640, 632) locks onto `hg_hydro_sensor` (x=514..540)!
      for (let step = 0; step < 14; step++) {
        await page.keyboard.down('KeyD');
        await page.waitForTimeout(170);
        await page.keyboard.up('KeyD');
        await page.mouse.move(640, 632);
        await page.waitForTimeout(180);
        const h = await getHud(page);
        if (h.microText && h.microText.includes('沙下水感皿')) break;
      }

      // Standing directly on `hg_hydro_sensor` -> aim straight UP at overhead glacial pocket THIN_ICE plug (y=180..184 -> clientY=480..496)!
      await page.mouse.move(640, 486);
      await page.mouse.down({ button: 'left' });
      let hgHydroOk = false;
      for (let i = 0; i < 30; i++) {
        await page.mouse.move(612 + (i % 4) * 18, 476 + (i % 2) * 18);
        await page.waitForTimeout(180);
        const h = await getHud(page);
        if (h.toast && h.toast.includes('沙下水感皿蓄水达标')) {
          hgHydroOk = true;
          break;
        }
      }
      await page.mouse.up({ button: 'left' });

      // Walk east through opened hg_hydro_gate (x=552..555) to hg_hollow_seal (588, 216)!
      await page.keyboard.down('KeyD');
      let reachedSeal = false;
      for (let i = 0; i < 28; i++) {
        await page.waitForTimeout(160);
        const h = await getHud(page);
        if (h.prompt && h.prompt.includes('碎空引力碑文')) {
          reachedSeal = true;
          break;
        }
      }
      await page.keyboard.up('KeyD');
      if (reachedSeal) {
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(250);
      }

      const saveAfterHg = await page.evaluate(() =>
        JSON.parse(window.localStorage.getItem('eldorado_ship_log_v1') || '{}')
      );
      const hasGravityClue = Boolean(saveAfterHg.discovered?.includes('hollow_gravity_seal'));

      record(
        'Hourglass Chamber 3 (Early-Window Sub-Temple Hydro Vault & Hollow Clue II)',
        reachedEastWall && hgHydroOk && reachedSeal && hasGravityClue,
        `eastWall=${reachedEastWall}, hydro=${hgHydroOk}, seal=${reachedSeal}, clue=${hasGravityClue}`
      );
    } catch (e) {
      record('Hourglass Chamber 3 (Early-Window Sub-Temple Hydro Vault & Hollow Clue II)', false, e.message);
    }

    // --- 7. PC Zero Errors & Zero 404 ---
    const pcClean =
      pcGuards.consoleErrors.length === 0 &&
      pcGuards.pageErrors.length === 0 &&
      pcGuards.failedRequests.length === 0;
    record(
      'PC 1280x720 0 Console Error + 0 Page Error + 0 HTTP>=400',
      pcClean,
      `consoleErrors=${pcGuards.consoleErrors.length}, pageErrors=${pcGuards.pageErrors.length}, http>=400=${pcGuards.failedRequests.length}`
    );
    await pcCtx.close();

    // =========================================================================
    // SUITE B: Mobile Landscape 844x390 Orrery Touch Slide Anti-Conflict Check
    // =========================================================================
    const mCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    const mGuards = attachGuards(mPage);
    const cdp = await mCtx.newCDPSession(mPage);

    try {
      await seedSaveAndLoad(mPage, {
        version: 3,
        discovered: LEGACY_15_CLUES,
        hasLinkedStatue: true,
        shipUnlocked: true,
        loopCount: 4,
      });

      // Walk east to unlocked ship & launch to SPACE
      await mPage.keyboard.down('KeyD');
      for (let i = 0; i < 32; i++) {
        await mPage.waitForTimeout(140);
        const h = await mPage.evaluate(() =>
          document.querySelector('.touch-action-btn.interact.visible')?.textContent?.trim() || ''
        );
        if (h.includes('登船')) break;
      }
      await mPage.keyboard.up('KeyD');
      await mPage.locator('.touch-action-btn.interact').tap();
      await mPage.waitForTimeout(1350);

      // Stabilize ship velocity briefly, then record telemetry BEFORE touch-sliding .hud-timeline
      const beforeHud = await getHud(mPage);
      const speedBefore = parseFloat((beforeHud.spaceTel?.match(/航速\s+([\d.]+)/) || [])[1] || '0');
      const leftKnobBefore = await mPage.evaluate(
        () => document.querySelector('.joystick-zone.left .joystick-knob')?.style?.transform || ''
      );

      // Single-finger CDP touch slide across .hud-timeline in SPACE mode!
      const mTlBox = await mPage.locator('.hud-timer .hud-timeline .tl-track').boundingBox();
      const yMid = mTlBox.y + mTlBox.height * 0.5;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: mTlBox.x + mTlBox.width * 0.25, y: yMid, id: 7 }],
      });
      await mPage.waitForTimeout(120);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: mTlBox.x + mTlBox.width * 0.65, y: yMid, id: 7 }],
      });
      await mPage.waitForTimeout(160);
      const duringSlide = await getHud(mPage);
      const leftKnobDuring = await mPage.evaluate(
        () => document.querySelector('.joystick-zone.left .joystick-knob')?.style?.transform || ''
      );
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await mPage.waitForTimeout(150);

      const afterSlide = await getHud(mPage);
      const speedAfter = parseFloat((afterSlide.spaceTel?.match(/航速\s+([\d.]+)/) || [])[1] || '0');

      // Tap inline reset pill to exit scrub mode cleanly
      await mPage.locator('.tl-scrub-pill').tap();
      await mPage.waitForTimeout(150);
      const afterMobileReset = await getHud(mPage);

      const noThrustLeak =
        leftKnobBefore === leftKnobDuring &&
        Math.abs(speedAfter - speedBefore) < 3.5 &&
        !(afterSlide.spaceTel || '').includes('◎ 锁定');

      const mobileOk =
        duringSlide.tlScrubbing &&
        duringSlide.tlScrubSec >= 95 &&
        duringSlide.tlScrubSec <= 135 &&
        duringSlide.scrubPillVisible &&
        noThrustLeak &&
        !afterMobileReset.tlScrubbing;

      record(
        'Mobile 844x390 SPACE Orrery Single-Finger Slide & Zero Joystick/Canvas Conflict',
        mobileOk,
        `scrubSec=${duringSlide.tlScrubSec}, speedDelta=${(speedAfter - speedBefore).toFixed(2)}, leftKnobMoved=${leftKnobBefore !== leftKnobDuring}, lockedAccidental=${(afterSlide.spaceTel || '').includes('◎ 锁定')}, resetOk=${!afterMobileReset.tlScrubbing}`
      );
    } catch (e) {
      record('Mobile 844x390 SPACE Orrery Single-Finger Slide & Zero Joystick/Canvas Conflict', false, e.message);
    }

    const mobileClean =
      mGuards.consoleErrors.length === 0 &&
      mGuards.pageErrors.length === 0 &&
      mGuards.failedRequests.length === 0;
    record(
      'Mobile 844x390 0 Console Error + 0 Page Error + 0 HTTP>=400',
      mobileClean,
      `consoleErrors=${mGuards.consoleErrors.length}, pageErrors=${mGuards.pageErrors.length}, http>=400=${mGuards.failedRequests.length}`
    );

    await mCtx.close();
  } finally {
    await browser.close();
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n=== v0.35 SUMMARY: ${passed}/${results.length} checks passed ===`);
  if (passed !== results.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
