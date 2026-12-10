import type { DecisionCriterion } from './decision';

export const DECISION_TEMPLATES = [
  {
    id: 'initiative', label: ['项目立项', 'Project approval'],
    question: ['这个项目是否值得立项，应该采用哪个方案？', 'Should this project go ahead, and which option should we choose?'],
    criteria: [
      ['目标与战略契合', 'Strategic fit', '项目目标、成功指标和业务优先级'],
      ['预期收益', 'Expected benefits', '收益估算、需求依据和验证记录'],
      ['总成本与资源', 'Cost and resources', '全周期预算、人员和机会成本'],
      ['交付可行性', 'Delivery feasibility', '里程碑、依赖和资源排期'],
      ['风险与可逆性', 'Risk and reversibility', '风险清单、验证计划和退出条件'],
    ],
  },
  {
    id: 'supplier', label: ['选供应商', 'Supplier selection'],
    question: ['哪家供应商最符合本次采购的成本、质量和交付要求？', 'Which supplier best meets our cost, quality, and delivery requirements?'],
    criteria: [
      ['采购总成本', 'Total purchase cost', '同口径报价，含税、运费和附加费用'],
      ['质量与验收', 'Quality and acceptance', '样品、质检报告和验收标准'],
      ['产能与交期', 'Capacity and lead time', '书面交期、产能及历史交付记录'],
      ['付款与售后', 'Payment and after-sales service', '合同付款、保修与补发条款'],
      ['资质与供货风险', 'Qualification and supply risk', '资质、合规要求和备选供货安排'],
    ],
  },
  {
    id: 'budget', label: ['预算分配', 'Budget allocation'],
    question: ['在可用预算内，哪种分配方案最能达成目标？', 'Which allocation best meets the objective within the available budget?'],
    criteria: [
      ['目标贡献', 'Contribution to objectives', '预算项目与可量化目标的对应关系'],
      ['增量收益', 'Incremental benefit', '基准与增量收益、测算假设'],
      ['资金与资源占用', 'Funding and resource use', '付款节奏、人力与总支出'],
      ['机会成本', 'Opportunity cost', '会被推迟或取消的项目及影响'],
      ['实施风险', 'Delivery risk', '依赖、关键假设和调整条件'],
    ],
  },
  {
    id: 'hiring', label: ['关键岗位招人', 'Critical role hiring'],
    question: ['哪位候选人的能力和工作证据最符合这个岗位的要求？', 'Which candidate best meets the job requirements based on demonstrated skills?'],
    criteria: [
      ['岗位必备能力', 'Required skills', '基于岗位说明的结构化面试记录'],
      ['工作样例', 'Work sample', '同一工作任务及统一评分记录'],
      ['既往相关成果', 'Relevant results', '能核实的个人职责和结果'],
      ['岗位相关协作', 'Role-related collaboration', '同一套行为题和具体事件记录'],
      ['到岗与资源匹配', 'Availability and resources', '已确认的到岗时间、岗位预算和资源'],
    ],
  },
] as const;

export type DecisionTemplateId = (typeof DECISION_TEMPLATES)[number]['id'];

export function findDecisionTemplate(id: unknown) {
  return DECISION_TEMPLATES.find((template) => template.id === id);
}

export function applyDecisionTemplate(id: unknown, english?: boolean): {
  templateId: DecisionTemplateId; question: string; criteria: DecisionCriterion[];
} {
  const template = findDecisionTemplate(id);
  if (!template) throw new Error('决策模板不存在');
  return {
    templateId: template.id, question: template.question[english ? 1 : 0],
    criteria: template.criteria.map(([zh, en], index) => ({
      id: `t-${template.id}-${index + 1}`, name: english ? en : zh, weight: 20,
    })),
  };
}
