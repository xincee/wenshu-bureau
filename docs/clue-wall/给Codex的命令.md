# 怎么给 Codex 下命令（线索墙）

## 先准备一次（只做一次）

1. 在文枢 Bureau 仓库里建一个文件夹 `docs/clue-wall/`，放进去：
   - `给Codex-线索墙实现说明.md`（开发说明，Codex 每次都按它做）
   - `board.html`、`detail.html`、`fonts/`、`out/board.png`（效果图，给它看样子）
2. 提交一次（commit），让 Codex 能在仓库里看到这些文件。
3. 在 Codex 里打开这个仓库，新建一个分支再开工，例如 `feature/clue-wall`。

> 原则：**一次只让它做一期**，做完你看过截图、试过没问题，再发下一期的命令。一次全丢给它，改动太大，出了问题很难查。

---

## 第一期：换皮（复制下面整段发给 Codex）

```
请先完整阅读 docs/clue-wall/给Codex-线索墙实现说明.md，并用浏览器思路看一下 docs/clue-wall/board.html 和 detail.html 的样子。

本次只做说明里的「第一期：线索墙外观」，不要做第二期及以后的任何功能。

要求：
1. 先读 src/renderer/Projects.tsx（BoardCanvas）、src/core/projects.ts、src/core/store.ts，告诉我你打算改哪些文件、怎么改，然后再动手。
2. 严格遵守说明第 1 节「必须守住的规矩」和第 4 节「不要做的事」。
3. 标准画布必须完全不受影响；老项目切到线索墙再切回，卡片位置、连线、颜色不变，并写测试证明。
4. 完成后运行 npm run typecheck、npm test、npm run e2e，把结果贴给我；附线索墙截图。
5. 版本号改为 v0.5.0，写一段中文更新说明（附英文）。
```

## 第二期：AI 自动识别、分类、连线

```
继续按 docs/clue-wall/给Codex-线索墙实现说明.md，本次只做「第二期：AI 自动识别文档、自动分类、自动连线」。

要求：
1. AI 一律走现有 src/core/ai.ts 的 chat()，支持本机模型和云端 OpenAI 兼容 API（用户自己的 Key），不要新写 AI 客户端。
2. 先读 src/core/fileai.ts、src/core/boardai.ts（尤其 discoverBoardConnections、analyzePairRelation）、src/core/kbsearch.ts，说明你复用哪些、新增哪些，再动手。
3. 每条线索、每根线都必须带原文出处；在原文里找不到的 AI 结果一律丢弃。
4. AI 画的线默认是「待确认」黄色点线；冲突线永远要人确认；用户改过的卡 AI 不再改。
5. 在 test/fixtures 加一套小样例（报价单、合同草稿、质检报告、投诉邮件），用假的 chatFn 写测试，覆盖说明里列的 4 种情况。
6. 完成后运行 typecheck / test / e2e，贴结果；附截图：丢文件上墙后自动出卡、自动连线、点开一根冲突线。
7. 版本号 v0.5.1，写更新说明。
```

## 第三期：决策打分 + 冲突弹窗 + 推理板

```
继续按 docs/clue-wall/给Codex-线索墙实现说明.md，本次只做「第三期：决策数据 + 冲突线弹窗 + 推理板」。

要求：
1. 诊断逻辑全部写成 src/core/decision.ts 里的纯函数，test/decision.test.ts 全覆盖（加权总分、底线否决、盲投对撞、翻盘点、凭感觉占比、未处理冲突、前提报警）。
2. 冲突线弹窗照 docs/clue-wall/detail.html 做：两边原文高亮、AI 建议框、确认/转待查/驳回三个按钮，驳回必须写原因。
3. 新加的数据库列用 store.ts 的 addColumn，补迁移测试，老库能自动升级。
4. 写一条测试保证 AI 相关代码不能修改打分。
5. 完成后跑 typecheck / test / e2e，贴结果和截图。版本号 v0.5.2，写更新说明。
```

## 第四期：结案、复盘、前提报警

```
继续按 docs/clue-wall/给Codex-线索墙实现说明.md，本次只做「第四期：结案、复盘、前提报警」。

要求：
1. 结案用 src/core/exportDocx.ts 生成决策记录 Word，内容按说明列的项目；结案后画布只读。
2. 执行事项和复盘日接 src/core/reminders.ts 提醒。
3. 前提过期或出处文件变了，案卷卡贴「前提变了」并提醒；已结案可「重新立案」（复制新画布，旧的保留）。
4. 完成后跑 typecheck / test / e2e，贴结果和截图。版本号 v0.5.3，写更新说明。
```

---

## 每期做完，再发这段让它自查

```
请对照 docs/clue-wall/给Codex-线索墙实现说明.md 本期的「验收」逐条自查，每条写：通过 / 没通过 / 原因。
再检查：有没有改动标准画布的行为、有没有把 API Key 写进数据库或日志、有没有会修改或删除用户原文件的代码。
列出本次改动的全部文件。
```

## 出问题时怎么说

- 样子不对：截图发给它，说「对照 docs/clue-wall/board.html 的 XX 部分，这里不一样：……」
- 功能不对：说清楚「我做了什么 → 看到什么 → 应该是什么」。
- 改坏了别的地方：说「只修这个问题，不要动别的文件，改完重新跑全部测试」。
