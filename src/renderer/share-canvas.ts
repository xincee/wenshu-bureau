import { PAPER } from './snapshot-colors';
import type { ShareRow, ShareTile } from '../core/share-layout';

function draw(rows: ShareRow[], page: number, total: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = 2 * (122 + 126 * rows.length);
  const g = canvas.getContext('2d')!;
  g.scale(2, 2);
  const font = (size: number, weight = 400) => {
    g.font = weight + ' ' + size + 'px "PingFang SC","Microsoft YaHei",sans-serif';
  };
  const fit = (text: string, width: number) => {
    if (g.measureText(text).width <= width) return text;
    let result = '';
    for (const c of text) {
      if (g.measureText(result + c + '…').width > width) break;
      result += c;
    }
    return result + '…';
  };
  const card = (item: ShareTile, x: number, y: number) => {
    g.fillStyle = PAPER.page;
    g.beginPath();
    g.roundRect(x, y, 337, 112, 12);
    g.fill();
    g.strokeStyle = PAPER.cardLine;
    g.stroke();
    font(15, 600);
    g.fillStyle = PAPER.shareAccent;
    g.fillText(item.label, x + 16, y + 25);
    if (item.review) {
      g.fillStyle = PAPER.missing;
      g.fillText('待复核', x + 271, y + 25);
    }
    font(16);
    g.fillStyle = PAPER.ink;
    // Keep short date and number groups together and avoid isolated closing marks.
    const runs = item.text.match(/(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d{4}[-/]\d{1,2}[-/]\d{1,2}|[a-zA-Z0-9]{1,16}|./gu) ?? [];
    const units: string[] = [];
    for (const run of runs) {
      if (units.length && /^[，。！？；、：）】」”]/u.test(run)) units[units.length - 1] += run;
      else units.push(run);
    }
    let rest = item.text;
    for (let n = 0; n < 3 && rest; n++) {
      let line = '';
      while (units.length && g.measureText(line + units[0]).width <= 305) line += units.shift();
      if (!line) { line = fit(rest, 305); n = 2; }
      g.fillText(n === 2 ? fit(rest, 305) : line, x + 16, y + 51 + 23 * n);
      rest = rest.slice(line.length);
    }
  };
  g.fillStyle = PAPER.frame.blue;
  g.fillRect(0, 0, 900, canvas.height / 2);
  font(24, 600);
  g.fillStyle = PAPER.ink;
  g.fillText('项目关系图', 26, 41);
  font(15);
  g.fillStyle = PAPER.label;
  g.fillText('分享副本    第 ' + page + ' / ' + total + ' 页', 716, 39);
  rows.forEach(({ left, right, link, arrow }, i) => {
    const y = 67 + i * 126;
    card(left, 26, y);
    if (right) card(right, 537, y);
    if (!arrow) return;
    g.save();
    g.textAlign = 'center';
    g.fillStyle = PAPER.shareAccent;
    font(15, 600);
    g.fillText(fit(link || '关联', 150), 450, y + 47);
    font(34);
    g.fillText(arrow, 450, y + 83);
    g.restore();
  });
  font(14);
  g.fillStyle = PAPER.label;
  g.fillText('仅展示所选内容的摘录。省略部分请查阅正文。', 26, canvas.height / 2 - 25);
  return canvas.toDataURL('image/png');
}
Object.assign(window, { drawShare: draw });
