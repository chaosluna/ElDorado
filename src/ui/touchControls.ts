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
  let leftTouchId: number | null = null;
  let rightTouchId: number | null = null;
  let jumpTouchId: number | null = null;
  let brakeTouchId: number | null = null;
  let mouseStick: 'left' | 'right' | null = null;
  let mouseHoldBtn: 'jump' | 'brake' | null = null;
  let leftStickRect: { cx: number; cy: number; maxR: number } | null = null;
  let rightStickRect: { cx: number; cy: number; maxR: number } | null = null;
  let lastTouchMs = -10000;
  let isPortrait = false;
  let appliedPortrait: boolean | null = null;
  let appliedSpace: boolean | null = null;

  let lastInSpace: boolean | null = null;
  let lastGunMode: GunMode | null = null;
  let lastInteractLabel: string | null | undefined = undefined;
  let lastDozeLabel: string | null | undefined = undefined;
  let lastLockedName: string | null | undefined = undefined;
  let lastBeaconMask = -1;
  let lastLeftKnobX = 0;
  let lastLeftKnobY = 0;
  let lastRightKnobX = 0;
  let lastRightKnobY = 0;

  const root = mkEl('div', 'touch-overlay');
  const leftZone = mkEl('div', 'joystick-zone left');
  const leftLabel = mkEl('div', 'joystick-jet-arc', '▲ 顶推喷气');
  const leftKnob = mkEl('div', 'joystick-knob');
  leftZone.append(leftLabel, leftKnob);

  const rightZone = mkEl('div', 'joystick-zone right');
  const rightKnob = mkEl('div', 'joystick-knob');
  rightZone.append(mkEl('div', 'joystick-jet-arc', '瞄准 · 自动发射'), rightKnob);

  const btnGroup = mkEl('div', 'touch-right-buttons');
  const portraitTopBar = mkEl('div', 'touch-portrait-bar');
  const portraitThumbRow = mkEl('div', 'touch-portrait-thumbs');
  const portraitCenterSlot = mkEl('div', 'touch-portrait-center');
  const portraitSpaceCol = mkEl('div', 'touch-portrait-space-col');

  const interactBtn = mkEl('button', 'touch-action-btn interact', '交互');
  const dozeBtn = mkEl('button', 'touch-action-btn doze', '打盹 +30s');
  const jumpBtn = mkEl('button', 'touch-action-btn jump', '跳跃 / 喷气');
  const modeBtn = mkEl('button', 'touch-action-btn mode-vacuum', '吸 / 融冰');
  const beaconBtn = mkEl('button', 'touch-action-btn beacon', '信标');
  const lockBtn = mkEl('button', 'touch-action-btn lock', '锁定目标');
  const brakeBtn = mkEl('button', 'touch-action-btn brake', '惯性减速');

  btnGroup.append(interactBtn, dozeBtn, beaconBtn, jumpBtn, modeBtn, lockBtn, brakeBtn);
  root.append(leftZone, rightZone, btnGroup);
  appliedPortrait = false;
  appliedSpace = false;

  container.append(root);
  bindTouchEvents();

  function setPortraitLayout(portrait: boolean): void {
    isPortrait = portrait;
    leftStickRect = null;
    rightStickRect = null;
    applyLayout();
  }

  function applyLayout(): void {
    const inSpace = Boolean(lastInSpace);
    if (appliedPortrait === isPortrait && appliedSpace === inSpace) {
      return;
    }
    appliedPortrait = isPortrait;
    appliedSpace = inSpace;

    if (!isPortrait) {
      btnGroup.replaceChildren(
        interactBtn,
        dozeBtn,
        beaconBtn,
        jumpBtn,
        modeBtn,
        lockBtn,
        brakeBtn
      );
      root.replaceChildren(leftZone, rightZone, btnGroup);
      return;
    }

    if (inSpace) {
      portraitTopBar.replaceChildren();
      portraitSpaceCol.replaceChildren(interactBtn, lockBtn, brakeBtn);
      portraitThumbRow.replaceChildren(leftZone, portraitSpaceCol);
      root.replaceChildren(portraitThumbRow);
    } else {
      portraitTopBar.replaceChildren(
        modeBtn,
        beaconBtn,
        dozeBtn,
        interactBtn
      );
      portraitCenterSlot.replaceChildren(jumpBtn);
      portraitThumbRow.replaceChildren(
        leftZone,
        portraitCenterSlot,
        rightZone
      );
      root.replaceChildren(portraitTopBar, portraitThumbRow);
    }
  }

  function resetTouches(): void {
    leftTouchId = null;
    rightTouchId = null;
    jumpTouchId = null;
    brakeTouchId = null;
    mouseStick = null;
    mouseHoldBtn = null;
    leftStickRect = null;
    rightStickRect = null;
    lastLeftKnobX = 0;
    lastLeftKnobY = 0;
    lastRightKnobX = 0;
    lastRightKnobY = 0;
    leftKnob.style.transform = 'translate3d(0px, 0px, 0px)';
    rightKnob.style.transform = 'translate3d(0px, 0px, 0px)';
    jumpBtn.classList.remove('active');
    brakeBtn.classList.remove('active');
    input.setTouchLeftStick(0, 0);
    input.setTouchRightStick(0, 0, false);
    input.setTouchJump(false);
    input.setTouchBrake(false);
  }

  function sync(data: TouchSyncData): void {
    const inSpace = data.mode === 'SPACE';
    if (inSpace !== lastInSpace) {
      lastInSpace = inSpace;
      leftLabel.textContent = inSpace ? '360° 惯性推进' : '▲ 顶推喷气';
      rightZone.style.display = inSpace ? 'none' : 'flex';
      modeBtn.style.display = inSpace ? 'none' : 'block';
      beaconBtn.style.display = inSpace ? 'none' : 'block';
      jumpBtn.style.display = inSpace ? 'none' : 'block';
      lockBtn.classList.toggle('visible', inSpace);
      brakeBtn.classList.toggle('visible', inSpace);
      root.classList.toggle('space-mode', inSpace);
      applyLayout();
    }

    if (data.gunMode !== lastGunMode) {
      lastGunMode = data.gunMode;
      if (data.gunMode === 'vacuum') {
        modeBtn.className = 'touch-action-btn mode-vacuum';
        modeBtn.textContent = '吸 / 融冰';
      } else {
        modeBtn.className = 'touch-action-btn mode-spray';
        modeBtn.textContent = '喷射沙粒';
      }
    }

    if (data.interactTouchLabel !== lastInteractLabel) {
      lastInteractLabel = data.interactTouchLabel;
      if (data.interactTouchLabel) {
        interactBtn.textContent = data.interactTouchLabel;
        interactBtn.classList.add('visible');
      } else {
        interactBtn.classList.remove('visible');
      }
    }

    const effectiveDoze = inSpace ? null : data.dozeTouchLabel;
    if (effectiveDoze !== lastDozeLabel) {
      lastDozeLabel = effectiveDoze;
      if (effectiveDoze) {
        dozeBtn.textContent = effectiveDoze;
        dozeBtn.classList.add('visible');
      } else {
        dozeBtn.classList.remove('visible');
      }
    }

    if (data.lockedTargetShortName !== lastLockedName) {
      lastLockedName = data.lockedTargetShortName;
      if (data.lockedTargetShortName) {
        lockBtn.textContent = `锁定：${data.lockedTargetShortName}`;
        lockBtn.classList.add('locked');
        brakeBtn.textContent = '匹配速度';
      } else {
        lockBtn.textContent = '锁定目标';
        lockBtn.classList.remove('locked');
        brakeBtn.textContent = '惯性减速';
      }
    }

    const beaconMask = (data.beaconActive ? 1 : 0) | (data.beaconCooldown ? 2 : 0);
    if (beaconMask !== lastBeaconMask) {
      lastBeaconMask = beaconMask;
      beaconBtn.classList.toggle('deployed', data.beaconActive);
      beaconBtn.classList.toggle('cooling', !data.beaconActive && data.beaconCooldown);
      beaconBtn.textContent = data.beaconActive
        ? '收回信标'
        : data.beaconCooldown
          ? '冷却中'
          : '信标';
    }
  }

  function bindTouchEvents(): void {
    const isFreshMouse = (e: MouseEvent): boolean =>
      e.button === 0 && performance.now() - lastTouchMs > 650;

    // Prevent dead-space taps inside portrait bottom console deck from triggering canvas clicks
    root.addEventListener(
      'touchstart',
      (e) => {
        if (isPortrait) {
          e.stopPropagation();
        }
      },
      { passive: true }
    );
    root.addEventListener('mousedown', (e) => {
      if (isPortrait) {
        e.stopPropagation();
      }
    });

    // Left joystick multi-touch handling
    leftZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        lastTouchMs = performance.now();
        if (leftTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        leftTouchId = t.identifier;
        leftStickRect = measureStickRect(leftZone);
        updateStick('left', leftZone, leftKnob, t.clientX, t.clientY);
      },
      { passive: false }
    );

    leftZone.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      mouseStick = 'left';
      leftStickRect = measureStickRect(leftZone);
      updateStick('left', leftZone, leftKnob, e.clientX, e.clientY);
    });

    // Right aim joystick multi-touch handling
    rightZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        lastTouchMs = performance.now();
        if (rightTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        rightTouchId = t.identifier;
        rightStickRect = measureStickRect(rightZone);
        updateStick('right', rightZone, rightKnob, t.clientX, t.clientY);
      },
      { passive: false }
    );

    rightZone.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      mouseStick = 'right';
      rightStickRect = measureStickRect(rightZone);
      updateStick('right', rightZone, rightKnob, e.clientX, e.clientY);
    });

    window.addEventListener(
      'touchmove',
      (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === leftTouchId) {
            e.preventDefault();
            updateStick('left', leftZone, leftKnob, t.clientX, t.clientY);
          } else if (t.identifier === rightTouchId) {
            e.preventDefault();
            updateStick('right', rightZone, rightKnob, t.clientX, t.clientY);
          }
        }
      },
      { passive: false }
    );

    window.addEventListener('mousemove', (e) => {
      if (mouseStick === 'left') {
        updateStick('left', leftZone, leftKnob, e.clientX, e.clientY);
      } else if (mouseStick === 'right') {
        updateStick('right', rightZone, rightKnob, e.clientX, e.clientY);
      }
    });

    const endTouch = (e: TouchEvent) => {
      lastTouchMs = performance.now();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === leftTouchId) {
          leftTouchId = null;
          leftStickRect = null;
          lastLeftKnobX = 0;
          lastLeftKnobY = 0;
          leftKnob.style.transform = 'translate3d(0px, 0px, 0px)';
          input.setTouchLeftStick(0, 0);
        }
        if (t.identifier === rightTouchId) {
          rightTouchId = null;
          rightStickRect = null;
          lastRightKnobX = 0;
          lastRightKnobY = 0;
          rightKnob.style.transform = 'translate3d(0px, 0px, 0px)';
          input.setTouchRightStick(0, 0, false);
        }
        if (t.identifier === jumpTouchId) {
          jumpTouchId = null;
          jumpBtn.classList.remove('active');
          input.setTouchJump(false);
        }
        if (t.identifier === brakeTouchId) {
          brakeTouchId = null;
          brakeBtn.classList.remove('active');
          input.setTouchBrake(false);
        }
      }
    };
    window.addEventListener('touchend', endTouch, { passive: true });
    window.addEventListener('touchcancel', endTouch, { passive: true });
    window.addEventListener('mouseup', () => {
      if (mouseStick === 'left') {
        mouseStick = null;
        leftStickRect = null;
        lastLeftKnobX = 0;
        lastLeftKnobY = 0;
        leftKnob.style.transform = 'translate3d(0px, 0px, 0px)';
        input.setTouchLeftStick(0, 0);
      } else if (mouseStick === 'right') {
        mouseStick = null;
        rightStickRect = null;
        lastRightKnobX = 0;
        lastRightKnobY = 0;
        rightKnob.style.transform = 'translate3d(0px, 0px, 0px)';
        input.setTouchRightStick(0, 0, false);
      }
      if (mouseHoldBtn === 'jump') {
        mouseHoldBtn = null;
        jumpBtn.classList.remove('active');
        input.setTouchJump(false);
      } else if (mouseHoldBtn === 'brake') {
        mouseHoldBtn = null;
        brakeBtn.classList.remove('active');
        input.setTouchBrake(false);
      }
    });
    window.addEventListener('blur', () => resetTouches());

    const bindTapBtn = (btn: HTMLButtonElement, fn: () => void) => {
      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          lastTouchMs = performance.now();
          fn();
        },
        { passive: false }
      );
      btn.addEventListener('mousedown', (e) => {
        if (!isFreshMouse(e)) return;
        e.preventDefault();
        e.stopPropagation();
        fn();
      });
    };

    // Dedicated Jump / Jetpack button (zero accidental trigger while moving left/right!)
    jumpBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        lastTouchMs = performance.now();
        const t = e.changedTouches[0];
        if (t) jumpTouchId = t.identifier;
        jumpBtn.classList.add('active');
        input.setTouchJump(true);
      },
      { passive: false }
    );
    jumpBtn.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      mouseHoldBtn = 'jump';
      jumpBtn.classList.add('active');
      input.setTouchJump(true);
    });

    // [吸/喷] Toggle Button, Scout Beacon, Smart Interact, Secondary Doze, Space Lock Target
    bindTapBtn(modeBtn, () => input.toggleGunMode());
    bindTapBtn(beaconBtn, () => input.triggerBeacon());
    bindTapBtn(interactBtn, () => input.triggerInteract());
    bindTapBtn(dozeBtn, () => input.triggerDoze());
    bindTapBtn(lockBtn, () => input.triggerCycleTarget());

    // Space Match Velocity / Brake Button
    brakeBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        lastTouchMs = performance.now();
        const t = e.changedTouches[0];
        if (t) brakeTouchId = t.identifier;
        brakeBtn.classList.add('active');
        input.setTouchBrake(true);
      },
      { passive: false }
    );
    brakeBtn.addEventListener('mousedown', (e) => {
      if (!isFreshMouse(e)) return;
      e.preventDefault();
      e.stopPropagation();
      mouseHoldBtn = 'brake';
      brakeBtn.classList.add('active');
      input.setTouchBrake(true);
    });
  }

  function measureStickRect(zone: HTMLDivElement): { cx: number; cy: number; maxR: number } {
    const rect = zone.getBoundingClientRect();
    return {
      cx: rect.left + rect.width * 0.5,
      cy: rect.top + rect.height * 0.5,
      maxR: Math.max(1, rect.width * 0.36),
    };
  }

  function updateStick(
    side: 'left' | 'right',
    zone: HTMLDivElement,
    knob: HTMLDivElement,
    clientX: number,
    clientY: number
  ): void {
    let cached = side === 'left' ? leftStickRect : rightStickRect;
    if (!cached) {
      cached = measureStickRect(zone);
      if (side === 'left') leftStickRect = cached;
      else rightStickRect = cached;
    }
    const { cx, cy, maxR } = cached;

    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    if (side === 'left') {
      if (Math.abs(dx - lastLeftKnobX) >= 0.5 || Math.abs(dy - lastLeftKnobY) >= 0.5) {
        lastLeftKnobX = dx;
        lastLeftKnobY = dy;
        knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
      }
      input.setTouchLeftStick(dx / maxR, dy / maxR);
    } else {
      if (Math.abs(dx - lastRightKnobX) >= 0.5 || Math.abs(dy - lastRightKnobY) >= 0.5) {
        lastRightKnobX = dx;
        lastRightKnobY = dy;
        knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
      }
      input.setTouchRightStick(dx / maxR, dy / maxR, true);
    }
  }

  return { setPortraitLayout, resetTouches, sync };
}
export type TouchControlsUI = ReturnType<typeof createTouchControlsUI>;
