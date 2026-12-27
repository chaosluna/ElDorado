import { assets, PropIconId } from '../assets/assetManager';
import type { ShipLog } from '../core/shipLog';
import type { QualityTier } from '../core/types';
import { mkEl } from './hud';

const DUST_COUNT = 26;
const TITLE_PLANETS: ReadonlyArray<readonly [PropIconId, string, string]> = [
  ['planet_homeworld', '壁炉星', 'p-hw'],
  ['planet_hourglass', '沙漏星', 'p-hg'],
  ['planet_comet', '冰彗星', 'p-cm'],
  ['planet_hollow', '碎空星', 'p-hl'],
];

export interface TitleScreenCallbacks {
  onStartNew: () => void;
  onContinue: () => void;
  onRestartConfirmed: () => void;
  onOpenSettings: () => void;
  onFirstInteraction: () => void;
}

export function createTitleScreen(container: HTMLElement, log: ShipLog, cb: TitleScreenCallbacks) {
  let visible = false;
  let fadingOut = false;
  let armedRestart = false;
  let elapsed = 0;
  let quality: QualityTier = 'high';
  let reducedMotion = false;
  let ptrTargetX = 0;
  let ptrTargetY = 0;
  let ptrX = 0;
  let ptrY = 0;
  let focusIdx = 0;
  let fadeTimer: number | null = null;

  const dustX = new Float32Array(DUST_COUNT);
  const dustY = new Float32Array(DUST_COUNT);
  const dustVy = new Float32Array(DUST_COUNT);
  const dustSize = new Float32Array(DUST_COUNT);
  const dustPhase = new Float32Array(DUST_COUNT);
  const dustWarm = new Uint8Array(DUST_COUNT);
  let seed = 4271;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < DUST_COUNT; i++) {
    dustX[i] = rnd();
    dustY[i] = rnd();
    dustVy[i] = 0.014 + rnd() * 0.028;
    dustSize[i] = rnd() > 0.65 ? 2.4 : 1.5;
    dustPhase[i] = rnd() * Math.PI * 2;
    dustWarm[i] = rnd() > 0.32 ? 1 : 0;
  }

  const root = mkEl('div', 'title-screen');
  const bgWrap = mkEl('div', 'title-bg-wrap');
  const bgImg = document.createElement('img');
  bgImg.className = 'title-bg-img';
  bgImg.alt = '';
  bgImg.decoding = 'async';
  bgImg.src = assets.getTitleArtUrl();
  bgImg.onerror = () => { bgImg.style.display = 'none'; };
  bgWrap.append(bgImg);

  const dustCanvas = document.createElement('canvas');
  dustCanvas.className = 'title-dust-canvas';
  const dustCtx = dustCanvas.getContext('2d');

  const vignette = mkEl('div', 'title-vignette');
  const content = mkEl('div', 'title-content');

  const brand = mkEl('div', 'title-brand');
  const planetOrbit = mkEl('div', 'title-planets');
  const planetImgMap = new Map<PropIconId, HTMLImageElement>();
  for (const [id, label, cls] of TITLE_PLANETS) {
    const orb = mkEl('div', `title-planet-orb ${cls}`, undefined, label);
    const img = document.createElement('img');
    img.src = assets.getPropIconUrl(id);
    img.alt = label;
    img.decoding = 'async';
    img.onerror = () => { orb.style.display = 'none'; };
    orb.append(img);
    planetOrbit.append(orb);
    planetImgMap.set(id, img);
  }

  const emblemRow = mkEl('div', 'title-emblem-row');
  emblemRow.append(mkEl('span', 'title-emblem-line'), mkEl('span', 'title-emblem-tag', 'ASTROLABE · SOLAR LOOP'), mkEl('span', 'title-emblem-line'));
  const titleH1 = document.createElement('h1');
  titleH1.className = 'title-logo';
  titleH1.textContent = 'ElDorado';
  const subEl = mkEl('div', 'title-subtitle', '恒星回响 · 2.5D 像素物理时间循环');
  const progressMeta = mkEl('div', 'title-save-meta');
  brand.append(planetOrbit, emblemRow, titleH1, subEl, progressMeta);

  const menu = mkEl('div', 'title-menu');
  const primaryBtn = mkEl('button', 'title-btn primary');
  const restartBtn = mkEl('button', 'title-btn secondary');
  const settingsBtn = mkEl('button', 'title-btn tertiary', '⚙ 音画设置');
  const hintFoot = mkEl('div', 'title-hint-foot', 'A/D 横移 · W/S 纵深切面 · Space 跳跃喷气 · Tab 星图日志');

  menu.append(primaryBtn, restartBtn, settingsBtn);
  content.append(brand, menu, hintFoot);
  root.append(bgWrap, dustCanvas, vignette, content);
  container.append(root);

  const getMenuButtons = (): HTMLButtonElement[] => {
    const list: HTMLButtonElement[] = [primaryBtn];
    if (restartBtn.style.display !== 'none') list.push(restartBtn);
    list.push(settingsBtn);
    return list;
  };

  function syncFocus(): void {
    const btns = getMenuButtons();
    focusIdx = ((focusIdx % btns.length) + btns.length) % btns.length;
    btns.forEach((b, i) => b.classList.toggle('focused', i === focusIdx));
  }

  function hasExistingSave(): boolean {
    return log.loopCount > 1 || log.getDiscoveredCount() > 1 || log.hasLinkedStatue || log.shipUnlocked || log.coreSealCount > 0;
  }

  function refreshMenuState(): void {
    const hasSave = hasExistingSave();
    armedRestart = false;
    if (hasSave) {
      primaryBtn.innerHTML = `<span class="title-btn-main">✦ 继续旅程</span><span class="title-btn-sub">循环 #${log.loopCount} · 日志 ${log.getDiscoveredCount()}/${log.getTotalCount()} · 圣印 ${log.coreSealCount}/4</span>`;
      restartBtn.style.display = 'flex';
      restartBtn.classList.remove('armed');
      restartBtn.innerHTML = '<span class="title-btn-main">↺ 重新开始</span><span class="title-btn-sub">清空进度，从初醒篝火启程</span>';
      const freqCount = log.getFrequencies().filter((f) => f.unlocked).length;
      progressMeta.textContent = `已记录线索 ${log.getDiscoveredCount()}/${log.getTotalCount()} · 共鸣频率 ${freqCount}/4`;
      progressMeta.style.display = 'block';
    } else {
      primaryBtn.innerHTML = '<span class="title-btn-main">✦ 开始探索</span><span class="title-btn-sub">壁炉星营地 · 踏入星系时间循环</span>';
      restartBtn.style.display = 'none';
      progressMeta.style.display = 'none';
    }
    const hollowImg = planetImgMap.get('planet_hollow');
    if (hollowImg) {
      const knowsHollow = log.has('orbit_hollow') || log.has('hollow_surface') || log.has('hollow_freq') || log.has('hollow_debris');
      hollowImg.classList.toggle('undiscovered', !knowsHollow);
    }
    focusIdx = 0;
    syncFocus();
  }

  function resizeDustCanvas(): void {
    const vw = Math.max(320, window.visualViewport?.width ?? window.innerWidth);
    const vh = Math.max(180, window.visualViewport?.height ?? window.innerHeight);
    const w = Math.min(960, Math.round(vw * 0.75));
    const h = Math.min(540, Math.round(vh * 0.75));
    if (dustCanvas.width !== w || dustCanvas.height !== h) {
      dustCanvas.width = w;
      dustCanvas.height = h;
    }
  }

  function launchWithFade(action: () => void): void {
    if (!visible || fadingOut) return;
    fadingOut = true;
    cb.onFirstInteraction();
    root.classList.add('fading');
    const delayMs = reducedMotion ? 200 : 450;
    action();
    if (fadeTimer !== null) window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => {
      fadeTimer = null;
      visible = false;
      fadingOut = false;
      root.classList.remove('visible', 'fading');
    }, delayMs);
  }

  primaryBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const hasSave = hasExistingSave();
    launchWithFade(hasSave ? cb.onContinue : cb.onStartNew);
  });

  restartBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cb.onFirstInteraction();
    if (!armedRestart) {
      armedRestart = true;
      restartBtn.classList.add('armed');
      restartBtn.innerHTML = '<span class="title-btn-main">⚠ 再次点击确认重新开始</span><span class="title-btn-sub">将清空日志与永久强化（保留音画设置）</span>';
      return;
    }
    launchWithFade(cb.onRestartConfirmed);
  });

  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cb.onFirstInteraction();
    cb.onOpenSettings();
  });

  root.addEventListener('pointerdown', () => {
    if (visible && !fadingOut) cb.onFirstInteraction();
  }, { passive: true });

  root.addEventListener('pointermove', (e) => {
    if (!visible || reducedMotion || e.pointerType !== 'mouse') return;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    ptrTargetX = ((e.clientX / vw) - 0.5) * 2;
    ptrTargetY = ((e.clientY / vh) - 0.5) * 2;
  }, { passive: true });

  function show(): void {
    if (fadeTimer !== null) { window.clearTimeout(fadeTimer); fadeTimer = null; }
    visible = true;
    fadingOut = false;
    refreshMenuState();
    resizeDustCanvas();
    root.classList.remove('fading');
    root.classList.add('visible');
  }

  function hideImmediate(): void {
    if (fadeTimer !== null) { window.clearTimeout(fadeTimer); fadeTimer = null; }
    visible = false;
    fadingOut = false;
    root.classList.remove('visible', 'fading');
  }

  function handleKeyDown(e: KeyboardEvent): boolean {
    if (!visible || fadingOut) return false;
    cb.onFirstInteraction();
    const btns = getMenuButtons();
    if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      focusIdx = (focusIdx + 1) % btns.length;
      syncFocus();
      return true;
    }
    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      focusIdx = (focusIdx - 1 + btns.length) % btns.length;
      syncFocus();
      return true;
    }
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      btns[focusIdx]?.click();
      return true;
    }
    return false;
  }

  function tick(dt: number): void {
    if (!visible) return;
    elapsed += dt;

    if (!reducedMotion) {
      const k = 1 - Math.exp(-3.5 * dt);
      ptrX += (ptrTargetX - ptrX) * k;
      ptrY += (ptrTargetY - ptrY) * k;
      const dx = (-ptrX * 10 + Math.sin(elapsed * 0.35) * 4.5).toFixed(2);
      const dy = (-ptrY * 7 + Math.cos(elapsed * 0.28) * 3.2).toFixed(2);
      bgImg.style.transform = `translate3d(${dx}px,${dy}px,0) scale(1.06)`;
    } else {
      bgImg.style.transform = 'scale(1.02)';
    }

    if (!dustCtx) return;
    const w = dustCanvas.width, h = dustCanvas.height;
    dustCtx.clearRect(0, 0, w, h);
    if (reducedMotion) return;
    const count = quality === 'eco' ? 12 : quality === 'medium' ? 18 : DUST_COUNT;
    for (let i = 0; i < count; i++) {
      dustY[i] -= dustVy[i] * dt;
      if (dustY[i] < -0.04) {
        dustY[i] = 1.04;
        dustX[i] = (dustX[i] + 0.37) % 1;
      }
      const px = (dustX[i] * w) + Math.sin(elapsed * 0.9 + dustPhase[i]) * 14;
      const py = dustY[i] * h;
      const alpha = (0.28 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * 2.1 + dustPhase[i]))) * Math.min(1, dustY[i] * 3.5) * Math.min(1, (1 - dustY[i]) * 4);
      if (alpha <= 0.02) continue;
      dustCtx.fillStyle = dustWarm[i]
        ? `rgba(255,214,132,${alpha.toFixed(3)})`
        : `rgba(148,236,255,${(alpha * 0.85).toFixed(3)})`;
      const s = dustSize[i];
      dustCtx.fillRect(px, py, s, s);
    }
  }

  return {
    get isVisible() { return visible; },
    show,
    hideImmediate,
    refreshMenuState,
    resize: resizeDustCanvas,
    setRenderPrefs(nextQuality: QualityTier, nextReducedMotion: boolean) {
      quality = nextQuality;
      reducedMotion = nextReducedMotion;
    },
    handleKeyDown,
    tick,
  };
}
export type TitleScreenUI = ReturnType<typeof createTitleScreen>;
