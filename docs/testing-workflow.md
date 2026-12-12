# ElDorado 测试与 PR 门禁流程

1. **PR 自动门禁（免费 CI）**：所有代码与文档改动必须通过独立分支提 PR 到 `main`（严禁直推 `main`）。PR 提交后自动触发 `.github/workflows/pr-check.yml`，执行 `npm run test:ci`（`tsc --noEmit && vite build` + `node --test` 纯逻辑单元测试）。
2. **测试职责边界**：测试仅负责**纯逻辑/单元测试与构建门禁**，不进行浏览器截图游玩测试。
3. **主程序边界**：主程序仅负责小步开发并提 PR，**严禁在本地跑浏览器 E2E 或多轮回归**。
4. **本地一键测试**：`npm test`（或 `npm run test:ci`）。
