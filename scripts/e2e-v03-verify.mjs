#!/usr/bin/env node
/**
 * ElDorado v0.3 Lightweight End-to-End Playwright Verification Script
 * Does NOT enter dist/ production bundle and adds zero dependencies to package.json.
 *
 * Usage:
 *   node scripts/e2e-v03-verify.mjs [targetUrl]
 *
 * Examples:
 *   node scripts/e2e-v03-verify.mjs http://127.0.0.1:4173/
 *   node scripts/e2e-v03-verify.mjs https://chaosluna.github.io/ElDorado/
 *
 * Environment overrides (optional):
 *   PLAYWRIGHT_PATH  - explicit path to playwright/playwright-core package
 *   CHROME_PATH      - explicit path to Chromium/Chrome/Edge executable
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const TARGET_URL = process.argv[2] || process.env.TARGET_URL || 'http://127.0.0.1:4173/';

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
      // ignore unreadable dirs
    }
  }

  for (const c of candidates) {
    try {
      const mod = require(c);
      if (mod?.chromium?.launch) return { mod, from: c };
    } catch {
      // try next
    }
  }
  throw new Error(
    'Unable to locate playwright. Install or run via npx playwright, or set PLAYWRIGHT_PATH.'
  );
}

function resolveBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const winCandidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const unixCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const p of [...winCandidates, ...unixCandidates]) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  const icon = pass ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${name}: ${detail}`);
}

function attachNetworkAndErrorGuards(page) {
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
    const p2 = document.querySelector('.interact-prompt.secondary');
    const dlg = document.querySelector('.dialogue-box');
    const toast = document.querySelector('.toast-banner');
    const micro = document.querySelector('.micro-telemetry-pill');
    const peri = document.querySelector('.beacon-periscope');
    const remote = document.querySelector('.beacon-remote-pill');
    const spaceTel = document.querySelector('.space-telemetry');
    const touchInteract = document.querySelector('.touch-action-btn.interact');
    const gauges = Array.from(document.querySelectorAll('.gauge-row')).map((r) =>
      r.textContent.trim()
    );
    const sandRow = gauges.find((g) => g.startsWith('沙仓')) || '';
    const sandNum = parseInt(sandRow.replace(/\D/g, ''), 10) || 0;
    const fuelRow = gauges.find((g) => g.startsWith('燃料')) || '';
    const fuelNum = parseInt(fuelRow.replace(/\D/g, ''), 10) || 0;
    return {
      bodyClass: document.body.className,
      prompt: p1?.classList.contains('visible') ? p1.textContent.trim() : null,
      touchInteract: touchInteract?.classList.contains('visible')
        ? touchInteract.textContent.trim()
        : null,
      secondaryPrompt: p2?.classList.contains('visible') ? p2.textContent.trim() : null,
      dialogue: dlg?.classList.contains('visible') ? dlg.textContent.trim() : null,
      toast: toast?.classList.contains('visible') ? toast.textContent.trim() : null,
      timerMain: document.querySelector('.timer-main')?.textContent?.trim() || '',
      timerSub: document.querySelector('.timer-sub')?.textContent?.trim() || '',
      atmo: document.querySelector('.atmo-badge')?.textContent?.trim() || '',
      sand: sandNum,
      fuel: fuelNum,
      microVisible: micro?.classList.contains('visible') || false,
      microFading: micro?.classList.contains('fading') || false,
      microText: micro?.classList.contains('visible') ? micro.textContent.trim() : null,
      periVisible: peri?.classList.contains('visible') || false,
      periTag: peri?.querySelector('.beacon-tag')?.textContent?.trim() || null,
      periStatus: peri?.querySelector('.beacon-status')?.textContent?.trim() || null,
      remoteVisible: remote?.classList.contains('visible') || false,
      remoteText: remote?.classList.contains('visible') ? remote.textContent.trim() : null,
      spaceTel: spaceTel?.classList.contains('visible') ? spaceTel.textContent.trim() : null,
      spaceMatching: spaceTel?.classList.contains('matching') || false,
      keypadVisible: document.querySelector('.modal-backdrop.visible .keypad-display') !== null,
      endgameConsoleVisible:
        document.querySelector('.modal-backdrop.visible .endgame-console-card') !== null,
      endingVisible: document.querySelector('.ending-overlay.visible') !== null,
      endingRevealed: document.querySelector('.ending-panel.revealed') !== null,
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

/**
 * Completes the full Homeworld PRELUDE flow:
 * Walk east -> cross brook & cavern shaft -> clear observatory sand -> scan code terminal (7319) ->
 * melt THIN_ICE -> activate Memory Statue -> exit east gate -> wrap around to ship -> unlock -> launch to SPACE.
 */
async function runHomeworldPreludeToSpace(page, opts = {}) {
  await dismissDialogue(page);
  const vp = page.viewportSize() || { width: 1280, height: 720 };
  const isTouch = Boolean(opts.isTouch);
  const cdp = opts.cdp || null;

  // Helper to aim & fire gun on either PC (mouse) or Mobile (right joystick via CDP touch)
  const rightBox = isTouch ? await page.locator('.joystick-zone.right').boundingBox() : null;
  let rightActive = false;
  const aimAndFire = async (nx, ny) => {
    if (isTouch && cdp && rightBox) {
      const rcx = rightBox.x + rightBox.width * 0.5;
      const rcy = rightBox.y + rightBox.height * 0.5;
      const tx = rcx + nx * 36;
      const ty = rcy + ny * 36;
      await cdp.send('Input.dispatchTouchEvent', {
        type: rightActive ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: tx, y: ty, id: 9 }],
      });
      rightActive = true;
    } else {
      const ax = vp.width * (0.5 + nx * 0.14);
      const ay = vp.height * (0.585 + ny * 0.24);
      await page.mouse.move(ax, ay);
      if (!rightActive) {
        await page.mouse.down({ button: 'left' });
        rightActive = true;
      }
    }
  };
  const stopFire = async () => {
    if (!rightActive) return;
    rightActive = false;
    if (isTouch && cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.up({ button: 'left' });
    }
  };

  // 1. Walk east from spawn (x=84) using exact ship-prompt landmark (enters at x=175, exits at x=235)
  await page.keyboard.down('KeyD');
  let sawShip = false;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(120);
    const h = await getHud(page);
    const hasShipPrompt = isTouch
      ? Boolean(h.touchInteract && h.touchInteract.includes('密码'))
      : Boolean(h.prompt && h.prompt.includes('发射密码'));
    if (hasShipPrompt) sawShip = true;
    else if (sawShip) break; // exited ship radius right at x ≈ 235!
  }
  // From ship-prompt exit (x≈235) to cavern shaft west lip (x=338) is ~103px (~1.9s at 52px/s); jump & jetpack over x=340..372!
  await page.waitForTimeout(1900);
  await page.keyboard.down('Space');
  await page.waitForTimeout(580);
  await page.keyboard.up('Space');
  await page.waitForTimeout(650);
  await page.keyboard.up('KeyD');

  const preHover = await getHud(page);
  let sawSandOrSensorMicro = preHover.microText;

  // 2. Clear Observatory west sand pile (aim down-right through pile & sweep)
  await page.keyboard.down('KeyD');
  let reachedTerminal = false;
  let maxSand = preHover.sand;
  const sweepDirs = [
    [0.55, 0.85],
    [0.75, 0.65],
    [0.9, 0.45],
    [0.98, 0.2],
    [0.4, 0.92],
  ];
  for (let i = 0; i < 60; i++) {
    const [dx, dy] = sweepDirs[i % sweepDirs.length];
    await aimAndFire(dx, dy);
    await page.waitForTimeout(200);
    const st = await getHud(page);
    if (st.sand > maxSand) maxSand = st.sand;
    if (st.microText && !sawSandOrSensorMicro) sawSandOrSensorMicro = st.microText;
    const atTerm = isTouch
      ? Boolean(st.touchInteract && st.touchInteract.includes('扫描'))
      : Boolean(st.prompt && st.prompt.includes('发射密码终端'));
    if (atTerm) {
      reachedTerminal = true;
      break;
    }
  }
  await page.keyboard.up('KeyD');
  await stopFire();
  if (!reachedTerminal) {
    const dbg = await getHud(page);
    throw new Error(`Failed to reach Observatory launch-code terminal (maxSand=${maxSand}, atmo="${dbg.atmo}", prompt="${dbg.prompt}")`);
  }

  // 3. Scan Launch Code Terminal (7319)
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(250);
  const afterScan = await getHud(page);
  if (!afterScan.dialogue || !afterScan.dialogue.includes('7319')) {
    throw new Error(`Launch code dialogue missing 7319: ${afterScan.dialogue}`);
  }
  await dismissDialogue(page);

  // 4. Melt THIN_ICE partition (x=480..484) and activate Memory Statue (x=513)
  await page.keyboard.down('KeyD');
  let statueActivated = false;
  const iceDirs = [
    [1.0, -0.28],
    [1.0, -0.12],
    [1.0, 0.04],
    [1.0, 0.22],
    [1.0, 0.36],
  ];
  for (let i = 0; i < 85; i++) {
    const [dx, dy] = iceDirs[i % iceDirs.length];
    await aimAndFire(dx, dy);
    await page.waitForTimeout(220);
    const st = await getHud(page);
    if (st.timerMain.includes('⏳')) {
      statueActivated = true;
      break;
    }
  }
  await page.keyboard.up('KeyD');
  await stopFire();
  if (!statueActivated) {
    const lastHud = await getHud(page);
    throw new Error(`Failed to melt THIN_ICE partition and activate Memory Statue (HUD: ${JSON.stringify(lastHud)})`);
  }
  await dismissDialogue(page);

  // 5. Walk east out opened obs_east_gate (x=538..542) and wrap around planet back to Ship (x=205)
  await page.keyboard.down('KeyD');
  let atShip = false;
  const seenPrompts = [];
  for (let i = 0; i < 65; i++) {
    await page.waitForTimeout(220);
    const st = await getHud(page);
    if (st.prompt && seenPrompts[seenPrompts.length - 1] !== st.prompt) seenPrompts.push(st.prompt);
    const shipReady = isTouch
      ? Boolean(
          st.touchInteract &&
            (st.touchInteract.includes('密码') || st.touchInteract.includes('登船'))
        )
      : Boolean(st.prompt && (st.prompt.includes('发射密码') || st.prompt.includes('登船')));
    if (shipReady) {
      atShip = true;
      break;
    }
  }
  await page.keyboard.up('KeyD');
  if (!atShip) {
    const dbg = await getHud(page);
    throw new Error(`Failed to wrap around back to Ship (seen=${JSON.stringify(seenPrompts)}, timer="${dbg.timerMain}")`);
  }

  // 6. Unlock Ship via KeypadModal (7319 autofill) & Launch into SPACE
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(250);
  const keypadState = await getHud(page);
  if (!keypadState.keypadVisible) {
    throw new Error(`Keypad modal did not open at ship (prompt=${keypadState.prompt})`);
  }
  await page.locator('.keypad-autofill').click();
  await page.waitForTimeout(450);
  await dismissDialogue(page);

  await page.keyboard.press('KeyE');
  await page.waitForTimeout(1300);
  const spaceState = await getHud(page);
  if (!spaceState.spaceTel) {
    throw new Error('Failed to transition into SPACE mode after takeoff');
  }

  return { maxSand, sawSandOrSensorMicro, spaceTel: spaceState.spaceTel };
}

/**
 * Reads locked target direction vector from #game-canvas cyan reticle/arrow pixels (#6ef2ff / #74f7ff)
 * and space telemetry distance/relV, then flies and lands on the target planet cleanly.
 */
async function flyAndLandOnPlanet(page, targetShortName, maxSteps = 95) {
  // Cycle lock target with KeyT until locked onto targetShortName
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

  let sawCyanGuidancePixels = false;
  let sawMatching = false;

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
      if (hud.prompt && hud.prompt.includes(`着陆`) && hud.prompt.includes(targetShortName)) {
        await setKeys(new Set());
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(1300);
        const landed = await getHud(page);
        if (!landed.spaceTel && landed.timerSub.includes(targetShortName)) {
          return { sawCyanGuidancePixels, sawMatching, landedSub: landed.timerSub };
        }
      }

      const distMatch = hud.spaceTel?.match(/距离\s+(\d+)m/);
      const relVMatch = hud.spaceTel?.match(/相对速度\s+([\d.]+)\s*m\/s/);
      const dist = distMatch ? parseInt(distMatch[1], 10) : 999;
      const relV = relVMatch ? parseFloat(relVMatch[1]) : 0;
      if (hud.spaceMatching) sawMatching = true;

      // Sample canvas for locked target cyan reticle/arrow (#6ef2ff) outside center ship region
      const guidance = await page.evaluate(() => {
        const canvas = document.getElementById('game-canvas');
        const ctx = canvas.getContext('2d');
        const w = canvas.width;
        const h = canvas.height;
        const data = ctx.getImageData(0, 0, w, h).data;
        const cx = w * 0.5;
        const cy = h * 0.5;
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        let mintCount = 0;
        let trailCount = 0;
        // Stride 4px for ultra-fast sampling (<3ms)
        for (let y = 20; y < h - 20; y += 4) {
          for (let x = 20; x < w - 20; x += 4) {
            const idx = (y * w + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const dx = x - cx;
            const dy = y - cy;
            const d2 = dx * dx + dy * dy;
            // Trail / intercept prediction cyan-mint pixels
            if (r >= 60 && r <= 170 && g >= 215 && b >= 175) {
              if (d2 <= 180 * 180 && d2 >= 12 * 12) trailCount++;
              if (g >= 235 && b <= 230) mintCount++;
            }
            // Locked target reticle (#6ef2ff -> 110,242,255) or off-screen arrow, excluding ship center
            if (d2 > 52 * 52 && r >= 96 && r <= 130 && g >= 232 && b >= 246) {
              sumX += dx;
              sumY += dy;
              count++;
            }
          }
        }
        return {
          found: count > 0,
          dx: count > 0 ? sumX / count : 0,
          dy: count > 0 ? sumY / count : 0,
          count,
          trailCount,
          mintCount,
        };
      });

      if (guidance.count > 0 || guidance.trailCount > 0) sawCyanGuidancePixels = true;

      const want = new Set();
      if (dist < 48 && relV > 12) {
        want.add('ShiftLeft');
      } else if (relV > 58 || (dist < 90 && relV > 32) || step % 7 === 6) {
        want.add('ShiftLeft');
      } else if (guidance.found) {
        const mag = Math.hypot(guidance.dx, guidance.dy) || 1;
        const nx = guidance.dx / mag;
        const ny = guidance.dy / mag;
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

  const finalHud = await getHud(page);
  throw new Error(
    `Timed out flying to ${targetShortName} (last telemetry: ${finalHud.spaceTel}, prompt: ${finalHud.prompt})`
  );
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
    // SUITE A: PC 1280x720 Full Gameplay & Feature Regression
    // =========================================================================
    const pcCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pcPage = await pcCtx.newPage();
    const pcGuards = attachNetworkAndErrorGuards(pcPage);

    await pcPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await pcPage.waitForSelector('#game-canvas');
    await pcPage.waitForTimeout(350);

    // Verify PC mode keeps touch overlay hidden
    const pcTouchState = await pcPage.evaluate(() => ({
      hasTouchActive: document.body.classList.contains('touch-active'),
      overlayDisplay: getComputedStyle(document.querySelector('.touch-overlay')).display,
      faviconHref: document.querySelector('link[rel="icon"]')?.getAttribute('href') || '',
    }));

    // --- Check 3: Homeworld PRELUDE Observatory sand clear -> code -> statue -> ship unlock -> SPACE ---
    try {
      const preludeRes = await runHomeworldPreludeToSpace(pcPage);
      record(
        'Homeworld PRELUDE -> Observatory -> Code -> Statue -> SPACE',
        true,
        `Cleared sand (max ${preludeRes.maxSand}), telemetry="${preludeRes.sawSandOrSensorMicro}", SPACE="${preludeRes.spaceTel}"`
      );
    } catch (e) {
      record('Homeworld PRELUDE -> Observatory -> Code -> Statue -> SPACE', false, e.message);
      throw e;
    }

    // --- Check 4: Space 16-point breadcrumb trail + locked target 3s dashed intercept prediction ---
    try {
      // Thrust gently to accumulate 16 breadcrumb trail points (~1.6s)
      await pcPage.keyboard.down('KeyW');
      await pcPage.keyboard.down('KeyA');
      await pcPage.waitForTimeout(1600);
      await pcPage.keyboard.up('KeyW');
      await pcPage.keyboard.up('KeyA');

      // Lock Hourglass Planet via KeyT
      await pcPage.keyboard.press('KeyT');
      await pcPage.waitForTimeout(250);
      const lockedHud = await getHud(pcPage);

      // Verify cyan trail + dashed intercept / reticle pixels on canvas & Match Velocity toggle
      await pcPage.keyboard.down('ShiftLeft');
      await pcPage.waitForTimeout(300);
      const matchHud = await getHud(pcPage);
      await pcPage.keyboard.up('ShiftLeft');

      const spaceCanvasCheck = await pcPage.evaluate(() => {
        const c = document.getElementById('game-canvas');
        const ctx = c.getContext('2d');
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let cyanPixels = 0;
        for (let i = 0; i < data.length; i += 16) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          if (r >= 60 && r <= 155 && g >= 210 && b >= 220) cyanPixels++;
        }
        return { cyanPixels };
      });

      const ok =
        Boolean(lockedHud.spaceTel && lockedHud.spaceTel.includes('◎ 锁定：沙漏星')) &&
        spaceCanvasCheck.cyanPixels > 30;
      record(
        'Space 16-pt trail & locked 3s intercept cue',
        ok,
        `telemetry="${lockedHud.spaceTel}", matching=${matchHud.spaceMatching}, cyanPixels=${spaceCanvasCheck.cyanPixels}`
      );
    } catch (e) {
      record('Space 16-pt trail & locked 3s intercept cue', false, e.message);
    }

    // --- Check 5: Hourglass Planet micro-telemetry / sensor dish / beacon sand burial & cross-sector telemetry ---
    try {
      const hgFlight = await flyAndLandOnPlanet(pcPage, '沙漏星', 95);
      await dismissDialogue(pcPage);

      // Walk east from landing pad (x=77, y=92) to West Shaft lip (x≈162, ~1.65s),
      // jetpack cleanly over West Shaft mouth (x=166..196) onto the flat Temple Roof (y=92),
      // then walk to x≈270 (directly above Left Wing Sensor Dish x=250..289, y=167..182)!
      await pcPage.keyboard.down('KeyD');
      await pcPage.waitForTimeout(1650);
      await pcPage.keyboard.down('Space');
      await pcPage.waitForTimeout(600);
      await pcPage.keyboard.up('Space');
      await pcPage.waitForTimeout(1150);
      await pcPage.keyboard.up('KeyD');
      await pcPage.waitForTimeout(250);

      // Hover over Left Wing Sensor Dish (visible directly below on screen!) to verify pixel-count sensor micro-telemetry
      let sensorMicro = null;
      for (const [mx, my] of [
        [640, 640],
        [640, 668],
        [600, 650],
        [680, 650],
        [640, 610],
        [560, 655],
      ]) {
        await pcPage.mouse.move(mx, my);
        await pcPage.waitForTimeout(220);
        const h = await getHud(pcPage);
        if (h.microText && h.microText.includes('感应皿')) {
          sensorMicro = h.microText;
          break;
        }
      }

      // Deploy Scout Beacon at feet on Hourglass Temple Roof (x≈270, y=92) -> verify Live Periscope (LIVE),
      // then spray golden sand from our canister (Right-Click spray mode!) directly onto the beacon to verify
      // genuine cellular-automata sand burial (BURIED / ⚠ 已被流沙掩埋) & cross-sector remote alert ("沙漏星 · 已埋没")!
      await pcPage.mouse.move(656, 540);
      await pcPage.waitForTimeout(150);
      await pcPage.keyboard.press('KeyB');
      await pcPage.waitForTimeout(450);
      const deployedHud = await getHud(pcPage);

      // Spray sand directly onto the beacon until periscope transitions to BURIED / ⚠ 已被流沙掩埋!
      await pcPage.mouse.move(658, 490);
      await pcPage.mouse.down({ button: 'right' });
      let buriedDetected = false;
      let lastPeriTag = deployedHud.periTag;
      let lastPeriStatus = deployedHud.periStatus;
      for (let s = 0; s < 16; s++) {
        await pcPage.waitForTimeout(150);
        const h = await getHud(pcPage);
        lastPeriTag = h.periTag;
        lastPeriStatus = h.periStatus;
        if (
          h.periTag === 'BURIED' ||
          (h.periStatus || '').includes('掩埋') ||
          (h.periStatus || '').includes('沙满')
        ) {
          buriedDetected = true;
          break;
        }
      }
      await pcPage.mouse.up({ button: 'right' });

      // Walk west back along flat Temple Roof (~1.4s), jetpack west over West Shaft mouth (x=196..166), back to Ship (x=95, y=92)!
      await pcPage.keyboard.down('KeyA');
      await pcPage.waitForTimeout(1400);
      await pcPage.keyboard.down('Space');
      await pcPage.waitForTimeout(640);
      await pcPage.keyboard.up('Space');
      let atHgShip = false;
      for (let i = 0; i < 28; i++) {
        await pcPage.waitForTimeout(160);
        const h = await getHud(pcPage);
        if (h.prompt && h.prompt.includes('登船')) {
          atHgShip = true;
          break;
        }
      }
      await pcPage.keyboard.up('KeyA');

      let crossSectorNote = 'beacon active';
      if (atHgShip) {
        await pcPage.keyboard.press('KeyE');
        await pageWaitSafe(pcPage, 1300);
        crossSectorNote = 'launched to SPACE with buried beacon active on 沙漏星';
      }

      record(
        'Hourglass micro-telemetry / sensor / beacon burial & remote telemetry',
        Boolean(sensorMicro && deployedHud.periVisible && buriedDetected && atHgShip),
        `flight="${hgFlight.landedSub}", sensor="${sensorMicro}", periscope=${deployedHud.periVisible} (${lastPeriTag}/${lastPeriStatus}), buried=${buriedDetected}, ${crossSectorNote}`
      );
    } catch (e) {
      record('Hourglass micro-telemetry / sensor / beacon burial & remote telemetry', false, e.message);
    }

    // --- Check 6 & Check 8: Ice Comet perihelion melting / portable doze + remote beacon pill + 3-freq Endgame Resonance ---
    try {
      // Ensure we are in SPACE (if not, reset loop and launch fast since launchCodeKnown & statueLinked persist!)
      let stNow = await getHud(pcPage);
      if (!stNow.spaceTel) {
        await pcPage.locator('.hud-btn', { hasText: '重置' }).click();
        await pcPage.waitForTimeout(3200);
        await pcPage.keyboard.down('KeyD');
        for (let i = 0; i < 20; i++) {
          await pcPage.waitForTimeout(200);
          if ((await getHud(pcPage)).prompt?.includes('登船')) break;
        }
        await pcPage.keyboard.up('KeyD');
        await pcPage.keyboard.press('KeyE');
        await pcPage.waitForTimeout(1300);
      }

      const cometFlight = await flyAndLandOnPlanet(pcPage, '冰彗星', 110);
      await dismissDialogue(pcPage);

      // Check cross-sector remote beacon pill if Hourglass beacon is still deployed!
      const onCometInit = await getHud(pcPage);
      const remotePillText = onCometInit.remoteVisible ? onCometInit.remoteText : null;
      if (onCometInit.remoteVisible) {
        // Recall remote beacon cleanly via pill click
        await pcPage.locator('.beacon-remote-pill').click();
        await pcPage.waitForTimeout(200);
      }

      // If loop already passed perihelion (>110s elapsed after Hourglass dozes), start a clean loop so we test
      // full aphelion -> portable doze -> perihelion melting with plenty of time left for Endgame!
      const initRemMatch = onCometInit.timerMain.match(/(\d+):(\d+)/);
      const initRemSec = initRemMatch
        ? parseInt(initRemMatch[1], 10) * 60 + parseInt(initRemMatch[2], 10)
        : 180;
      if (initRemSec < 75) {
        await pcPage.locator('.hud-btn', { hasText: '重置' }).click();
        await pcPage.waitForTimeout(3200);
        await pcPage.keyboard.down('KeyD');
        for (let i = 0; i < 24; i++) {
          await pcPage.waitForTimeout(180);
          if ((await getHud(pcPage)).prompt?.includes('登船')) break;
        }
        await pcPage.keyboard.up('KeyD');
        await pcPage.keyboard.press('KeyE');
        await pcPage.waitForTimeout(1300);
        await flyAndLandOnPlanet(pcPage, '冰彗星', 110);
        await dismissDialogue(pcPage);
      }

      // Check portable doze at Ship/Surface Oxygen Vent to advance into perihelion melting window (1:05–2:05 -> >= 87s full melt)
      let dozeCount = 0;
      let sawPerihelionMelt = (await getHud(pcPage)).timerSub.includes('近星融冰');
      for (let d = 0; d < 4; d++) {
        const cur = await getHud(pcPage);
        const remMatch = cur.timerMain.match(/(\d+):(\d+)/);
        const remSec = remMatch ? parseInt(remMatch[1], 10) * 60 + parseInt(remMatch[2], 10) : 180;
        const elapsedSec = 180 - remSec;
        if (elapsedSec >= 90 && sawPerihelionMelt) break;
        if (remSec <= 35) break; // safety guard against crossing 180s supernova
        await pcPage.keyboard.press('KeyC');
        dozeCount++;
        await pcPage.waitForTimeout(950);
        const afterD = await getHud(pcPage);
        if (afterD.timerSub.includes('近星融冰') || (afterD.toast || '').includes('近星融冰')) {
          sawPerihelionMelt = true;
        }
      }
      const cometMeltedHud = await getHud(pcPage);

      record(
        'Ice Comet perihelion melting & portable doze',
        sawPerihelionMelt && (dozeCount > 0 || Boolean(remotePillText)),
        `landed="${cometFlight.landedSub}", dozes=${dozeCount}, status="${cometMeltedHud.timerSub}", remoteBeaconPill="${remotePillText}"`
      );

      // Now traverse melted North Fissure -> Mid Reservoir -> Melt THIN_ICE floodgates -> Steam Chimney -> Frost Core Sanctuary -> Endgame Console!
      // 1. Walk east from ship (x=64), jetpack over Observatory Shelter Arch (x=130..157, y=72 in 0.65g),
      //    then continue into melted North Fissure (x=244..271) and drop into Mid Reservoir!
      await pcPage.keyboard.down('KeyD');
      await pcPage.waitForTimeout(1050);
      await pcPage.keyboard.down('Space');
      await pcPage.waitForTimeout(600);
      await pcPage.keyboard.up('Space');
      await pcPage.waitForTimeout(2250);
      await pcPage.keyboard.up('KeyD');
      await pcPage.waitForTimeout(750); // fall cleanly down North Fissure (x=244..271) into Mid Reservoir (y=166)

      // 2. Move east across reservoir & melt BOTH West (x=264..284) & East (x=313..339) THIN_ICE floodgates aiming downward!
      await pcPage.mouse.move(660, 560);
      await pcPage.mouse.down({ button: 'left' });
      await pcPage.keyboard.down('KeyD');
      for (let i = 0; i < 18; i++) {
        await pcPage.mouse.move(635 + (i % 3) * 28, 540 + (i % 2) * 32);
        await pcPage.waitForTimeout(200);
      }
      await pcPage.keyboard.up('KeyD');
      // Sweep back west to West Terrace (x=230, y=166 -> refills O2 at vent_comet_mid!) while keeping downward beam on floodgates
      await pcPage.keyboard.down('KeyA');
      for (let i = 0; i < 20; i++) {
        await pcPage.mouse.move(620 + (i % 3) * 24, 545);
        await pcPage.waitForTimeout(200);
        const h = await getHud(pcPage);
        if (i >= 10 && h.atmo.includes('补氧区')) break; // reached vent_comet_mid (x=230)!
      }
      await pcPage.mouse.up({ button: 'left' });

      // 3. Drop down West Descent Stairway (x=198..228, y=166 -> 204): walk west to x=204, pause, step right off y=180 shelf to y=204!
      await pcPage.waitForTimeout(850);
      await pcPage.keyboard.up('KeyA');
      await pcPage.waitForTimeout(450);
      await pcPage.keyboard.down('KeyD');
      await pcPage.waitForTimeout(450);
      await pcPage.keyboard.up('KeyD');
      await pcPage.waitForTimeout(550);

      // 4. Walk east across solidified BASALT bridge (x=259..354) into Steam Chimney (x=354..379),
      //    riding the rising steam updraft up to Frost Core Sanctuary (y=104), then right to Echo Core Console (x=452)!
      await pcPage.keyboard.down('KeyD');
      let reachedConsole = false;
      let sawSteamUpdraft = false;
      for (let i = 0; i < 65; i++) {
        const h = await getHud(pcPage);
        if (h.atmo.includes('蒸汽气流')) sawSteamUpdraft = true;
        if (h.prompt && h.prompt.includes('恒星回响调谐核心')) {
          reachedConsole = true;
          break;
        }
        if (h.prompt && h.prompt.includes('霜轨频率碑')) {
          await pcPage.keyboard.press('KeyE');
          await pcPage.waitForTimeout(150);
          await dismissDialogue(pcPage);
        }
        // Once in steam chimney (either steam updraft active or after ~2.8s walking east), hold Space bursts to crest onto Sanctuary floor (y=104)
        if (sawSteamUpdraft || (i >= 12 && i <= 36 && i % 2 === 0)) {
          await pcPage.keyboard.down('Space');
          await pcPage.waitForTimeout(220);
          await pcPage.keyboard.up('Space');
        } else {
          await pcPage.waitForTimeout(220);
        }
      }
      await pcPage.keyboard.up('KeyD');
      await pcPage.keyboard.up('Space');

      if (!reachedConsole) {
        const curH = await getHud(pcPage);
        throw new Error(`Could not reach Echo Core Console (atmo="${curH.atmo}", prompt="${curH.prompt}")`);
      }

      // 5. Open Endgame Console Modal & dial all 3 frequencies: ▲-04, ◆-19, ✦-82
      await pcPage.keyboard.press('KeyE');
      await pcPage.waitForTimeout(300);
      const consoleHud = await getHud(pcPage);
      if (!consoleHud.endgameConsoleVisible) {
        throw new Error('EndgameConsoleModal did not open');
      }

      // Slot 0: ▲-04 (default sym ▲), Slot 1: ◆-19 (default sym ◆), Slot 2: ✦-82 (default sym ✦)
      const inputs = pcPage.locator('.console-num-input');
      await inputs.nth(0).fill('04');
      await inputs.nth(1).fill('19');
      await inputs.nth(2).fill('82');
      await pcPage.locator('.console-btn.primary').click();

      // Wait for Stellar Echo Ending Spectacle + completion panel reveal (> 2.4s)
      await pcPage.waitForTimeout(2800);
      const endHud = await getHud(pcPage);
      const endOk =
        endHud.endingVisible &&
        endHud.endingRevealed &&
        endHud.bodyClass.includes('ending-active');
      record(
        '3-Frequency Endgame Stellar Echo Spectacle',
        endOk,
        `steamUpdraft=${sawSteamUpdraft}, endingVisible=${endHud.endingVisible}, panelRevealed=${endHud.endingRevealed}, endingActiveClass=${endHud.bodyClass.includes('ending-active')}`
      );
    } catch (e) {
      record('3-Frequency Endgame Stellar Echo Spectacle', false, e.message);
    }

    // --- Check 7: Lava beacon meltdown + 2s cooldown protection (on Homeworld Geothermal Cavern) ---
    try {
      // Return to Homeworld camp (either from ending "继续探索太阳系" or reload fresh)
      const contBtn = pcPage.locator('.ending-btn.primary');
      if (await contBtn.isVisible()) {
        await contBtn.click();
        await pcPage.waitForTimeout(500);
      } else {
        await pcPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
        await pcPage.waitForTimeout(400);
      }
      await dismissDialogue(pcPage);

      // Walk east from Homeworld spawn (x=84) straight into Geothermal Cavern Shaft (x=340..372) -> drops to cavern floor (y=217)!
      await pcPage.keyboard.down('KeyD');
      await pcPage.waitForTimeout(5300);
      await pcPage.keyboard.up('KeyD');
      await pcPage.waitForTimeout(700);

      // Clear the small throat sand drift (x=352) while walking left to geothermal_stele (x=334, y=217),
      // stopping safely ON the stone platform (x≈329, well east of Lava Pool x=282..322)!
      await pcPage.mouse.move(545, 455);
      await pcPage.mouse.down({ button: 'left' });
      await pcPage.keyboard.down('KeyA');
      for (let i = 0; i < 24; i++) {
        await pcPage.mouse.move(540, 440 + (i % 3) * 20);
        await pcPage.waitForTimeout(160);
        const h = await getHud(pcPage);
        if (h.prompt && h.prompt.includes('相变石碑')) break;
      }
      await pcPage.mouse.up({ button: 'left' });
      await pcPage.waitForTimeout(220);
      await pcPage.keyboard.up('KeyA');

      // Aim left-down directly into Lava Pool (x=282..322, y=223..231) & deploy Scout Beacon!
      await pcPage.mouse.move(480, 560);
      await pcPage.waitForTimeout(180);
      await pcPage.keyboard.press('KeyB');

      let sawMeltToast = false;
      for (let i = 0; i < 16; i++) {
        await pcPage.waitForTimeout(120);
        const h = await getHud(pcPage);
        if (h.toast && h.toast.includes('熔毁')) {
          sawMeltToast = true;
          break;
        }
      }

      // Immediately press KeyB during 2.0s cooldown -> must be blocked with cooldown toast!
      await pcPage.keyboard.press('KeyB');
      await pcPage.waitForTimeout(180);
      const cdHud = await getHud(pcPage);
      const sawCooldownToast = Boolean(cdHud.toast && cdHud.toast.includes('冷却中'));

      // Wait > 2.0s and deploy safely up-right -> must succeed and show live periscope!
      await pcPage.waitForTimeout(2150);
      await pcPage.mouse.move(720, 390);
      await pcPage.keyboard.press('KeyB');
      await pcPage.waitForTimeout(350);
      const redeployHud = await getHud(pcPage);
      const redeployOk = redeployHud.periVisible;

      record(
        'Lava Beacon Meltdown & 2s Cooldown Protection',
        sawMeltToast && sawCooldownToast && redeployOk,
        `meltToast=${sawMeltToast}, cooldownBlocked=${sawCooldownToast} ("${cdHud.toast}"), redeployAfter2s=${redeployOk}`
      );
    } catch (e) {
      record('Lava Beacon Meltdown & 2s Cooldown Protection', false, e.message);
    }

    // Record Check 1 (PC 0 Error + 0 404 + clean desktop UI)
    const pcClean =
      pcGuards.consoleErrors.length === 0 &&
      pcGuards.pageErrors.length === 0 &&
      pcGuards.failedRequests.length === 0 &&
      !pcTouchState.hasTouchActive &&
      pcTouchState.overlayDisplay === 'none' &&
      pcTouchState.faviconHref.startsWith('data:image/svg+xml');
    record(
      'PC 1280x720 0 Console Error + 0 404 & Desktop UI Clean',
      pcClean,
      `consoleErrors=${pcGuards.consoleErrors.length}, pageErrors=${pcGuards.pageErrors.length}, http>=400=${pcGuards.failedRequests.length}, touchActive=${pcTouchState.hasTouchActive}, inlineFavicon=${pcTouchState.faviconHref.startsWith('data:image/svg+xml')}`
    );

    await pcCtx.close();

    // =========================================================================
    // SUITE B: Mobile Landscape 844x390 (hasTouch: true, isMobile: true)
    // =========================================================================
    const mCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    const mGuards = attachNetworkAndErrorGuards(mPage);
    const cdp = await mCtx.newCDPSession(mPage);

    await mPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('#game-canvas');
    await mPage.waitForTimeout(400);

    // Regression check: even after clicking dialogue box (synthetic mouse click) or pressing a key,
    // touch-active MUST stay ON in mobile emulation!
    await mPage.click('.dialogue-box').catch(() => {});
    await mPage.waitForTimeout(150);

    const leftBox = await mPage.locator('.joystick-zone.left').boundingBox();
    const rightBox = await mPage.locator('.joystick-zone.right').boundingBox();
    const beaconBox = await mPage.locator('.touch-action-btn.beacon').boundingBox();

    // Walk WEST with left virtual joystick (native CDP touch drag) wrapping around x=0 -> x≈672 open golden SAND mound!
    // Distance 84 -> 0 -> 672 = 132px (~2.6s), zero obstacles, open SAND right ahead!
    const lcx = leftBox.x + leftBox.width * 0.5;
    const lcy = leftBox.y + leftBox.height * 0.5;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: lcx, y: lcy, id: 1 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: lcx - 42, y: lcy, id: 1 }],
    });
    await mPage.waitForTimeout(2450);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await mPage.waitForTimeout(200);

    // Drag right aim joystick down-left using native CDP touch events to aim at open golden SAND mound!
    const rcx = rightBox.x + rightBox.width * 0.5;
    const rcy = rightBox.y + rightBox.height * 0.5;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: rcx, y: rcy, id: 2 }],
    });
    let touchMicroText = null;
    for (const [dx, dy] of [
      [-32, 18],
      [-24, 28],
      [-14, 34],
      [20, 28],
      [0, 36],
    ]) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: rcx + dx, y: rcy + dy, id: 2 }],
      });
      await mPage.waitForTimeout(260);
      const h = await getHud(mPage);
      if (h.microVisible && h.microText) {
        touchMicroText = h.microText;
        break;
      }
    }
    // Release right aim joystick -> must auto-fade out after 1.5s!
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await mPage.waitForTimeout(300);
    const stillVisibleAfterRelease = (await getHud(mPage)).microVisible;
    await mPage.waitForTimeout(1450); // total 1.75s > 1.5s
    const fadedAfter1500ms = !(await getHud(mPage)).microVisible;

    // Test mobile Beacon button tap -> periscope appears, then tap again to recall
    await mPage.locator('.touch-action-btn.beacon').tap();
    await mPage.waitForTimeout(300);
    const mobilePeriVisible = (await getHud(mPage)).periVisible;
    await mPage.locator('.touch-action-btn.beacon').tap();
    await mPage.waitForTimeout(200);

    // Verify SPACE mode hides right joystick & right beacon button on mobile landscape!
    // Reload with unlocked state? No — let's use real Ship unlock via localStorage? Even better:
    // unlock by completing quick keypad + statue OR check SPACE mode by walking back to ship after prelude!
    // Wait: we can run the exact same prelude on mobile OR seed shipUnlocked via genuine observatory run.
    // Let's do a genuine fast prelude on mobile page!
    await mPage.reload({ waitUntil: 'networkidle' });
    await mPage.waitForTimeout(300);
    await runHomeworldPreludeToSpace(mPage, { isTouch: true, cdp });
    const spaceMobileState = await mPage.evaluate(() => {
      const rz = document.querySelector('.joystick-zone.right');
      const bb = document.querySelector('.touch-action-btn.beacon');
      const lock = document.querySelector('.touch-action-btn.lock');
      const brake = document.querySelector('.touch-action-btn.brake');
      return {
        touchActive: document.body.classList.contains('touch-active'),
        rightZoneDisplay: rz ? getComputedStyle(rz).display : null,
        beaconDisplay: bb ? getComputedStyle(bb).display : null,
        lockVisible: lock?.classList.contains('visible') || false,
        brakeVisible: brake?.classList.contains('visible') || false,
      };
    });
    const beaconBBoxInSpace = await mPage.locator('.touch-action-btn.beacon').boundingBox();
    const rightBBoxInSpace = await mPage.locator('.joystick-zone.right').boundingBox();

    const mobileJoystickOk =
      Boolean(leftBox && rightBox && beaconBox) &&
      Boolean(touchMicroText) &&
      stillVisibleAfterRelease &&
      fadedAfter1500ms &&
      mobilePeriVisible &&
      spaceMobileState.touchActive &&
      spaceMobileState.beaconDisplay === 'none' &&
      beaconBBoxInSpace === null &&
      rightBBoxInSpace === null &&
      spaceMobileState.lockVisible &&
      spaceMobileState.brakeVisible;

    record(
      'Mobile 844x390 Right Joystick Micro-Telemetry, 1.5s Fade & SPACE Beacon Hide',
      mobileJoystickOk,
      `rightBox=${rightBox?.width}x${rightBox?.height}, micro="${touchMicroText}", heldOnRelease=${stillVisibleAfterRelease}, faded1.5s=${fadedAfter1500ms}, mobilePeriscope=${mobilePeriVisible}, spaceBeaconHidden=${beaconBBoxInSpace === null}, spaceRightStickHidden=${rightBBoxInSpace === null}`
    );

    const mobileClean =
      mGuards.consoleErrors.length === 0 &&
      mGuards.pageErrors.length === 0 &&
      mGuards.failedRequests.length === 0;
    record(
      'Mobile 844x390 0 Console Error + 0 404',
      mobileClean,
      `consoleErrors=${mGuards.consoleErrors.length}, pageErrors=${mGuards.pageErrors.length}, http>=400=${mGuards.failedRequests.length}`
    );

    await mCtx.close();
  } finally {
    await browser.close();
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} checks passed ===`);
  if (passed !== results.length) {
    process.exitCode = 1;
  }
}

async function pageWaitSafe(page, ms) {
  await page.waitForTimeout(ms);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
