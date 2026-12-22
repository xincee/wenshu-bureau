<p align="center"><img src="build/icon.png" width="88" alt="Vektor"></p>

# Vektor

**本地优先的智能办公工作台，支持 Windows 和 macOS。** 从一条客户消息开始，把订单、合同、发货和回款串起来。业务、跟单和财务可以围绕同一笔订单核对进度，减少重复录入。

**[下载 Windows x64](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-win-x64.zip) · [下载 Mac（Apple 芯片）](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-mac-arm64.zip)** · [上手指南](#第一次使用) · [版本记录](https://github.com/xincee/wenshu-bureau/releases) · [问题反馈](https://github.com/xincee/wenshu-bureau/issues) · [English](#english)

![Vektor 工作台，左侧五个入口，右侧可查找功能、拖入单据或粘贴订单](docs/screenshots/workbench-010.png)

## 新版入口在哪

工作台「优先处理」会显示需要跟进的预警。搜索「发票」可直达发票档案，搜索「收件箱」可直接打开文件收件箱。行政台账保留 15 个子页，先选办公、业务与财务、人事与交接或资产与采购，再选具体事项。

![行政台账分组导航与报销入口](docs/screenshots/office-0101.png)


| 想做什么 | 从这里打开 |
| --- | --- |
| 登记订单、联系客户 | 业务管理 → 销售订单或客户跟进 |
| 找文件、查看导入内容 | 文件中心 → 全部文件、收件箱或文件夹 |
| 核对工资、报销、比价 | 工作台右上方输入「工资」「报销」或「比价」 |
| 找依据、比较方案 | 项目看板 → 打开项目。侧栏直接显示最多三个项目，其余可展开查看 |
| 看统计、查记录 | 数据总览查看统计。更多工具中可查知识库、工作日志和整理记录 |

<details>
<summary>查看单据核对和考勤月历（演练数据）</summary>

![单据按客户分组，右侧核对原文差异](docs/screenshots/review-010.png)

![大小周排班与休息日月历](docs/screenshots/attendance-010.png)

</details>

## 从接单到回款

1. **收到消息，先记下来。** 把客户的聊天内容粘贴到「快速记单」，或把报价单、订单表拖进「单据自动归纳」。资料不齐就点「先收下」，补齐后再预览建单。
2. **核对差异，确认后入账。** 检查型号、数量、单价、首付款和运费。遇到已有订单，先看新单据和原记录哪里不同。发货或收款后，用运单号或流水号核对实际登记。
3. **每天先看「近期要处理」。** 从临近交期、到期未收和客户跟进提醒进入对应记录，查看下一步该做什么。

## 在决策看板上比较方案

把报价、合同或项目资料放进看板，选择普通分析提取要点，或用「思维格栅」从多个角度交叉分析。

例如，供应商 A 报价低，供应商 B 交付快。按住 **Shift** 选中 2 至 5 张方案卡，点「对比方案」，调整价格和交期的权重，看看什么条件会改变选择。再用「思维格栅找反例」回看原文，标出还要核实的假设。

正式决定由你确认。记录选择理由、跟进人和复盘日期后，工作台会提醒你核对实际结果。关键依据变化时，已跟进的决定也会提醒复查。

## 工作台功能

| 工作 | 在 Vektor 里怎么做 |
| --- | --- |
| **业务台账** | 在工作台直接记录自己的订单编号、客户采购单号、产品型号、价格和运费。按成交或发货月份、业务员和回款状态筛选，导出 Excel。 |
| **客户跟进表** | 成交前独立记录沟通和下一步，成交后关联订单。查看今日、逾期和历史跟进，点单号回查订单。 |
| **员工花名册** | 跟进入职、转正、调岗和离职交接。在「人事考勤」打开「同步花名册与工资条」，把在职员工带入当月考勤。 |
| **报销与备用金** | 登记差旅借款和费用报销，核查重复发票，冲抵已借的备用金。 |
| **请购与比价** | 从请购单收集多家供应商报价，记录选定报价，跟踪到货验收和入库。 |
| **周期与车辆台账** | 集中查看房租、车检、保险和证照到期日，办完后顺延到下一期。 |
| **人事考勤** | 在工作台「行政与运营」管理大小周、固定单双休和逐日排班。导入表格后按员工核实缺卡、假别和打卡冲突。 |
| **财务薪资** | 按月试算固定工资、计件、绩效、提成及五险一金。筛出待复核人员，直接进入相应考勤日期，再返回工资表对账。 |
| **跟单与合同** | 在看板上拖动卡片更新进度，切到表格核对明细。从销售或供应商付款台账选一笔记录，直接生成可编辑的 Word 合同。公司抬头、客户或供应商、产品及金额自动带入，历史版本可从原单找回。 |
| **制表、签批与票据归档** | 用公司抬头和 Logo 生成 Word、Excel 表单，可登记签批。拖入多张发票后，本机识别、命名、去重并归档，资料不全的留待核对。 |
| **整理文件与知识库** | 给文件夹建索引、搜索原文，或在托管目录预览批量改名与移动。整理操作支持撤销，知识条目可追溯到原文。 |
| **决策与复盘** | 把方案、证据和假设放进画布，按标准加权评分，查看底线、评分依据与优先验证的假设，再记录结案理由和复盘结果。 |

<details>
<summary>业务员如何记订单和客户跟进</summary>

- 打开「业务管理 → 销售订单」。这里和行政模块中的销售台账共用订单。业务员筛选用于查找记录，没有账号级权限隔离。
- 自定义订单号在同一公司内不可重复，留空可自动编号。客户采购单号单独保存。每单可登记最多 100 行产品，分别填写型号、规格、单位、数量和单价。不同币种分开统计，混合单位请查看 Excel 的「产品明细」工作表。
- 订单总额按数量乘单价再加运费计算。约定尾款等于订单总额减约定首付款。登记实收流水后才会改变未收款金额。
- 成交和实际发货时间均按录入的当地时间保存到分钟，不做时区转换。填写实际发货时间后，除已完成订单外会标为已出货。预计发货日不会作为实际发货时间。
- 打开「客户跟进表」，填入客户、沟通内容和跟进日期。设置下次日期时也要填写下一步行动。继续跟进会新增一条记录，历史可回查。订单 Excel 不包含客户跟进笔记。

</details>

<details>
<summary>从考勤表到工资复核</summary>

1. 在「人事考勤」选择工作台独立台账或项目、月份和班制。大小周需核对基准周及该周安排。
2. 导入考勤表时，普通导入会跳过无薪缺勤。可另选「保留缺勤待核实」，把合格记录连同原表行号加入草稿。重复、已有记录和无效行不会覆盖台账。
3. 在「财务薪资」打开全员工资表，点「只看待复核」。清单优先显示实发为负和未能计入试算的员工。考勤待核实按人天统计，同一员工同一天只计一次。
4. 点「核实考勤」逐日确认。默认日薪按固定月工资除以当月自然天数折算。仅截至今天、应出勤且无记录冲突的手动无薪缺勤参与扣款。带薪假、休息日、假别未定和待核实记录均不扣款。
5. 点「返回工资表」查看试算变化，再点「保存本月」。个税和缴费空白项暂按零试算，发薪前需另行核实。工作台独立台账和各项目台账相互独立。

</details>

例如，收到一笔订单后，可以在看板上跟进生产，从原单生成合同，再归档发票和登记回款。打开「办公待办」就能查看哪些单该发货、哪些回款逾期、哪些付款申请等着签字。

<details>
<summary>查看办公待办界面（演示数据）</summary>

![办公待办按回款逾期、发货跟进、付款签批和发票核对分组](docs/screenshots/agenda-010.png)

</details>

## 第一次使用

### 下载 v0.10.1 整合版

| 平台 | 下载 | 打开方式 |
| --- | --- | --- |
| Windows x64 | [下载 ZIP](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-win-x64.zip) | 完整解压到新目录，运行 `Vektor.exe`（旧发布包为 `文枢.exe`）。 |
| macOS · Apple 芯片 | [下载 ZIP](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-mac-arm64.zip) | 解压后打开 `Vektor.app`（旧发布包为 `文枢-整合版.app`）。 |

[更新说明](https://github.com/xincee/wenshu-bureau/releases/tag/v0.10.1) · [SHA-256 校验文件](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/SHA256SUMS.txt)

升级前先完整备份并退出旧版。Mac 版使用本地签名，未经 Apple 公证，首次打开时系统可能拦截。Windows 版已校验文件完整性，尚未实机测试。

### 试用第一笔订单

打开压缩包内的演练上手指南，保存并解压演练单据。按指南把单据拖进工作台，试到「预览建单」时点「取消」，就能熟悉流程而不写入正式订单。

AI 默认关闭。文件整理、台账、制表、发票识别和规则化决策分析都可在本机运行。需要文字抽取或辅助分析时，可在「设置 → AI 模型」接入本机模型或兼容接口。使用远程接口时，参与该次 AI 处理的内容会发给你配置的服务。

## 从源码运行

Vektor 基于 Electron、React、TypeScript 和 SQLite。Windows 开发环境可使用 Node.js 24 LTS。

```powershell
git clone https://github.com/xincee/wenshu-bureau.git
cd wenshu-bureau
npm ci
npm test
npm start
```

运行 `npm run e2e:business` 可验证业务台账、客户跟进及工资对账。运行 Word 导出测试前，请在当前 Python 环境安装 `python-docx`。运行 `npm run e2e:long-document` 可在临时桌面配置中验证长文档预览、同句查找、勾选保留和云端授权边界，无需配置模型。

以上命令启动基础源码版，版本号与导航界面和下载的整合版不同。体验本页所示界面请使用上方的整合包。桌面整合版还需要独立的运行文件，详见[使用说明](scripts/merge090/说明.md)和[整合与验证记录](scripts/merge090/README.md)。

应用核心逻辑位于 `src/core`，Electron 主进程位于 `src/main`，界面位于 `src/renderer`。

## 开源许可

Vektor 源码采用 [MIT 许可证](LICENSE)。第三方组件与字体适用各自的许可证。Windows 包包含 `LICENSE` 和 `THIRD-PARTY-LICENSES.txt`。

## English

Vektor is a local-first desktop workspace for Windows x64 and Apple silicon Macs. Turn messages and documents into draft orders, reconcile shipments and payments, and manage procurement, expenses, attendance and payroll. Compare options on a decision board, check the evidence behind each assumption and schedule a review. AI is optional, with local and remote model support.

Download v0.10.1 for [Windows x64](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-win-x64.zip) or [macOS on Apple silicon](https://github.com/xincee/wenshu-bureau/releases/download/v0.10.1/WenShu-mac-arm64.zip). Back up your data and quit the previous version before upgrading. The Mac build is ad hoc signed and not notarized. The Windows archive has been verified but has not been tested on Windows hardware. Source code is available under the [MIT License](LICENSE).
