import * as Phaser from 'phaser';

/**
 * Right-drag pan + wheel zoom.
 * Ported from parking-lot-tycoon `GridEditorController` camera subset.
 */
export class CameraController {
  private isDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private cameraStartX = 0;
  private cameraStartY = 0;
  private isRotating = false;
  private rotateStartX = 0;
  private cameraStartRotation = 0;
  private currentRotation = 0;
  private readonly minZoom = 0.5;
  private readonly maxZoom = 2.0;
  private readonly zoomStep = 0.1;
  private readonly rotateSpeed = 0.006;

  constructor(
    private readonly getCamera: () => Phaser.Cameras.Scene2D.Camera,
    private readonly getInput: () => Phaser.Input.InputPlugin
  ) {}

  init(): void {
    const input = this.getInput();
    input.on('pointerdown', this.onPointerDown);
    input.on('pointerup', this.onPointerUp);
    input.on('pointermove', this.onPointerMove);
    input.on('wheel', this.onWheel);
  }

  dispose(): void {
    const input = this.getInput();
    input.off('pointerdown', this.onPointerDown);
    input.off('pointerup', this.onPointerUp);
    input.off('pointermove', this.onPointerMove);
    input.off('wheel', this.onWheel);
  }

  isPanning(): boolean {
    return this.isDragging || this.isRotating;
  }

  /** True while a middle-drag or Ctrl+left-drag orbit is in progress. */
  isRotatingView(): boolean {
    return this.isRotating;
  }

  /** Snap the isometric view back to its default orientation. */
  resetRotation(): void {
    this.currentRotation = 0;
    this.getCamera().setRotation(0);
  }

  /** Rotate the view by a fixed step (keyboard / HUD buttons). */
  rotateBy(delta: number): void {
    this.currentRotation = Phaser.Math.Angle.Wrap(this.currentRotation + delta);
    this.getCamera().setRotation(this.currentRotation);
  }

  /**
   * Middle-drag orbits the view. Ctrl (or Cmd) + left-drag does the same for
   * trackpads and mice without a usable middle button.
   */
  private isRotateGesture(pointer: Phaser.Input.Pointer): boolean {
    const event = pointer.event as MouseEvent | undefined;
    const modifier = Boolean(event?.ctrlKey || event?.metaKey);
    return pointer.middleButtonDown() || (modifier && pointer.leftButtonDown());
  }

  private readonly onPointerDown = (pointer: Phaser.Input.Pointer): void => {
    // Middle-drag / Ctrl+left-drag orbits the whole isometric view; R resets it.
    if (this.isRotateGesture(pointer)) {
      this.isRotating = true;
      this.rotateStartX = pointer.x;
      this.cameraStartRotation = this.currentRotation;
      return;
    }
    if (!pointer.rightButtonDown()) return;
    const camera = this.getCamera();
    this.isDragging = true;
    this.dragStartX = pointer.x;
    this.dragStartY = pointer.y;
    this.cameraStartX = camera.scrollX;
    this.cameraStartY = camera.scrollY;
  };

  private readonly onPointerUp = (): void => {
    this.isDragging = false;
    this.isRotating = false;
  };

  private readonly onPointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (this.isRotating) {
      if (this.isRotateGesture(pointer)) {
        const camera = this.getCamera();
        this.currentRotation =
          this.cameraStartRotation + (pointer.x - this.rotateStartX) * this.rotateSpeed;
        camera.setRotation(this.currentRotation);
        return;
      }
      // Button or modifier released mid-drag — stop orbiting.
      this.isRotating = false;
    }
    if (!this.isDragging || !pointer.rightButtonDown()) return;
    const camera = this.getCamera();
    const deltaX = pointer.x - this.dragStartX;
    const deltaY = pointer.y - this.dragStartY;
    camera.setScroll(this.cameraStartX - deltaX, this.cameraStartY - deltaY);
  };

  private readonly onWheel = (
    _p: Phaser.Input.Pointer,
    _g: Phaser.GameObjects.GameObject[],
    _dx: number,
    deltaY: number,
    _dz: number
  ): void => {
    const camera = this.getCamera();
    const zoomDelta = deltaY > 0 ? -this.zoomStep : this.zoomStep;
    camera.setZoom(Phaser.Math.Clamp(camera.zoom + zoomDelta, this.minZoom, this.maxZoom));
  };
}
