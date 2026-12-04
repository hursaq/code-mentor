import type {
  KnowledgeGraphSnapshot,
  KnowledgeNode,
  NodeStatus,
} from '@code-mentor/shared';
import { localizeNodeTitle, localizeStatus } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE_W = 204;
const NODE_H = 48;
const H_GAP = 54;
const V_GAP = 56;

interface PositionedNode {
  node: KnowledgeNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/** 将中文或英文长标题拆成最多 2 行，避免超出矩形框 */
function splitTitleLines(title: string): string[] {
  const hasCjk = /[\u4e00-\u9fa5]/.test(title);
  const maxSingle = hasCjk ? 13 : 22;
  if (title.length <= maxSingle) return [title];
  if (!hasCjk) {
    const mid = Math.floor(title.length / 2);
    const spaceIdx = title.indexOf(' ', mid - 4);
    if (spaceIdx > 0 && spaceIdx < title.length - 2) {
      return [title.slice(0, spaceIdx), title.slice(spaceIdx + 1)];
    }
  }
  const breakIdx = Math.ceil(title.length / 2);
  return [title.slice(0, breakIdx), title.slice(breakIdx)];
}

export function formatStatusText(status: NodeStatus, isFocus = false): string {
  return localizeStatus(status, isFocus);
}

/** 参考图风格交互式 SVG 知识图谱渲染器（支持分层布局、平滑曲线边、拖拽平移、滚轮缩放） */
export class KnowledgeGraphView {
  private readonly svg: SVGSVGElement;
  private viewportGroup: SVGGElement | null = null;
  private snapshot: KnowledgeGraphSnapshot | null = null;
  private selectedNodeId: string | null = null;

  // 平移缩放状态
  private scale = 1;
  private tx = 0;
  private ty = 0;
  private isDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginTx = 0;
  private dragOriginTy = 0;
  private contentBounds = { minX: 0, minY: 0, maxX: 800, maxY: 600 };

  constructor(
    svgEl: SVGSVGElement,
    private readonly onSelectNode: (node: KnowledgeNode) => void,
  ) {
    this.svg = svgEl;
    this.bindPanZoom();
  }

  setGraph(snapshot: KnowledgeGraphSnapshot, autoFit = false): void {
    const firstRender = this.snapshot === null;
    this.snapshot = snapshot;
    this.render();
    if (firstRender || autoFit) {
      this.fitToView();
    }
  }

  selectNode(nodeId: string | null): void {
    this.selectedNodeId = nodeId;
    this.render();
  }

  zoomBy(factor: number): void {
    const rect = this.svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    this.zoomAt(cx, cy, factor);
  }

  fitToView(): void {
    const rect = this.svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const bw = Math.max(200, this.contentBounds.maxX - this.contentBounds.minX);
    const bh = Math.max(200, this.contentBounds.maxY - this.contentBounds.minY);
    const padding = 64;
    const scaleX = (rect.width - padding * 2) / bw;
    const scaleY = (rect.height - padding * 2) / bh;
    this.scale = Math.max(0.45, Math.min(1.15, Math.min(scaleX, scaleY)));

    const centerX = (this.contentBounds.minX + this.contentBounds.maxX) / 2;
    const centerY = (this.contentBounds.minY + this.contentBounds.maxY) / 2;
    this.tx = rect.width / 2 - centerX * this.scale;
    this.ty = rect.height / 2 - centerY * this.scale;
    this.applyTransform();
  }

  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const nextScale = Math.max(0.35, Math.min(2.4, this.scale * factor));
    const ratio = nextScale / this.scale;
    this.tx = clientX - (clientX - this.tx) * ratio;
    this.ty = clientY - (clientY - this.ty) * ratio;
    this.scale = nextScale;
    this.applyTransform();
  }

  private applyTransform(): void {
    if (!this.viewportGroup) return;
    this.viewportGroup.setAttribute(
      'transform',
      `translate(${this.tx.toFixed(1)}, ${this.ty.toFixed(1)}) scale(${this.scale.toFixed(3)})`,
    );
  }

  private bindPanZoom(): void {
    this.svg.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('.graph-node')) return;
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragOriginTx = this.tx;
      this.dragOriginTy = this.ty;
      this.svg.classList.add('dragging');
      this.svg.setPointerCapture(e.pointerId);
    });

    this.svg.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      this.tx = this.dragOriginTx + (e.clientX - this.dragStartX);
      this.ty = this.dragOriginTy + (e.clientY - this.dragStartY);
      this.applyTransform();
    });

    const stopDrag = () => {
      this.isDragging = false;
      this.svg.classList.remove('dragging');
    };
    this.svg.addEventListener('pointerup', stopDrag);
    this.svg.addEventListener('pointercancel', stopDrag);

    this.svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.svg.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.zoomAt(px, py, factor);
      },
      { passive: false },
    );
  }

  private computeLayout(nodes: KnowledgeNode[]): Map<string, PositionedNode> {
    const layers = new Map<number, KnowledgeNode[]>();
    for (const node of nodes) {
      const list = layers.get(node.layer) || [];
      list.push(node);
      layers.set(node.layer, list);
    }

    const sortedLayers = Array.from(layers.keys()).sort((a, b) => a - b);
    const map = new Map<string, PositionedNode>();

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    sortedLayers.forEach((layerNum, rowIdx) => {
      const rowNodes = (layers.get(layerNum) || []).sort((a, b) => a.orderHint - b.orderHint);
      const totalWidth = rowNodes.length * NODE_W + Math.max(0, rowNodes.length - 1) * H_GAP;
      const startX = -totalWidth / 2;
      const y = rowIdx * (NODE_H + V_GAP);

      rowNodes.forEach((node, colIdx) => {
        const x = startX + colIdx * (NODE_W + H_GAP);
        map.set(node.id, { node, x, y, w: NODE_W, h: NODE_H });
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + NODE_W);
        maxY = Math.max(maxY, y + NODE_H);
      });
    });

    if (Number.isFinite(minX)) {
      this.contentBounds = { minX, minY, maxX, maxY };
    }
    return map;
  }

  private render(): void {
    this.svg.innerHTML = '';
    if (!this.snapshot) return;

    // 1. 定义箭头标记与参考图风格的琥珀发光滤镜
    const defs = createSvgEl('defs');
    const makeArrow = (id: string, color: string) => {
      const marker = createSvgEl('marker', {
        id,
        viewBox: '0 0 10 10',
        refX: 8.5,
        refY: 5,
        markerWidth: 6.5,
        markerHeight: 6.5,
        orient: 'auto-start-reverse',
      });
      marker.appendChild(
        createSvgEl('path', { d: 'M 0 1.5 L 8.5 5 L 0 8.5 z', fill: color }),
      );
      return marker;
    };
    defs.appendChild(makeArrow('arrow-dim', '#454c59'));
    defs.appendChild(makeArrow('arrow-bright', '#9aa5b8'));
    defs.appendChild(makeArrow('arrow-amber', '#eab338'));

    const glow = createSvgEl('filter', {
      id: 'amber-glow',
      x: '-40%',
      y: '-50%',
      width: '180%',
      height: '200%',
    });
    glow.appendChild(
      createSvgEl('feDropShadow', {
        dx: 0,
        dy: 0,
        stdDeviation: 9,
        'flood-color': '#eab338',
        'flood-opacity': 0.55,
      }),
    );
    defs.appendChild(glow);
    this.svg.appendChild(defs);

    const vp = createSvgEl('g');
    this.viewportGroup = vp;
    this.svg.appendChild(vp);

    const posMap = this.computeLayout(this.snapshot.nodes);

    // 2. 绘制平滑三次贝塞尔有向边
    const edgesGroup = createSvgEl('g', { class: 'edges-layer' });
    for (const edge of this.snapshot.edges) {
      const from = posMap.get(edge.fromId);
      const to = posMap.get(edge.toId);
      if (!from || !to) continue;

      const x1 = from.x + from.w / 2;
      const y1 = from.y + from.h;
      const x2 = to.x + to.w / 2;
      const y2 = to.y;

      const dy = Math.max(36, Math.abs(y2 - y1) * 0.45);
      // 跨越多层的长边适当外弯，复刻参考图优雅的长弧连线
      const layerSpan = Math.abs(to.node.layer - from.node.layer);
      let d: string;
      if (layerSpan >= 2 && Math.abs(x1 - x2) < 40) {
        const bend = x1 >= 0 ? 110 : -110;
        d = `M ${x1} ${y1} C ${x1 + bend} ${y1 + dy}, ${x2 + bend} ${y2 - dy}, ${x2} ${y2}`;
      } else {
        d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
      }

      const involvesFocus = from.node.isFocus || to.node.isFocus;
      const involvesActive =
        from.node.status !== 'untouched' && to.node.status !== 'untouched';

      const edgeClass = involvesFocus
        ? 'graph-edge focus-edge'
        : involvesActive
          ? 'graph-edge active-edge'
          : 'graph-edge';

      const markerId = involvesFocus
        ? 'url(#arrow-amber)'
        : involvesActive
          ? 'url(#arrow-bright)'
          : 'url(#arrow-dim)';

      edgesGroup.appendChild(
        createSvgEl('path', {
          d,
          class: edgeClass,
          'marker-end': markerId,
        }),
      );
    }
    vp.appendChild(edgesGroup);

    // 3. 绘制知识节点
    const nodesGroup = createSvgEl('g', { class: 'nodes-layer' });
    for (const pos of posMap.values()) {
      const { node, x, y, w, h } = pos;
      const classes = ['graph-node', `status-${node.status}`];
      if (node.isFocus) classes.push('is-focus');
      if (this.selectedNodeId === node.id) classes.push('is-selected');

      const g = createSvgEl('g', {
        class: classes.join(' '),
        transform: `translate(${x}, ${y})`,
      });

      const rect = createSvgEl('rect', {
        class: 'node-box',
        width: w,
        height: h,
      });
      if (this.selectedNodeId === node.id) {
        rect.setAttribute('stroke-dasharray', '4 2');
      }
      g.appendChild(rect);

      const lines = splitTitleLines(localizeNodeTitle(node));
      if (lines.length === 1) {
        const text = createSvgEl('text', {
          class: 'node-label',
          x: w / 2,
          y: h / 2,
        });
        text.textContent = lines[0];
        g.appendChild(text);
      } else {
        const t1 = createSvgEl('text', {
          class: 'node-label',
          x: w / 2,
          y: h / 2 - 8,
        });
        t1.textContent = lines[0];
        const t2 = createSvgEl('text', {
          class: 'node-label',
          x: w / 2,
          y: h / 2 + 9,
        });
        t2.textContent = lines[1];
        g.appendChild(t1);
        g.appendChild(t2);
      }

      // 若存在历史错题，在右上角标注轻量计数
      if (node.mistakeCount > 0) {
        const badge = createSvgEl('text', {
          class: 'node-meta-badge',
          x: w - 6,
          y: 12,
          'text-anchor': 'end',
        });
        badge.textContent = `×${node.mistakeCount}`;
        g.appendChild(badge);
      }

      g.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectedNodeId = node.id;
        this.onSelectNode(node);
        this.render();
      });

      nodesGroup.appendChild(g);
    }
    vp.appendChild(nodesGroup);

    this.applyTransform();
  }
}
