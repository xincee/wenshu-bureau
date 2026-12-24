import { describe, expect, it } from 'vitest';
import type { BoardItem } from '../src/renderer/api';
import {
  bbox,
  bendThread,
  center,
  clone,
  edgePoint,
  fieldText,
  synthPath,
} from '../src/renderer/projects/boardGeometry';
import {
  buildBranchRelativePath,
  computeTreeLayout,
  escapeXml,
  H_GAP,
  NODE_W,
  nodeHeight,
  nodeIconName,
  toRelativeDisplay,
  truncateSvgText,
  V_GAP,
} from '../src/renderer/mindmap/layout';
import type { MindmapData, MindmapNode } from '../src/core/mindmap';

function makeNode(partial: Partial<MindmapNode> & Pick<MindmapNode, 'id' | 'title'>): MindmapNode {
  return {
    parentId: null,
    order: 0,
    ...partial,
  };
}

function makeItem(partial: Partial<BoardItem> & Pick<BoardItem, 'id' | 'x' | 'y' | 'w' | 'h'>): BoardItem {
  return {
    type: 'note',
    fileId: null,
    kbId: null,
    fileName: '',
    filePath: '',
    text: '',
    color: 'yellow',
    z: 1,
    meta: null,
    ...partial,
  };
}

describe('mindmap layout helpers', () => {
  it('computes relative display paths across Windows and POSIX separators', () => {
    expect(toRelativeDisplay('D:\\Docs\\Project', 'D:\\Docs\\Project')).toBe('.');
    expect(toRelativeDisplay('D:\\Docs\\Project\\', 'd:/docs/project/sub/file.pdf')).toBe('sub/file.pdf');
    expect(toRelativeDisplay('/Users/a/root', '/Users/b/other.txt')).toBe('/Users/b/other.txt');
    expect(toRelativeDisplay('', '/a/b.txt')).toBe('/a/b.txt');
  });

  it('escapes XML characters and truncates SVG labels', () => {
    expect(escapeXml(`<a & "b" 'c'>`)).toBe('&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;');
    expect(truncateSvgText('hello', 10)).toBe('hello');
    expect(truncateSvgText('abcdef', 4)).toBe('abc…');
  });

  it('selects icon names from file metadata or branch role', () => {
    expect(nodeIconName(makeNode({ id: 'r', title: 'root' }), true)).toBe('mindmap');
    expect(nodeIconName(makeNode({ id: 'b', title: 'branch' }), false)).toBe('layers');
    expect(nodeIconName(makeNode({ id: 'f', title: 'v', fileId: 1 }), false, { kind: 'video' } as any)).toBe('video');
    expect(nodeIconName(makeNode({ id: 'f', title: 'i', fileId: 1 }), false, { kind: 'image' } as any)).toBe('image');
    expect(nodeIconName(makeNode({ id: 'f', title: 'd', fileId: 1 }), false, { kind: 'document' } as any)).toBe('word');
    expect(nodeIconName(makeNode({ id: 'f', title: 's', fileId: 1 }), false, { kind: 'sheet' } as any)).toBe('grid');
    expect(nodeIconName(makeNode({ id: 'f', title: 'x', fileName: 'a.bin' }), false)).toBe('file');
  });

  it('builds sanitized branch relative paths excluding root and file leaves', () => {
    const data: MindmapData = {
      rootId: 'root',
      links: [],
      nodes: [
        makeNode({ id: 'root', title: '总纲' }),
        makeNode({ id: 'c1', title: '合同/2026:A', parentId: 'root', order: 0 }),
        makeNode({ id: 'c2', title: '签字版?', parentId: 'c1', order: 0 }),
        makeNode({ id: 'f1', title: 'scan.pdf', parentId: 'c2', order: 0, fileId: 9 }),
      ],
    };
    expect(buildBranchRelativePath(data, 'f1')).toBe('合同_2026_A/签字版_');
    expect(buildBranchRelativePath(data, 'root')).toBe('');
  });

  it('computes tree layout respecting order and collapsed subtrees', () => {
    expect(nodeHeight(makeNode({ id: 'a', title: 'plain' }))).toBe(44);
    expect(nodeHeight(makeNode({ id: 'b', title: 'with-note', note: 'hi' }))).toBe(64);

    const data: MindmapData = {
      rootId: 'root',
      links: [],
      nodes: [
        makeNode({ id: 'root', title: 'Root' }),
        makeNode({ id: 'second', title: 'Second', parentId: 'root', order: 2 }),
        makeNode({ id: 'first', title: 'First', parentId: 'root', order: 1, collapsed: true }),
        makeNode({ id: 'hidden', title: 'Hidden', parentId: 'first', order: 0 }),
      ],
    };
    const layout = computeTreeLayout(data);
    const ids = layout.nodes.map((n) => n.node.id);
    expect(ids).toEqual(['root', 'first', 'second']);
    const first = layout.nodes.find((n) => n.node.id === 'first')!;
    const second = layout.nodes.find((n) => n.node.id === 'second')!;
    expect(first.x).toBe(60 + NODE_W + H_GAP);
    expect(second.y - (first.y + first.h)).toBe(V_GAP);
  });
});

describe('projects boardGeometry helpers', () => {
  it('sets and clears clueBend on targeted edges only', () => {
    const snap = {
      items: [],
      edges: [
        { id: 'e1', from: 'a', to: 'b', label: '', arrow: 'end' as const, color: '', meta: { foo: 1 } as any },
        { id: 'e2', from: 'b', to: 'c', label: '', arrow: 'end' as const, color: '', meta: null },
      ],
    };
    const bent = bendThread(snap, 'e1', { x: 12, y: -4 });
    expect(bent.edges[0].meta?.clueBend).toEqual({ x: 12, y: -4 });
    expect((bent.edges[0].meta as any)?.foo).toBe(1);
    expect(bent.edges[1].meta).toBeNull();

    const cleared = bendThread(bent, 'e1', { x: 0, y: 0 });
    expect(cleared.edges[0].meta?.clueBend).toBeUndefined();
    expect((cleared.edges[0].meta as any)?.foo).toBe(1);
  });

  it('deep-clones points, sourceItemIds, and edge metadata', () => {
    const orig = {
      items: [makeItem({ id: 'i1', x: 0, y: 0, w: 10, h: 10, meta: { points: ['p1'], sourceItemIds: ['s1'] } })],
      edges: [{ id: 'e1', from: 'i1', to: 'i2', label: '', arrow: 'end' as const, color: '', meta: { note: 'x' } as any }],
    };
    const copy = clone(orig);
    copy.items[0].meta!.points!.push('p2');
    copy.items[0].meta!.sourceItemIds!.push('s2');
    (copy.edges[0].meta as any).note = 'y';
    expect(orig.items[0].meta!.points).toEqual(['p1']);
    expect(orig.items[0].meta!.sourceItemIds).toEqual(['s1']);
    expect((orig.edges[0].meta as any).note).toBe('x');
  });

  it('computes center, edge intersection, bezier path, bbox, and fieldText', () => {
    const a = makeItem({ id: 'a', x: 0, y: 0, w: 100, h: 60 });
    const b = makeItem({ id: 'b', x: 200, y: 0, w: 100, h: 60 });
    expect(center(a)).toEqual({ x: 50, y: 30 });
    expect(edgePoint(a, { x: 250, y: 30 })).toEqual({ x: 100, y: 30 });
    expect(edgePoint(a, { x: 50, y: 30 })).toEqual({ x: 50, y: 30 });
    expect(synthPath({ x: 0, y: 0 }, { x: 100, y: 10 })).toMatch(/^M 0 0 C 55(\.0+1)? 0, 55(\.0+1)? 10, 100 10$/);
    expect(synthPath({ x: 0, y: 0 }, { x: 10, y: 100 })).toMatch(/^M 0 0 C 0 55(\.0+1)?, 10 55(\.0+1)?, 10 100$/);
    expect(bbox([a, b])).toEqual({ x: 0, y: 0, w: 300, h: 60 });
    expect(fieldText('["甲","乙"]')).toBe('甲、乙');
    expect(fieldText('[bad-json')).toBe('[bad-json');
    expect(fieldText('纯文本')).toBe('纯文本');
  });
});
