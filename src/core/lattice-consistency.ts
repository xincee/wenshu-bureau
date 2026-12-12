// Only compare explicit event states with identical subjects. Keep batch IDs,
// dates and qualifiers intact. A missing record is not a negative event.
function states(text: string) {
  const result = new Map<string, Set<string>>();
  for (const clause of text.normalize('NFKC').split(/[,。;!\n]/u)) {
    const part = clause.trim().replace(/^(?:材料|资料|记录|证据)(?:显示|表明|指出)/u, '');
    const match = part.match(/^(.{0,60}?)(尚未|并未|没有|未|已经|已|是否)(?:完成)?(付款|支付|到账|上线|延期|交付|通过验收|验收通过|签收|发货|获批)[.？?]?$/u);
    if (!match) continue;
    const [, prefix, marker, event] = match;
    const subject = prefix.replace(/是否$/u, '').replace(/(?:无法|不能|尚未|未能|难以)(?:确认|证明|确定|判断)|(?:尚无|没有|缺乏)证据(?:证明|表明|显示)/u, '').trim();
    if (/如果|假如|一旦|除非|并非|不是|不代表|不意味着|据称|曾经|此前|可能|预计|假设|排除|是否|无法|不能/u.test(subject)) continue;
    const uncertain = subject !== prefix.trim() || marker === '是否' || part.endsWith('?');
    const key = subject + '·' + event.replace('支付', '付款').replace('通过验收', '验收通过');
    const values = result.get(key) ?? new Set<string>();
    values.add(uncertain ? '未知' : marker.startsWith('已') ? '肯定' : '否定');
    result.set(key, values);
  }
  return result;
}

// Rebuild only exact, reproducible notices for older snapshots whose raw
// summary was withheld. Never infer a target from a partial subject match.
export function consistencyIssues(rows: { judgment: string }[], summary: string, saved: string[] = []) {
  const findings = rows.map((row) => states(row.judgment));
  const issues = new Map<string, number[]>(saved.map((note) => [note, []]));
  const assertions = states(summary);
  const keys = new Set(findings.flatMap((row) => [...row.keys()]));
  for (const key of keys) {
    const known = new Set(findings.flatMap((row) => [...(row.get(key) ?? [])]));
    for (const claim of ['肯定', '否定']) {
      const opposite = claim === '肯定' ? '否定' : '肯定';
      if (!known.has(opposite) && known.has(claim)) continue;
      const reason = known.has(opposite)
        ? known.has(claim) ? '逐项判断存在分歧' : '逐项判断中有相反结论'
        : '逐项判断仅表示无法确认';
      const note = '待复核 · ' + key.replace(/^·/u, '') + ' · ' + reason + '，摘要却给出' + claim + '结论';
      if (assertions.get(key)?.has(claim) || saved.includes(note)) {
        issues.set(note, findings.flatMap((row, i) => row.has(key) ? [i] : []));
      }
    }
  }
  return [...issues].map(([note, indices]) => ({ note, indices }));
}

export function summaryWarnings(rows: { judgment: string }[], summary: string) {
  return consistencyIssues(rows, summary).map((issue) => issue.note);
}
