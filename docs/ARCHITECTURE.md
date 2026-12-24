# Vektor（文枢）系统架构说明

> **设计原则**：本地优先（Local-First）· 契约驱动 IPC 白名单（Contract-First IPC）· 领域控制器模块化（Domain Controllers）· 类型化领域事件总线（Typed Domain Event Bus）· 隐私模式边界守卫（Privacy-by-Design）

---

## 一、总体分层架构

```mermaid
flowchart TB
  subgraph RENDERER["5. 渲染层（Electron Renderer / React）"]
    UI["工作台与业务页面（src/renderer/*.tsx）"]
    PROJ_MOD["项目画布子模块（src/renderer/projects/）"]
    MM_MOD["思维导图子模块（src/renderer/mindmap/）"]
    FIN_MOD["财务与请购子模块（src/renderer/finance/）"]
    API_CLIENT["强类型 IPC 客户端与格式化工具（src/renderer/api/）"]
    API_FACADE["兼容门面（src/renderer/api.ts）"]
  end

  subgraph SHARED["4. 跨进程共享契约层（Pure Shared Contract）"]
    CONTRACT["IPC_CONTRACT 白名单与隐私策略（src/shared/ipc/contract.ts）"]
  end

  subgraph MAIN["3. 主进程与网关层（Electron Main）"]
    PRELOAD["Preload 守卫（src/main/preload.ts）"]
    ROUTER["IpcRouter + privacyGuardMiddleware（src/main/ipc/router.ts）"]
    FACADE["Api 门面（src/main/api.ts）"]
    CTRL["领域控制器（src/main/controllers/）"]
  end

  subgraph CORE["2. 纯领域内核与事件总线（Pure Domain Core）"]
    BUS["DomainEventBus（src/core/events/domainEvents.ts）"]
    DOM["文件资产 / 导图 / 知识库 / 贸易 / 财务 / 报销 / 人事 / 用印 / 交付包"]
  end

  subgraph STORAGE["1. 本地持久化层（SQLite / sql.js）"]
    SCHEMA["核心 Schema（src/core/db/schema.ts）"]
    STORE["Store 与 .lastgood 故障恢复（src/core/store.ts）"]
  end

  UI --> API_FACADE --> API_CLIENT
  API_CLIENT -. 编译期校验 .-> CONTRACT
  API_CLIENT --> PRELOAD
  PRELOAD -. 运行时白名单 .-> CONTRACT
  PRELOAD --> ROUTER
  ROUTER -. 隐私策略拦截 .-> CONTRACT
  ROUTER --> FACADE --> CTRL
  CTRL --> DOM
  CTRL --> BUS
  BUS --> FACADE
  DOM --> STORE --> SCHEMA
```

---

## 二、跨进程 IPC 白名单与隐私模式守卫

原本 `src/main/main.ts` 通过 `Object.getOwnPropertyNames(Api.prototype)` 黑名单反射暴露 IPC 方法，曾导致 9 个内部方法（`extractIntakeText`、`executePlanObject`、`triggerOpsRules`、`opsSummary`、`platforms`、`vaultFileDefault`、`fileAnalysisInputs`、`aiGather`、`aiBuildMessages`）意外可被渲染层调用。

现已全面升级为 **显式白名单 + 中间件守卫**：

| 组件 | 路径 | 职责 |
| --- | --- | --- |
| **IPC 契约注册表** | [contract.ts](../src/shared/ipc/contract.ts) | 集中声明全部公开 IPC 方法的所属域（`domain`）、读写类型（`query` / `mutation`）与隐私模式策略（`privacy`）。 |
| **Preload 预检** | [preload.ts](../src/main/preload.ts) | 在进入主进程前使用 `isAllowedIpcMethod()` 拒绝任何未登记方法名。 |
| **主进程路由器** | [router.ts](../src/main/ipc/router.ts) | `createIpcRouter(api)` 校验白名单并执行中间件链。 |
| **隐私守卫中间件** | `privacyGuardMiddleware` | 根据 `IPC_CONTRACT[method].privacy` 自动拦截 `block`（抛错）、`empty-array`（返回 `[]`）与 `null`（返回 `null`）。 |
| **强类型客户端** | [client.ts](../src/renderer/api/client.ts) | `call<T>(method: IpcMethodName, ...args)` 为前端提供编译期方法名检查。 |

### 隐私模式（Privacy Mode）边界策略

| 策略 | 适用范围 | 开启隐私模式时的行为 |
| --- | --- | --- |
| `block` | `hrSave/Delete/OffboardingPack`、`expSave/Delete/SetStatus`、`advSave/Delete/Settle`、`tradeSave/Transfer/Void/Return/Request/Attach`、`invoiceImport/Delete/Correct`、`intakePickAndEnqueue/Update/Commit*`、`vaultOpen/Create/Get/Reveal/Save/Delete`、`attendanceMonth/payrollSaveCsv` | 在路由器入口直接拒绝并提示「隐私模式下不开放……」。 |
| `empty-array` | `hrList`、`hrChecklists`、`expList`、`advList`、`tradeList`、`tradeCases`、`intakeList`、`vaultList`、`vaultForFile` | 不触碰敏感表，直接返回 `[]`。 |
| `null` | `expGet`、`tradeLink` | 不触碰敏感表，直接返回 `null`。 |
| `allow`（控制器内脱敏） | `hrSummary`、`expSummary`、`invoiceList`、`officeTasks`、`counterpartyList`、`counterpartyBillingText`、`counterpartySoaPreview`、`kbList`、`kbAsk`、`kbAiAnswer`、`kbQuick` | 由控制器返回全零摘要、空清单、掩码后的银行账号/电话，或强制叠加 `excludePersonal: true`。 |

---

## 三、领域控制器层（`src/main/controllers/`）

`src/main/api.ts` 已从 4,313 行单文件瘦身为 2,656 行的门面协调器，业务实现按领域拆分为 **8 个独立控制器**，通过 `ControllerContext` 端口注入依赖（控制器严禁值导入 `../api`）：

| 控制器 | 职责范围 |
| --- | --- |
| [context.ts](../src/main/controllers/context.ts) | `ControllerContext` 端口定义、`saveCsvDialog`、`externalInboxDir`、`sameFsPath`、`allowAutomatedTarget`。 |
| [hrCommitmentsController.ts](../src/main/controllers/hrCommitmentsController.ts) | 员工花名册、入转调离清单、离职交接包、周期合规与车辆台账。 |
| [financeIntakeController.ts](../src/main/controllers/financeIntakeController.ts) | 费用报销、备用金冲账、行政请购比价、发票档案、批量单据匹配队列（私有 `extractIntakeText` 不挂在 `Api`）、往来单位 CRM/SRM 主档与 SOA 对账单。 |
| [tradeOfficeController.ts](../src/main/controllers/tradeOfficeController.ts) | 贸易订单、外贸单证、办公合同/技能/待办、考勤月历与薪资表、行政表单。 |
| [adminSealController.ts](../src/main/controllers/adminSealController.ts) | 行政物料借还补货、用印台账、软件内 PDF 盖章与印前风控、验真、工作手机与社媒账号矩阵、寄样追踪、按人离职交接。 |
| [mindmapOpsController.ts](../src/main/controllers/mindmapOpsController.ts) | 文件思维导图（含归档计划缓存）、跨模块业务联动规则引擎（Ops Triggers）、统一运营日历（`.ics`）、零云端安全交付包、隐私体检与换机清单。 |
| [vaultController.ts](../src/main/controllers/vaultController.ts) | KeePass (`.kdbx`) 密码保险箱操作、定时剪贴板清理与私有默认路径解析（`vaultFileDefault` 不挂在 `Api`）。 |
| [knowledgeController.ts](../src/main/controllers/knowledgeController.ts) | 循证知识库、AI 起草/比对/问答（隐私模式下强制 `excludePersonal`）、岗位手册导出与画布↔知识库桥接（私有 `draftFiles` 不挂在 `Api`）。 |
| [projectsController.ts](../src/main/controllers/projectsController.ts) | 项目与看板 CRUD、决策评审与匿名评分表导入导出、项目对外分享副本/Word 导出及每项目模板与限额规则。 |

---

## 四、类型化领域事件总线（`DomainEventBus`）

[domainEvents.ts](../src/core/events/domainEvents.ts) 提供轻量的同步订阅与错误隔离机制，将主业务写入与跨模块副作用解耦：

- `ops.triggers_requested`：由 `tradeSave`、`adminCheckoutItem`、`adminAdjustItem`、`adminRecordSeal`、`adminUpdateSample`、`intakeCommit*` 发布，触发 `MindmapOpsController.triggerOpsRules()`；
- `ledger.mutated`：由人事、报销、备用金、请购、发票、单据队列、贸易、用印、规则等写入操作发布，统一驱动系统托盘角标刷新；
- `index.changed`：索引变更事件统一转发至渲染进程；
- `privacy.toggled`：隐私模式切换事件通知下游监听者。

所有订阅回调均在 `try/catch` 中隔离执行，保证次级联动异常绝不回滚主业务账务操作。

---

## 五、SQLite Schema 与客户端模块化

- [schema.ts](../src/core/db/schema.ts)：集中声明 `SCHEMA_VERSION = 4` 以及核心表结构（`SCHEMA`、`SCHEMA_V2`、`SCHEMA_V4`、`SCHEMA_PROJECTS`、`SCHEMA_ADMIN`），由 [store.ts](../src/core/store.ts) 导入并 re-export `SCHEMA_VERSION`，使 `store.ts` 聚焦于连接管理、`.lastgood` 恢复、事务和查询。
- [client.ts](../src/renderer/api/client.ts) & [formatters.ts](../src/renderer/api/formatters.ts)：拆分渲染层强类型 `call` 与 URL/尺寸/日期/时长格式化工具，由 [api.ts](../src/renderer/api.ts) 统一 re-export，保持现有页面零改动兼容。

---

## 六、渲染层大视图模块化（`projects/`、`mindmap/`、`finance/`）

为降低核心工作台视图的维护负担并提升纯逻辑可测性，四大单体组件已拆解为职责清晰的子模块，同时保留原有顶层导出签名与 `data-testid` 100% 兼容：

### `src/renderer/mindmap/`（原 `MindMapView.tsx`：2,452 → 1,872 行）

| 模块 | 职责 |
| --- | --- |
| [layout.ts](../src/renderer/mindmap/layout.ts) | 布局常量（`NODE_W`、`H_GAP`、`V_GAP`、`MM_DRAG_*`）、相对路径显示、XML 转义/截断、节点图标判定、分支相对路径构建及 `computeTreeLayout` 树形排版算法。 |
| [MindMapModals.tsx](../src/renderer/mindmap/MindMapModals.tsx) | `FileAttachModal`、`LinkModal`、`AutoGenerateModal`、`OrganizePreviewModal` 四个交互弹窗。 |

### `src/renderer/projects/`（原 `Projects.tsx`：3,783 → 2,881 行）

| 模块 | 职责 |
| --- | --- |
| [boardGeometry.ts](../src/renderer/projects/boardGeometry.ts) | `BoardKb`/`Snap`/`Tool` 类型、色板常量、`bendThread`、`newId`、`clone`、`center`、`edgePoint`、`synthPath`、`bbox`、`fieldText` 等纯函数工具。 |
| [BoardItemView.tsx](../src/renderer/projects/BoardItemView.tsx) | `CardSummary` 与 `BoardItemView` 画布卡片渲染器（含衍生洞察卡、线索证据卡、比对卡、订单决策卡与核查卡）。 |
| [ProjectDrawers.tsx](../src/renderer/projects/ProjectDrawers.tsx) | `QuoteList`、`LibraryDrawer`、`KnowledgeDrawer`、`ProjectFiles` 辅助抽屉与文件清单视图。 |
| [boardSnapshot.ts](../src/renderer/projects/boardSnapshot.ts) | `renderSnapshot` 与 `renderSnapshotFor` 2D Canvas 快照导出引擎。 |

### `src/renderer/finance/`（原 `ExpenseDesk.tsx`：2,204 → 1,208 行；`ProcurementDesk.tsx`：1,829 → 764 行）

| 模块 | 职责 |
| --- | --- |
| [money.ts](../src/renderer/finance/money.ts) | 跨模块共享金额与日期纯函数：`currencySym`、`fmtMoney`、`fmtCurrencyKpi`、`fmtBreakdownTotals`、`centsToYuanInput`、`parseYuanToCents`、`parseUnitPriceHintCents`、`addDaysYmd`、`daysDiff`、`daysUntil`。 |
| [expense/helpers.ts](../src/renderer/finance/expense/helpers.ts) | 报销/备用金状态枚举、草稿类型、`EMPTY_SUMMARY`、`normalizeInvoiceNo`、`emptyItemRow` 及状态徽标样式映射。 |
| [expense/ExpenseModals.tsx](../src/renderer/finance/expense/ExpenseModals.tsx) | `ExpenseEditorModal` 与 `AdvanceEditorModal` 报销/备用金编辑弹窗。 |
| [procurement/helpers.ts](../src/renderer/finance/procurement/helpers.ts) | 请购单状态枚举、草稿类型、`EMPTY_SUMMARY`、`makeBlankRow`、`draftFromPrefill`、`draftFromExisting` 及状态徽标映射。 |
| [procurement/ProcurementModals.tsx](../src/renderer/finance/procurement/ProcurementModals.tsx) | `RequisitionModal`、`QuoteModal`、`ApproveModal`、`OrderModal`、`ReceiveModal` 五个请购流程弹窗。 |

对应纯逻辑单元测试见 [renderer-layout.test.ts](../test/renderer-layout.test.ts) 与 [finance-helpers.test.ts](../test/finance-helpers.test.ts)。

---

## 七、自动化架构守卫（`npm run check:arch`）

运行 [check-arch.mjs](../scripts/check-arch.mjs) 校验 5 条依赖红线：

1. **核心层纯净度（`src/core/**`）**：严禁导入 `electron`、`react`、`react-dom`、`../main/`、`../renderer/`。
2. **共享契约层纯净度（`src/shared/**`）**：严禁导入 `electron`、`react`、`node:*`、`../main/`、`../renderer/`。
3. **渲染层隔离边界（`src/renderer/**`）**：严禁值导入 `electron`、`node:*`、`fs`、`path`、`../main/`、`../core/store`（允许 `import type` 与浏览器安全共享模块）。
4. **IPC 契约三端双向一致性**：
   - `src/renderer/` 与 `src/ocr/` 调用的每个方法必须已注册于 `IPC_CONTRACT`；
   - `IPC_CONTRACT` 注册的每个方法必须在 `src/main/api.ts` 的 `Api` 类上存在对应公有方法（不得为 `private`）。
5. **控制器隔离边界（`src/main/controllers/**`）**：严禁值导入 `../api`、`../main`、`../../renderer/`（仅允许 `import type`），确保控制器只通过 `ControllerContext` 与 `src/core/` 协作。
