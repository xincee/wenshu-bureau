import React from 'react';

const segments = new Intl.Segmenter('zh', { granularity: 'grapheme' });

// Only the leading part shrinks. Keep the original text intact for copying.
export function fileParts(name: string) {
  const extension = name.match(/\.[a-z0-9]{1,10}$/iu)?.[0] ?? '';
  const base = name.slice(0, name.length - extension.length);
  const version = base.match(/(?:v(?:er)?[._ -]?\d+(?:[._-]\d+)*|第?\d+版|修订版|终版|最终版)(?:[）)\]]|[ _-]?(?:签署|修订|定稿)版)?$/iu);
  const chars = Array.from(segments.segment(base));
  const start = version?.index ?? chars[Math.max(0, chars.length - 6)]?.index ?? 0;
  return [base.slice(0, start), base.slice(start), extension];
}

export const FileLabel = React.memo(function FileLabel({ name }: { name: string }) {
  const [prefix, suffix, extension] = fileParts(name);
  const kind = /工资|薪资|薪酬/.test(name) ? 'pay'
    : /发票|收据/.test(name) ? 'money'
    : /合同|协议/.test(name) ? 'contract'
    : /纪要|笔记/.test(name) ? 'notes'
    : /报表|[.](xlsx?|csv|ods)$/i.test(name) ? 'table' : undefined;
  return <span data-kind={kind} className="file-label" title={name}>
    {prefix && <span>{prefix}</span>}<span><span>{suffix}</span>{extension}</span>
  </span>;
});
