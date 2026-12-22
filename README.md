<p align="center"><img src="build/icon.png" width="88" alt="Vektor"></p>

# Vektor

**本地优先的全链路桌面办公与业务运营工作台，支持 Windows 和 macOS。**

围绕「本地文件资产 · 知识循证 · 业务与财务台账 · 行政与用印 · 安全外发」打造一体化桌面中枢——数据默认全部留在本机 SQLite 与离线保险箱中，AI 完全可选、隐私模式一键隔离、每次操作皆可预览与撤销。

**[下载 Windows x64](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-win-x64.zip) · [下载 Mac（Apple 芯片）](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-mac-arm64.zip)** · [核心亮点](#核心亮点) · [能力总览](#工作台功能) · [从源码运行](#从源码运行) · [English](#english)

![Vektor 工作台总览](docs/screenshots/workbench-010.png)

## 核心亮点

- **建筑纸感默认界面 + EVA 主题双擎与中英切换**：采用温润纸白建筑感（Architectural Editorial）默认视觉体系、几何 V 字标识与可切换中英文界面；原有 EVA·深色 / EVA·白色主题独立保留，随时一键切换。
- **批量单据智能识别与多台账匹配队列（Document Intake Queue）**：支持拖入或多选 PDF、OFD、XML 数电票、Word、Excel 与扫描件；本机提取单号、往来单位（支持 CRM 别名识别）、币种与金额，自动检测重报风险，按置信度推荐入账至**业务订单 / 发票档案 / 费用报销草稿 / 用印底单**。
- **往来单位 CRM/SRM 主档与对账单（Counterparty Hub & SOA）**：沉淀客户、供应商与达人开票抬头/税号/银行账户与联系人，支持多别名自动归并、寄样转成交统计、多币种 AR/AP 应收应付及 `0-30 / 31-60 / 61-90 / 90天+` 账龄分析，支持一键生成 **Word（`.docx`）与 Markdown 往来对账单（SOA）**。
- **跨模块业务联动规则引擎（Ops Triggers）**：监听**外贸出货未收尾款**、**寄样发出待催片**、**物料低于安全库存**与**用印未传底单**四类事件，自动生成催款提醒、社媒排期或请购单草稿；支持空跑预览（Dry-Run）、事件幂等去重与一键撤销。
- **零云端可校验安全交付包（Verifiable Delivery Pack）**：文件批量打包外发前自动拦截密钥/凭证文件（`.env` / `.kdbx` / `.key`）并扫描正文敏感字段，剥离本机磁盘路径，生成含 `VERIFY.txt`（SHA-256 与用印核验印迹）与清单一览的防篡改压缩包。
- **外贸单证与印前风控（Foreign-Trade Suite & Pre-Stamp Preflight）**：从销售订单一键生成中英双语 **报价单（Quotation）/ 形式发票（PI）/ 商业发票（CI）/ 装箱单（PL）** `.docx`；软件内支持 PDF 多页盖章与骑缝章，盖章前自动比对合同/订单金额、币种、对方名称与风险条款。
- **文件思维导图 ↔ 知识库闭环与统一运营日历**：支持用逻辑思维导图组织跨文件夹关联文档并导出 Markdown/SVG，与循证知识库条目双向流转；整合到期提醒、社媒排期、发票、周期合规与人事节点为统一日历并支持导出 `.ics`。

![行政台账分组导航与报销入口](docs/screenshots/office-0101.png)

## 快速直达入口

| 想做什么 | 从这里打开（或 `Ctrl/Cmd + K` 搜索） |
| --- | --- |
| 批量拖入单据、匹配订单/发票/报销 | 行政台账 → 业务与财务 → **批量单据队列**，或文件库多选后点「送单据队列」 |
| 管理往来主档、复制开票资料与导出对账单 | 行政台账 → 业务与财务 → **客户/达人往来** → 点击「对账单 SOA」 |
| 配置跨模块自动化与防重复撤销 | **自动规则 → 业务联动（Ops Triggers）** |
| 检查隐私泄露风险并打包安全交付 ZIP | 文件库勾选文件后点「打包外发」，或在设置中运行「敏感信息体检」 |
| 外贸单证制作、订单尾款与客户跟进 | 行政台账 → **销售台账 / 供应商付款** → 生成 Quote / PI / CI / PL |
| 给合同 PDF 盖公章、骑缝章及印前核对 | **工作台 → 软件内盖章**，或文件详情页直达盖章 |
| 用思维导图梳理文件关系、沉淀知识库 | **工作台 → 文件思维导图 / 知识库 / 项目看板** |

<details>
<summary>查看更多界面截图：单据原文核对、考勤月历与办公待办</summary>

![单据按客户分组，右侧核对原文差异](docs/screenshots/review-010.png)

![大小周排班与休息日月历](docs/screenshots/attendance-010.png)

![办公待办按回款逾期、发货跟进、付款签批和发票核对分组](docs/screenshots/agenda-010.png)

</details>

## 工作台功能

| 模块 | 在 Vektor 里能完成什么 |
| --- | --- |
| **文件资产与思维导图** | 索引全盘文档与媒体、全文/OCR 搜索、层级标签、版本组归并、重复文件查重、批量整理与撤销，以及文件思维导图组织与跨分支关联。 |
| **知识库与决策看板** | 循证知识条目（支持多来源原文位置追溯与变更过期检测）、项目看板画布、加权方案对比与思维格栅交叉核对。 |
| **批量单据匹配队列** | 批量解析发票、回单、差旅凭证与合同，自动匹配业务订单、发票档案库、报销单草稿与未回传底单的用印记录。 |
| **往来单位 CRM/SRM** | 维护客户/供应商/达人标准主档与别名折叠，汇总寄样转化、用印、文件、社媒与多币种 AR/AP 账龄，导出 `.docx` / `.md` 对账单。 |
| **业务台账与外贸制单** | 销售/采购台账、分期收付款核销、客户跟进表、Word 购销合同生成，以及 Quote / PI / CI / PL 外贸套件输出。 |
| **报销、备用金与票据** | 差旅/日常备用金管理与冲账、报销审批流、本机多格式发票归档与跨模块发票查重防重报。 |
| **请购、比价与资产** | 行政请购单、多供应商报价对比、到货验收自动补库、资产/物料借还与盘点、工作手机→社媒账号层级映射与按人离职交接清单。 |
| **公章管理与软件内盖章** | 在柜实物用印 / 软件内非破坏性 PDF 放章与骑缝章、印前风控核对、印章口令（scrypt 哈希与防暴破锁定）与防伪验真台账。 |
| **人事花名册、考勤与薪资** | 入转调离清单、30 天签合同与试用期预警、大小周/单双休考勤导入核对、月度实发工资试算与对账。 |
| **安全守护与加密工具** | 离线 KeePass（`.kdbx`）密码箱、零云端安全交付包（含 SHA-256 校验）、敏感信息与换机交接体检、数据库增量自动备份与隐私模式。 |

## 数据安全与隐私边界

- **本地优先**：所有索引库、台账记录、发票副本与密码保险箱均保存在你自己的电脑磁盘中，不依赖云端账户即可完整运行。
- **永不擅自删改原文件**：托管目录以外只读索引；安全交付包、PDF 盖章与发票归档均生成独立副本或剥离路径后的打包文件。
- **隐私模式一键防护**：开启隐私模式后，界面与对应 IPC 自动隐藏人事、薪资、报销、贸易、发票与单据队列等敏感模块，并对往来账户/联系方式进行脱敏掩码。
- **AI 完全可控**：AI 默认关闭；文件归纳、规则引擎、发票/单据正则抽取、对账单生成等核心功能无需任何云端 API 即可本机运转。

## 第一次使用

### 下载整合版

| 平台 | 下载 | 打开方式 |
| --- | --- | --- |
| Windows x64 | [下载 ZIP](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-win-x64.zip) | 完整解压到新目录，运行主程序 `Vektor.exe`（旧版为 `文枢.exe`）。 |
| macOS · Apple 芯片 | [下载 ZIP](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-mac-arm64.zip) | 解压后打开 `Vektor.app`。 |

[版本发布页](https://github.com/xincee/wenshu-bureau/releases) · [SHA-256 校验文件](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/SHA256SUMS.txt)

## 从源码运行

Vektor 基于 Electron、React、TypeScript 与 SQLite（`sql.js`）构建，开发环境推荐使用 Node.js 24 LTS。

```powershell
git clone https://github.com/xincee/wenshu-bureau.git
cd wenshu-bureau
npm ci
npm run typecheck
npm test
npm start
```

常用验证与打包命令：

- `npm run build` — 构建主进程、预加载与渲染层产物到 `dist/`
- `npm test` — 运行 Vitest 单元测试套件
- `npm run e2e:all` — 运行桌面端整合 E2E 验证（含 `smoke`、`admin`、`seal` 等场景）
- `npm run e2e:business` — 验证外贸订单、客户跟进与薪资对账端到端流程
- `npm run dist:win` — 构建并打包便携版 Windows 压缩包

> 源码目录结构：`src/core`（领域引擎与 SQLite 存储）、`src/main`（Electron 主进程与 IPC API）、`src/renderer`（React 工作台界面）。如需桌面整合包配套依赖，请参考 [整合说明](scripts/merge090/README.md)。

## 开源许可

Vektor 源码采用 [MIT 许可证](LICENSE)。第三方组件与字体适用各自的许可证（打包产物随附 `LICENSE` 与 `THIRD-PARTY-LICENSES.txt`）。

---

## English

**Vektor** is a local-first desktop workspace for Windows and Apple Silicon Macs that unifies **file asset management, mind maps, cited knowledge bases, multi-ledger business operations, in-app seal stamping, and verifiable zero-cloud delivery**.

### Highlights

- **Architectural Editorial UI & Bilingual UX**: Paper-inspired default theme with crisp semantic contrast, switchable English/Chinese interface, plus isolated EVA Dark / White modes.
- **Batch Document Intake & Multi-Ledger Matching Queue**: Drop or select PDF, OFD, XML invoices, Office docs, or images; parses counterparties (with CRM alias folding), doc numbers, currencies, and amounts locally; detects duplicate invoices/claims; and commits cleanly to **Trade Orders**, **Invoice Archive**, **Expense Drafts**, or **Seal Usage Receipts**.
- **Counterparty Master Hub (CRM/SRM) & SOA**: Canonical counterparty profiles with alias merging, tax/bank billing copy, sample-to-order tracking, multi-currency AR/AP aging (`Current`, `1-30d`, `31-60d`, `61-90d`, `90d+`), and one-click **Word (`.docx`) / Markdown Statement of Account** exports.
- **Cross-Module Ops Event Rules Engine (Ops Triggers)**: Automate payment follow-up reminders on shipped sales orders, social content schedules on sample dispatches, draft purchase requisitions on low stock, and seal receipt alerts — featuring **Dry-Run preview**, event deduplication, and one-click **Undo**.
- **Zero-Cloud Verifiable Delivery Packs**: Screen batches against secret files (`.env`, `.kdbx`, `.key`) and sensitive text patterns, strip local host paths, and generate tamper-evident `.zip` packages with SHA-256 `VERIFY.txt` and seal verification manifests.
- **Full Operations Suite**: Foreign-trade **Quote / PI / CI / PL** `.docx` generator, non-destructive PDF/split-seal studio with pre-stamp preflight, unified `.ics` operations calendar, procurement comparison, HR checklists, rotating-week attendance & payroll reconciliation, KeePass (`.kdbx`) vault, and one-click Privacy Mode.

### Development

```powershell
git clone https://github.com/xincee/wenshu-bureau.git
cd wenshu-bureau
npm ci
npm run typecheck
npm test
npm start
```

Source code is licensed under the [MIT License](LICENSE). Downloads and releases are available on the [Releases](https://github.com/xincee/wenshu-bureau/releases) page.
