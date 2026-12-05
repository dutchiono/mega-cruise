import * as Phaser from 'phaser';
import { SimSnapshot } from '@/sim/types';
import { IsometricProjection, Point2D } from '@/utils/isometric';
import { ShipWaterMotion } from '@/systems/ShipWaterMotion';
import { OCEAN_FRAGMENT, OCEAN_VERTEX } from '@/systems/OceanSurfaceShader';
import { prepareOceanFoam } from '@/systems/OceanFoamTexture';

export class OceanRenderer {
  private readonly shader: Phaser.GameObjects.Shader;
  private offshore = 0;
  private lastContour: Point2D[] | null = null;

  constructor(private readonly scene: Phaser.Scene, private readonly projection: IsometricProjection) {
    const source = new Phaser.Display.BaseShader('cruise-ocean', OCEAN_FRAGMENT, OCEAN_VERTEX, {
      uWorldOrigin: { type: '2f', value: { x: 0, y: 0 } },
      uShipOrigin: { type: '2f', value: { x: 0, y: 0 } },
      uHullContour: { type: '2fv', value: new Float32Array(64) },
      uHullBounds: { type: '4fv', value: new Float32Array(4) },
      uStern: { type: '2f', value: { x: 0, y: 0 } },
      uWakeOrigin: { type: '2f', value: { x: 0, y: 0 } },
      uBow: { type: '2f', value: { x: 1, y: 1 } },
      uBeam: { type: '1f', value: 100 },
      uShipLength: { type: '1f', value: 500 },
      uOceanTime: { type: '1f', value: 0 },
      uWakeTime: { type: '1f', value: 0 },
      uTravel: { type: '1f', value: 0 },
      uSpeed: { type: '1f', value: 0 },
      uWakeStrength: { type: '1f', value: 0 },
      uWakeReach: { type: '1f', value: 0 },
      uPixelWorld: { type: '1f', value: 1 },
      uOffshore: { type: '1f', value: 0 },
      uFacing: { type: '1f', value: -1 },
    });
    this.shader = scene.add.shader(source, 0, 0, 1280, 800, [prepareOceanFoam(scene)])
      .setOrigin(0, 0).setDepth(-4);
    this.fitCamera();
  }

  update(
    dt: number, snap: SimSnapshot, offsetX: number, offsetY: number, contour: Point2D[],
    motion: ShipWaterMotion
  ): void {
    const blend = 1 - Math.exp(-dt * 1.5);
    this.offshore += ((snap.inInternationalWaters ? 1 : 0) - this.offshore) * blend;
    if (contour !== this.lastContour && contour.length === 32) {
      this.lastContour = contour;
      this.shader.setUniform('uHullContour.value', new Float32Array(contour.flatMap(p => [p.x, p.y * 2])));
      const hull = motion.geometry;
      if (hull) {
        this.shader.setUniform('uHullBounds.value', new Float32Array([hull.minX, hull.minY, hull.maxX, hull.maxY]))
          .setUniform('uStern.value.x', hull.stern.x).setUniform('uStern.value.y', hull.stern.y)
          .setUniform('uWakeOrigin.value.x', hull.wakeOrigin.x).setUniform('uWakeOrigin.value.y', hull.wakeOrigin.y)
          .setUniform('uBow.value.x', hull.bow.x).setUniform('uBow.value.y', hull.bow.y)
          .setUniform('uBeam.value', hull.beam).setUniform('uShipLength.value', hull.length);
      }
    }

    this.fitCamera();
    this.shader
      .setUniform('uShipOrigin.value.x', offsetX)
      .setUniform('uShipOrigin.value.y', offsetY)
      .setUniform('uOceanTime.value', motion.seaTime)
      .setUniform('uWakeTime.value', motion.wakeTime)
      .setUniform('uTravel.value', motion.travel)
      .setUniform('uSpeed.value', motion.speed)
      .setUniform('uWakeStrength.value', motion.wakeStrength)
      .setUniform('uWakeReach.value', motion.wakeReach)
      .setUniform('uOffshore.value', this.offshore)
      .setUniform('uFacing.value', this.projection.horizontalScale);
  }

  setVisible(visible: boolean): void {
    this.shader.setVisible(visible);
  }

  /** Cover the viewport at every pan/zoom without stretching the wave field. */
  fitCamera(): void {
    const camera = this.scene.cameras.main;
    const width = camera.width / camera.zoom;
    const height = camera.height / camera.zoom;
    const x = camera.scrollX + camera.width * camera.originX - width * camera.originX;
    const y = camera.scrollY + camera.height * camera.originY - height * camera.originY;
    this.shader.setPosition(x, y).setSize(width, height);
    this.shader.setUniform('uWorldOrigin.value.x', x).setUniform('uWorldOrigin.value.y', y);
    this.shader.setUniform('uPixelWorld.value', 1 / camera.zoom);
  }

  destroy(): void {
    this.shader.destroy();
  }
}
