# ElDorado 测试与 PR 门禁流程

1. **PR 自动门禁（免费 CI）**：所有代码与文档改动必须通过独立分支提 PR 到 `main`（严禁直推 `main`）。PR 提交后自动触发 `.github/workflows/pr-check.yml`，执行 `npm run test:ci`（`tsc --noEmit && vite build` + Playwright E2E 回归）。
2. **主程序边界**：主程序仅负责小步开发并提 PR，**严禁在本地跑浏览器 E2E 或多轮回归**。
3. **测试定向补测**：CI 绿灯后，仅针对 CI 无法覆盖的手感、画面抖动、触屏视觉等场景，由测试执行 `gh pr checkout <PR>` 拉取 PR 分支到本地做一次定向补测，通过后放行合入 `main`。
4. **本地一键测试**：`npm test`（或 `npm run test:ci`）。
