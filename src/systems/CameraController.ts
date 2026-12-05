import * as THREE from 'three';

/** Right-drag pan, middle/Alt-drag orbit, wheel zoom. */
export class CameraController {
  readonly camera = new THREE.OrthographicCamera(-10, 10, 7, -7, 0.1, 180);
  readonly target = new THREE.Vector3();
  private abort = new AbortController();
  private drag: { x: number; y: number; mode: 'pan' | 'orbit' } | null = null;
  private azimuth = Math.PI / 4;
  private preferredFacingLeft = false;
  private polar = Math.PI / 3;
  private span = 13;
  private targetY = 0.9;
  private deckY = 0.9;
  private width = 1;
  private height = 1;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    const options = { signal: this.abort.signal };
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 2 && event.button !== 1 && !(event.button === 0 && event.altKey)) return;
      event.preventDefault();
      this.drag = { x: event.clientX, y: event.clientY, mode: event.button === 2 ? 'pan' : 'orbit' };
      canvas.setPointerCapture(event.pointerId);
    }, options);
    canvas.addEventListener('pointermove', (event) => {
      if (!this.drag) return;
      const dx = event.clientX - this.drag.x;
      const dy = event.clientY - this.drag.y;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      if (this.drag.mode === 'orbit') {
        this.azimuth -= dx * 0.006;
        this.polar = THREE.MathUtils.clamp(this.polar + dy * 0.004, 0.35, 1.27);
      } else {
        const scale = this.span / this.camera.zoom / this.height;
        this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
        this.up.setFromMatrixColumn(this.camera.matrixWorld, 1);
        this.target.addScaledVector(this.right, -dx * scale).addScaledVector(this.up, dy * scale);
        this.targetY = this.target.y;
      }
      this.sync();
    }, options);
    const release = () => { this.drag = null; };
    canvas.addEventListener('pointerup', release, options);
    canvas.addEventListener('pointercancel', release, options);
    canvas.addEventListener('lostpointercapture', release, options);
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * Math.exp(-event.deltaY * 0.001), 0.4, 3.5);
      this.camera.updateProjectionMatrix();
    }, { ...options, passive: false });
  }

  frame(width: number, height: number, elevation: number, reset = false): void {
    this.span = Math.max(11, (width + height) * 0.72);
    this.deckY = elevation;
    // Keep both the active deck and the lower hull in frame as the vessel grows upward.
    this.targetY = elevation - Math.max(0, elevation - 0.9) * 0.25;
    this.target.set((width - 1) / 2, this.targetY, (height - 1) / 2);
    if (reset) {
      this.azimuth = Math.PI / 4 + (this.preferredFacingLeft ? Math.PI : 0);
      this.polar = Math.PI / 3;
      // Match #11 portrait-phone framing: pull back so the full basin still fits.
      const phone = typeof window !== 'undefined'
        && window.matchMedia('(max-width: 900px) and (pointer: coarse)').matches;
      const portrait = phone && window.innerHeight > window.innerWidth;
      this.camera.zoom = portrait ? 0.64 : 1;
    }
    this.resize(this.width, this.height);
  }

  setDeck(elevation: number): void {
    this.targetY += (elevation - this.deckY) * 0.75;
    this.deckY = elevation;
  }

  isFacingLeft(): boolean { return Math.cos(this.azimuth) < 0; }

  setFacingLeft(facingLeft: boolean): void {
    this.preferredFacingLeft = facingLeft;
    this.azimuth = Math.PI / 4 + (facingLeft ? Math.PI : 0);
    this.sync();
  }

  flip(): boolean {
    this.setFacingLeft(!this.isFacingLeft());
    return this.preferredFacingLeft;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const aspect = this.width / this.height;
    this.camera.left = -this.span * aspect / 2;
    this.camera.right = this.span * aspect / 2;
    this.camera.top = this.span / 2;
    this.camera.bottom = -this.span / 2;
    this.camera.updateProjectionMatrix();
    this.sync();
  }

  update(dt: number): void {
    const diff = this.targetY - this.target.y;
    if (Math.abs(diff) > 0.001) {
      this.target.y += diff * Math.min(1, dt * 9);
      this.sync();
    }
  }

  private sync(): void {
    const distance = 40;
    this.camera.position.set(
      this.target.x + distance * Math.sin(this.polar) * Math.sin(this.azimuth),
      this.target.y + distance * Math.cos(this.polar),
      this.target.z + distance * Math.sin(this.polar) * Math.cos(this.azimuth)
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld(true);
  }

  isPanning(): boolean { return this.drag !== null; }
  dispose(): void { this.abort.abort(); }
}
