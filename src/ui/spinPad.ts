/** 手球の撞点を指定するパッド（キュー側から見た手球の正面） */
export class SpinPad {
  private x = 0;
  private y = 0;
  private dragging = false;
  onChange?: (x: number, y: number) => void;

  constructor(
    private canvas: HTMLCanvasElement,
    private miscueLimit: () => number,
  ) {
    const set = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const rad = (r.width / 2) * 0.86;
      let x = (e.clientX - cx) / rad;
      let y = -(e.clientY - cy) / rad;
      const l = Math.hypot(x, y);
      if (l > 0.9) {
        x *= 0.9 / l;
        y *= 0.9 / l;
      }
      this.set(x, y, true);
    };
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      set(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.dragging) set(e);
    });
    canvas.addEventListener('pointerup', () => (this.dragging = false));
    canvas.addEventListener('pointercancel', () => (this.dragging = false));
    canvas.addEventListener('dblclick', () => this.set(0, 0, true));
    this.draw();
  }

  set(x: number, y: number, notify = false): void {
    // 0.05R 単位にスナップ（再現性のため）
    this.x = Math.round(x * 40) / 40;
    this.y = Math.round(y * 40) / 40;
    this.draw();
    if (notify) this.onChange?.(this.x, this.y);
  }

  get value(): [number, number] {
    return [this.x, this.y];
  }

  draw(): void {
    const c = this.canvas;
    const g = c.getContext('2d')!;
    const W = c.width;
    const r = (W / 2) * 0.86;
    const cx = W / 2;
    const cy = W / 2;
    g.clearRect(0, 0, W, W);
    const grad = g.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#cfcabb');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    // 目盛り
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    g.lineWidth = 1;
    for (const k of [0.25, 0.5, 0.75]) {
      g.beginPath();
      g.arc(cx, cy, r * k, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(cx - r, cy);
    g.lineTo(cx + r, cy);
    g.moveTo(cx, cy - r);
    g.lineTo(cx, cy + r);
    g.stroke();
    // ミスキュー限界
    g.setLineDash([6, 5]);
    g.strokeStyle = 'rgba(200,30,30,0.8)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, r * this.miscueLimit(), 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    // 撞点
    const px = cx + this.x * r;
    const py = cy - this.y * r;
    g.fillStyle = 'rgba(40,80,160,0.9)';
    g.beginPath();
    g.arc(px, py, W * 0.055, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.stroke();
  }
}

/** 撞点を日本語で表現 */
export function describeTip(x: number, y: number): string {
  if (Math.hypot(x, y) < 0.03) return '中心';
  const parts: string[] = [];
  if (y > 0.03) parts.push(`上 ${y.toFixed(2)}R`);
  if (y < -0.03) parts.push(`下 ${(-y).toFixed(2)}R`);
  if (x > 0.03) parts.push(`右 ${x.toFixed(2)}R`);
  if (x < -0.03) parts.push(`左 ${(-x).toFixed(2)}R`);
  return parts.join(' / ');
}
