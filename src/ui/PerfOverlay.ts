import type { WebGLRenderer } from 'three';

/** Lightweight FPS / renderer.info readout. Off by default; toggle with F3. */
export class PerfOverlay {
  private readonly root: HTMLDivElement;
  private readonly textEl: HTMLSpanElement;
  private visible = false;
  private frames = 0;
  private sampleMs = 0;
  private lastPaint = 0;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'perf-overlay';
    this.root.className = 'perf-overlay';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.root.innerHTML = '<span data-perf="text">—</span>';
    this.textEl = this.root.querySelector('[data-perf="text"]')!;
    host.appendChild(this.root);
  }

  isVisible(): boolean {
    return this.visible;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.hidden = !this.visible;
    this.root.setAttribute('aria-hidden', String(!this.visible));
    if (this.visible) {
      this.frames = 0;
      this.sampleMs = 0;
      this.lastPaint = 0;
      this.textEl.textContent = '…';
    }
  }

  /** Call once per animation frame with the frame delta (seconds) and the live renderer. */
  update(dt: number, renderer: WebGLRenderer): void {
    if (!this.visible) return;
    this.frames += 1;
    this.sampleMs += dt * 1000;
    if (this.sampleMs < 250 && this.lastPaint) return;

    const fps = this.sampleMs > 0 ? (this.frames * 1000) / this.sampleMs : 0;
    const frameMs = this.frames > 0 ? this.sampleMs / this.frames : 0;
    const { calls, triangles } = renderer.info.render;
    const tris = triangles >= 1000 ? `${(triangles / 1000).toFixed(1)}k` : String(triangles);
    this.textEl.textContent = `${fps.toFixed(0)} fps · ${frameMs.toFixed(1)} ms · ${calls} draws · ${tris} tris`;

    this.frames = 0;
    this.sampleMs = 0;
    this.lastPaint = performance.now();
  }

  dispose(): void {
    this.root.remove();
  }
}
