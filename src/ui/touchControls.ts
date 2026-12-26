import { GameMode, GunMode } from '../core/types';
import { InputManager } from '../input/inputManager';
import { mkEl } from './hud';

export interface TouchSyncData {
  mode: GameMode;
  gunMode: GunMode;
  interactTouchLabel: string | null;
  dozeTouchLabel: string | null;
  lockedTargetShortName: string | null;
  beaconActive: boolean;
  beaconCooldown: boolean;
}

export function createTouchControlsUI(container: HTMLElement, input: InputManager) {
  let leftTid: number | null = null, rightTid: number | null = null, jumpTid: number | null = null, brakeTid: number | null = null;
  let mouseStick: 'left' | 'right' | null = null, mouseHold: 'jump' | 'brake' | null = null;
  let leftRect: { cx: number; cy: number; maxR: number } | null = null;
  let rightRect: { cx: number; cy: number; maxR: number } | null = null;
  let lastTouchMs = -10000, isPortrait = false;
  let appliedPortrait: boolean | null = false, appliedSpace: boolean | null = false;
  let lastInSpace: boolean | null = null, lastGunMode: GunMode | null = null;
  let lastInteract: string | null | undefined, lastDoze: string | null | undefined, lastLocked: string | null | undefined;
  let lastBeaconMask = -1, lastLX = 0, lastLY = 0, lastRX = 0, lastRY = 0;

  const root = mkEl('div', 'touch-overlay');
  const leftZone = mkEl('div', 'joystick-zone left'), leftLabel = mkEl('div', 'joystick-jet-arc', '▲▼ 上下切换切面'), leftKnob = mkEl('div', 'joystick-knob');
  leftZone.append(leftLabel, leftKnob);
  const rightZone = mkEl('div', 'joystick-zone right'), rightKnob = mkEl('div', 'joystick-knob');
  rightZone.append(mkEl('div', 'joystick-jet-arc', '瞄准 · 自动发射'), rightKnob);

  const btnGroup = mkEl('div', 'touch-right-buttons'), portraitTopBar = mkEl('div', 'touch-portrait-bar');
  const portraitThumbRow = mkEl('div', 'touch-portrait-thumbs'), portraitCenterSlot = mkEl('div', 'touch-portrait-center'), portraitSpaceCol = mkEl('div', 'touch-portrait-space-col');
  const interactBtn = mkEl('button', 'touch-action-btn interact', '交互');
  const dozeBtn = mkEl('button', 'touch-action-btn doze', '打盹 +30s');
  const jumpBtn = mkEl('button', 'touch-action-btn jump', '跳跃 / 喷气');
  const modeBtn = mkEl('button', 'touch-action-btn mode-vacuum', '吸 / 融冰');
  const beaconBtn = mkEl('button', 'touch-action-btn beacon', '信标');
  const lockBtn = mkEl('button', 'touch-action-btn lock', '锁定目标');
  const brakeBtn = mkEl('button', 'touch-action-btn brake', '惯性减速');

  btnGroup.append(interactBtn, dozeBtn, beaconBtn, jumpBtn, modeBtn, lockBtn, brakeBtn);
  root.append(leftZone, rightZone, btnGroup);
  container.append(root);

  const isFreshMouse = (e: MouseEvent) => e.button === 0 && performance.now() - lastTouchMs > 650;
  const measure = (z: HTMLDivElement) => {
    const r = z.getBoundingClientRect();
    return { cx: r.left + r.width * 0.5, cy: r.top + r.height * 0.5, maxR: Math.max(1, r.width * 0.36) };
  };

  function updateStick(side: 'left' | 'right', cx: number, cy: number): void {
    const isL = side === 'left';
    const zone = isL ? leftZone : rightZone, knob = isL ? leftKnob : rightKnob;
    const rect = (isL ? (leftRect ??= measure(zone)) : (rightRect ??= measure(zone)));
    let dx = cx - rect.cx, dy = cy - rect.cy;
    const d = Math.hypot(dx, dy);
    if (d > rect.maxR) { dx = (dx / d) * rect.maxR; dy = (dy / d) * rect.maxR; }
    if (isL) {
      if (Math.abs(dx - lastLX) >= 0.5 || Math.abs(dy - lastLY) >= 0.5) {
        lastLX = dx; lastLY = dy; knob.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
      }
      input.setTouchLeftStick(dx / rect.maxR, dy / rect.maxR);
    } else {
      if (Math.abs(dx - lastRX) >= 0.5 || Math.abs(dy - lastRY) >= 0.5) {
        lastRX = dx; lastRY = dy; knob.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
      }
      input.setTouchRightStick(dx / rect.maxR, dy / rect.maxR, true);
    }
  }

  function clearStick(side: 'left' | 'right'): void {
    if (side === 'left') { leftTid = null; leftRect = null; lastLX = lastLY = 0; leftKnob.style.transform = 'translate3d(0,0,0)'; input.setTouchLeftStick(0, 0); }
    else { rightTid = null; rightRect = null; lastRX = lastRY = 0; rightKnob.style.transform = 'translate3d(0,0,0)'; input.setTouchRightStick(0, 0, false); }
  }

  function applyLayout(): void {
    const inSpace = Boolean(lastInSpace);
    if (appliedPortrait === isPortrait && appliedSpace === inSpace) return;
    appliedPortrait = isPortrait; appliedSpace = inSpace;
    if (!isPortrait) {
      btnGroup.replaceChildren(interactBtn, dozeBtn, beaconBtn, jumpBtn, modeBtn, lockBtn, brakeBtn);
      root.replaceChildren(leftZone, rightZone, btnGroup);
    } else if (inSpace) {
      portraitTopBar.replaceChildren();
      portraitSpaceCol.replaceChildren(interactBtn, lockBtn, brakeBtn);
      portraitThumbRow.replaceChildren(leftZone, portraitSpaceCol);
      root.replaceChildren(portraitThumbRow);
    } else {
      portraitTopBar.replaceChildren(modeBtn, beaconBtn, dozeBtn, interactBtn);
      portraitCenterSlot.replaceChildren(jumpBtn);
      portraitThumbRow.replaceChildren(leftZone, portraitCenterSlot, rightZone);
      root.replaceChildren(portraitTopBar, portraitThumbRow);
    }
  }

  function resetTouches(): void {
    clearStick('left'); clearStick('right');
    jumpTid = brakeTid = null; mouseStick = mouseHold = null;
    jumpBtn.classList.remove('active'); brakeBtn.classList.remove('active');
    input.setTouchJump(false); input.setTouchBrake(false);
  }

  root.addEventListener('touchstart', (e) => { if (isPortrait) e.stopPropagation(); }, { passive: true });
  root.addEventListener('mousedown', (e) => { if (isPortrait) e.stopPropagation(); });

  const bindStick = (side: 'left' | 'right', zone: HTMLDivElement) => {
    zone.addEventListener('touchstart', (e) => {
      e.preventDefault(); e.stopPropagation(); lastTouchMs = performance.now();
      if ((side === 'left' ? leftTid : rightTid) !== null) return;
      const t = e.changedTouches[0]; if (!t) return;
      if (side === 'left') { leftTid = t.identifier; leftRect = measure(zone); } else { rightTid = t.identifier; rightRect = measure(zone); }
      updateStick(side, t.clientX, t.clientY);
    }, { passive: false });
    zone.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault(); e.stopPropagation(); mouseStick = side;
      if (side === 'left') leftRect = measure(zone); else rightRect = measure(zone);
      updateStick(side, e.clientX, e.clientY);
    });
  };
  bindStick('left', leftZone); bindStick('right', rightZone);

  window.addEventListener('touchmove', (e) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === leftTid) { e.preventDefault(); updateStick('left', t.clientX, t.clientY); }
      else if (t.identifier === rightTid) { e.preventDefault(); updateStick('right', t.clientX, t.clientY); }
    }
  }, { passive: false });
  window.addEventListener('mousemove', (e) => { if (mouseStick) updateStick(mouseStick, e.clientX, e.clientY); });

  const endTouch = (e: TouchEvent) => {
    lastTouchMs = performance.now();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const id = e.changedTouches[i].identifier;
      if (id === leftTid) clearStick('left');
      if (id === rightTid) clearStick('right');
      if (id === jumpTid) { jumpTid = null; jumpBtn.classList.remove('active'); input.setTouchJump(false); }
      if (id === brakeTid) { brakeTid = null; brakeBtn.classList.remove('active'); input.setTouchBrake(false); }
    }
  };
  window.addEventListener('touchend', endTouch, { passive: true });
  window.addEventListener('touchcancel', endTouch, { passive: true });
  window.addEventListener('mouseup', () => {
    if (mouseStick) { clearStick(mouseStick); mouseStick = null; }
    if (mouseHold === 'jump') { mouseHold = null; jumpBtn.classList.remove('active'); input.setTouchJump(false); }
    else if (mouseHold === 'brake') { mouseHold = null; brakeBtn.classList.remove('active'); input.setTouchBrake(false); }
  });
  window.addEventListener('blur', resetTouches);

  const bindTap = (btn: HTMLButtonElement, fn: () => void) => {
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); lastTouchMs = performance.now(); fn(); }, { passive: false });
    btn.addEventListener('mousedown', (e) => { if (!isFreshMouse(e)) return; e.preventDefault(); e.stopPropagation(); fn(); });
  };
  const bindHold = (btn: HTMLButtonElement, kind: 'jump' | 'brake', fn: (v: boolean) => void) => {
    btn.addEventListener('touchstart', (e) => {
      e.preventDefault(); e.stopPropagation(); lastTouchMs = performance.now();
      const t = e.changedTouches[0];
      if (t) { if (kind === 'jump') jumpTid = t.identifier; else brakeTid = t.identifier; }
      btn.classList.add('active'); fn(true);
    }, { passive: false });
    btn.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault(); e.stopPropagation(); mouseHold = kind; btn.classList.add('active'); fn(true);
    });
  };

  bindHold(jumpBtn, 'jump', input.setTouchJump);
  bindHold(brakeBtn, 'brake', input.setTouchBrake);
  bindTap(modeBtn, input.toggleGunMode);
  bindTap(beaconBtn, input.triggerBeacon);
  bindTap(interactBtn, input.triggerInteract);
  bindTap(dozeBtn, input.triggerDoze);
  bindTap(lockBtn, input.triggerCycleTarget);

  function sync(d: TouchSyncData): void {
    const inSpace = d.mode === 'SPACE';
    if (inSpace !== lastInSpace) {
      lastInSpace = inSpace;
      leftLabel.textContent = inSpace ? '360° 惯性推进' : '▲▼ 上下切换切面';
      rightZone.style.display = inSpace ? 'none' : 'flex';
      modeBtn.style.display = beaconBtn.style.display = jumpBtn.style.display = inSpace ? 'none' : 'block';
      lockBtn.classList.toggle('visible', inSpace);
      brakeBtn.classList.toggle('visible', inSpace);
      root.classList.toggle('space-mode', inSpace);
      applyLayout();
    }
    if (d.gunMode !== lastGunMode) {
      lastGunMode = d.gunMode;
      modeBtn.className = d.gunMode === 'vacuum' ? 'touch-action-btn mode-vacuum' : 'touch-action-btn mode-spray';
      modeBtn.textContent = d.gunMode === 'vacuum' ? '吸 / 融冰' : '喷射沙粒';
    }
    if (d.interactTouchLabel !== lastInteract) {
      lastInteract = d.interactTouchLabel;
      interactBtn.classList.toggle('visible', Boolean(d.interactTouchLabel));
      if (d.interactTouchLabel) interactBtn.textContent = d.interactTouchLabel;
    }
    const doze = inSpace ? null : d.dozeTouchLabel;
    if (doze !== lastDoze) {
      lastDoze = doze;
      dozeBtn.classList.toggle('visible', Boolean(doze));
      if (doze) dozeBtn.textContent = doze;
    }
    if (d.lockedTargetShortName !== lastLocked) {
      lastLocked = d.lockedTargetShortName;
      lockBtn.textContent = d.lockedTargetShortName ? `锁定：${d.lockedTargetShortName}` : '锁定目标';
      lockBtn.classList.toggle('locked', Boolean(d.lockedTargetShortName));
      brakeBtn.textContent = d.lockedTargetShortName ? '匹配速度' : '惯性减速';
    }
    const bm = (d.beaconActive ? 1 : 0) | (d.beaconCooldown ? 2 : 0);
    if (bm !== lastBeaconMask) {
      lastBeaconMask = bm;
      beaconBtn.classList.toggle('deployed', d.beaconActive);
      beaconBtn.classList.toggle('cooling', !d.beaconActive && d.beaconCooldown);
      beaconBtn.textContent = d.beaconActive ? '收回信标' : d.beaconCooldown ? '冷却中' : '信标';
    }
  }

  return {
    setPortraitLayout(portrait: boolean) { isPortrait = portrait; leftRect = rightRect = null; applyLayout(); },
    resetTouches,
    sync,
  };
}
export type TouchControlsUI = ReturnType<typeof createTouchControlsUI>;
