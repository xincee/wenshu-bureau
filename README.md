<p align="center"><img src="build/icon.png" width="88" alt="文枢应用图标"></p>

# 文枢 · Bureau

**本地优先的 Windows 办公工作台。** 整理文件、跟进订单、生成合同、归档票据，也能把需要讨论的方案和依据放到决策画布上。

[下载 Windows x64 版](https://github.com/xincee/wenshu-bureau/releases/latest) · [版本记录](https://github.com/xincee/wenshu-bureau/releases) · [问题反馈](https://github.com/xincee/wenshu-bureau/issues) · [English](#english)

![文枢销售跟单看板，示例订单按待确认、生产跟进、待发货和已出货分栏](docs/screenshots/sales-board.png)

## 可以用来做什么

| 工作 | 在文枢里怎么做 |
| --- | --- |
| **跟单与合同** | 在看板上拖动卡片更新进度，切到表格核对明细。从销售或供应商付款台账选一笔记录，直接生成可编辑的 Word 合同。公司抬头、客户或供应商、产品及金额自动带入，历史版本可从原单找回。 |
| **制表、签批与票据归档** | 用公司抬头和 Logo 生成 Word、Excel 表单，可登记签批。拖入多张发票后，本机识别、命名、去重并归档，资料不全的留待核对。 |
| **整理文件与知识库** | 给文件夹建索引、搜索原文，或在托管目录预览批量改名与移动。整理操作支持撤销，知识条目可追溯到原文。 |
| **决策与复盘** | 把方案、证据和假设放进画布，按标准加权评分，查看底线、评分依据与优先验证的假设，再记录结案理由和复盘结果。 |

例如，收到一笔订单后，可以在看板上跟进生产，从原单生成合同，再归档发票和登记回款。打开「办公待办」就能查看哪些单该发货、哪些回款逾期、哪些付款申请等着签字。

<details>
<summary>查看办公待办界面（演示数据）</summary>

![办公待办按回款逾期、发货跟进、付款签批和发票核对分组](docs/screenshots/office-agenda.png)

</details>

## 快速开始

1. 在 [GitHub Releases](https://github.com/xincee/wenshu-bureau/releases/latest) 下载最新的 Windows x64 ZIP。
2. 完整解压到本机文件夹，运行 `文枢.exe`。
3. 要跟单、做合同或归档发票，可直接打开「行政台账」。要整理现有资料，可以先用只读模式添加文件夹。

AI 默认关闭。文件整理、台账、制表、发票识别和规则化决策分析都可在本机运行。需要文字抽取或辅助分析时，可在「设置 → AI 模型」接入本机模型或兼容接口。使用远程接口时，参与该次 AI 处理的内容会发给你配置的服务。

## 从源码运行

文枢基于 Electron、React、TypeScript 和 SQLite。Windows 开发环境可使用 Node.js 24 LTS。

```powershell
git clone https://github.com/xincee/wenshu-bureau.git
cd wenshu-bureau
npm ci
npm test
npm start
```

应用核心逻辑位于 `src/core`，Electron 主进程位于 `src/main`，界面位于 `src/renderer`。

## 开源许可

文枢源码采用 [MIT 许可证](LICENSE)。第三方组件与字体适用各自的许可证。Windows 包包含 `LICENSE` 和 `THIRD-PARTY-LICENSES.txt`。

## English

WenShu Bureau is a local-first Windows desktop app for organizing files, tracking sales orders, generating editable Word contracts, archiving invoices, and reviewing evidence-backed decisions. The sales board supports drag-and-drop, and purchase and sales ledgers can generate contracts using the original record. AI is optional and supports local or compatible remote model endpoints.

Download the Windows x64 ZIP from [Releases](https://github.com/xincee/wenshu-bureau/releases/latest), extract the entire archive, and run `文枢.exe`. Source code is available under the [MIT License](LICENSE).
