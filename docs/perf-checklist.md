# ElDorado 性能测试 Checklist（CL）

本清单随每次 PR 通过 `npm run test:ci`（`tests/perf.test.mjs`）在免费 GitHub Actions CI 自动执行门禁校验，严禁在 PR 合入前引入性能劣化。

## 一、构建产物体积红线
- [ ] **JS + CSS 总 gzip 体积 `< 240 KB`**（v2.0 发行级重构预算，静态多媒体资产放 `public/assets/` 不占主包，禁止引入重型运行时依赖）。

## 二、像素物理与多星球性能红线
- [ ] **Active Chunk 休眠率**：静态场景下 `32×32` Chunk 休眠率 `≥ 80%`。
- [ ] **快照回档与时间切片**：`Uint8Array.slice()` 初始快照回档 `< 5 ms`，`injectTimeSlice` + 静置 `< 30 ms`。
- [ ] **热路径零 GC**：`cellularGrid.ts`、`samplingGun.ts`、`lighting.ts`、`solarSystem.ts` 禁止每帧创建临时数组/渐变对象。

## 三、太空模式与渲染红线
- [ ] **零 `shadowBlur`**：渲染主循环严禁使用 `ctx.shadowBlur`。
- [ ] **零同步布局重排**：`hud.ts` / `touchControls.ts` 进度条与时间轴游标使用 GPU 合成（`scaleX` / `translate3d`），禁止每帧读写 `getBoundingClientRect` 或无条件重写 `innerHTML`。
- [ ] **轨道解析吞吐**：10,000 次轨道位置计算耗时 `< 200 ms`（CI 宽松安全阈值）。
