import * as Phaser from 'phaser';
import { HULL_KEEL_HEIGHT_PX } from '@/config/game.config';
import { SimSnapshot } from '@/sim/types';
import { IsometricProjection } from '@/utils/isometric';

/** One background draw: world-space harbor swells, lighting and hull reflections. */
const OCEAN_FRAGMENT = `
precision highp float;

uniform vec2 resolution;
uniform vec2 uWorldOrigin;
uniform vec2 uShipOrigin;
uniform vec2 uHullSize;
uniform float uOceanTime;
uniform float uOffshore;
uniform float uFacing;
varying vec2 fragCoord;

float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}

float fbm(vec2 p) {
    float value = 0.0, amplitude = 0.55;
    mat2 turn = mat2(1.6, -1.2, 1.2, 1.6);
    for (int i = 0; i < 4; i++) {
        value += amplitude * noise(p);
        p = turn * p + 13.7;
        amplitude *= 0.46;
    }
    return value;
}

// Analytic wave derivatives avoid repeated height-field sampling per pixel.
void wave(vec2 p, vec2 direction, float frequency, float amplitude,
          float speed, inout float height, inout vec2 slope) {
    vec2 k = normalize(direction) * frequency;
    float phase = dot(p, k) + uOceanTime * speed;
    float crest = sin(phase);
    height += amplitude * (crest + 0.18 * sin(phase * 2.0));
    slope += amplitude * k * (cos(phase) + 0.36 * cos(phase * 2.0));
}

float segmentDistance(vec2 p, vec2 a, vec2 b) {
    vec2 ab = b - a;
    return length(p - a - ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0));
}

void main() {
    vec2 screen = vec2(fragCoord.x, resolution.y - fragCoord.y);
    vec2 world = screen + uWorldOrigin;
    // Undo the isometric foreshortening before evaluating the water surface.
    vec2 plane = vec2(world.x, world.y * 2.0);
    vec2 p = plane / 116.0;
    vec2 warp = vec2(fbm(p * 0.55 + uOceanTime * 0.016),
                     fbm(p * 0.55 + 37.0 - uOceanTime * 0.012));
    p += (warp - 0.5) * 0.8;

    float height = 0.0;
    vec2 slope = vec2(0.0);
    wave(p, vec2(0.92, 0.38), 2.1, 0.19, -0.76, height, slope);
    wave(p, vec2(-0.48, 0.88), 3.3, 0.105, -1.07, height, slope);
    wave(p, vec2(0.82, 0.57), 5.7, 0.048, -1.39, height, slope);
    wave(p, vec2(-0.72, 0.69), 9.2, 0.023, -1.81, height, slope);
    wave(p + warp, vec2(0.98, -0.2), 16.8, 0.010, -2.12, height, slope);
    wave(p - warp, vec2(0.32, 0.95), 28.0, 0.0045, -2.73, height, slope);

    vec3 normal = normalize(vec3(-slope.x * 0.8, 1.0, -slope.y * 0.8));
    vec3 view = normalize(vec3(0.0, 1.0, 0.8));
    vec3 sun = normalize(vec3(-0.48, 0.86, 0.25));
    vec3 reflected = reflect(-view, normal);
    float fresnel = 0.025 + 0.975 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
    float cloud = fbm(reflected.xz * 3.3 + vec2(uOceanTime * 0.009, 4.0));
    vec3 sky = mix(vec3(0.29, 0.52, 0.65), vec3(0.75, 0.86, 0.86), cloud * 0.72);

    float depth = fbm(plane / 780.0 + 7.3);
    vec3 deep = mix(vec3(0.025, 0.19, 0.25), vec3(0.025, 0.105, 0.23), uOffshore);
    vec3 shallow = mix(vec3(0.055, 0.40, 0.40), vec3(0.05, 0.265, 0.39), uOffshore);
    vec3 water = mix(deep, shallow, smoothstep(0.15, 0.85, depth));
    water *= 0.87 + max(dot(normal, sun), 0.0) * 0.27 + height * 0.25;
    vec3 color = mix(water, sky, 0.12 + fresnel * 0.72);

    // Refracted light filaments are subtle in the harbor, absent in deep water.
    float caustic = pow(max(0.0, 1.0 - abs(sin(p.x * 5.0 + warp.y * 5.0)
                      + sin(p.y * 6.3 + warp.x * 5.0)) * 0.65), 7.0);
    color += vec3(0.14, 0.40, 0.28) * caustic * 0.055 * (1.0 - uOffshore);

    float specular = max(dot(normal, normalize(sun + view)), 0.0);
    float sunPath = 0.42 + 0.58 * exp(-pow((world.x + world.y * 0.5 - 450.0) / 750.0, 2.0));
    color += vec3(0.92, 0.89, 0.72) * (pow(specular, 85.0) * 0.32
             + pow(specular, 420.0) * 1.45) * sunPath;

    // Match the existing hull's six waterline vertices, including bow and stern.
    vec2 q = vec2((world.x - uShipOrigin.x) * uFacing,
                  (world.y - uShipOrigin.y) * 2.0);
    float w = uHullSize.x, h = uHullSize.y;
    vec2 top = vec2(0.0, -32.0);
    vec2 right = vec2(w * 32.0, (w - 1.0) * 32.0);
    vec2 bottom = vec2((w - h) * 32.0, (w + h - 1.0) * 32.0);
    vec2 left = vec2(-h * 32.0 - 4.0, (h - 1.0) * 32.0 - 8.0);
    vec2 bow = (right + bottom) * 0.5 + vec2(75.52, 63.52);
    vec2 stern = (top + left) * 0.5 - vec2(26.88, 26.88);
    float hull = min(min(segmentDistance(q, top, right), segmentDistance(q, right, bow)),
                     min(segmentDistance(q, bow, bottom), segmentDistance(q, bottom, left)));
    hull = min(hull, min(segmentDistance(q, left, stern), segmentDistance(q, stern, top)));
    float contact = exp(-hull / 19.0);
    float breakup = noise(q * 0.075 + vec2(uOceanTime * 0.25, -uOceanTime * 0.18));
    color *= 1.0 - contact * 0.28;
    color += vec3(0.025, 0.15, 0.12) * exp(-hull / 33.0);

    // Broken, refracted hull reflection on the two camera-facing sides.
    vec2 reflectionPoint = q - vec2(slope.x * 9.0, 15.0 + slope.y * 12.0);
    float reflectionDistance = min(segmentDistance(reflectionPoint, left, bottom),
                                   segmentDistance(reflectionPoint, bottom, bow));
    float reflection = exp(-reflectionDistance / 21.0) * (0.25 + 0.35 * breakup);
    color = mix(color, vec3(0.08, 0.17, 0.23), reflection);

    float lap = 2.3 + sin(uOceanTime * 1.7 + q.x * 0.035) * 1.3;
    float foam = (1.0 - smoothstep(lap, lap + 4.0, hull))
               * smoothstep(0.24, 0.65, breakup) * 0.3;
    color = mix(color, vec3(0.78, 0.92, 0.88), clamp(foam, 0.0, 0.86));

    // Gentle tone mapping keeps highlights bright without clipping the water.
    color = color / (vec3(1.0) + color * 0.22);
    gl_FragColor = vec4(color, 1.0);
}
`;

export class OceanRenderer {
  private readonly shader: Phaser.GameObjects.Shader;
  private oceanTime = 0;
  private offshore = 0;

  constructor(private readonly scene: Phaser.Scene, private readonly projection: IsometricProjection) {
    const source = new Phaser.Display.BaseShader('cruise-ocean', OCEAN_FRAGMENT, undefined, {
      uWorldOrigin: { type: '2f', value: { x: 0, y: 0 } },
      uShipOrigin: { type: '2f', value: { x: 0, y: 0 } },
      uHullSize: { type: '2f', value: { x: 10, y: 6 } },
      uOceanTime: { type: '1f', value: 0 },
      uOffshore: { type: '1f', value: 0 },
      uFacing: { type: '1f', value: -1 },
    });
    this.shader = scene.add.shader(source, 0, 0, 1280, 800).setOrigin(0, 0).setDepth(-4);
    this.fitCamera();
  }

  update(
    dt: number, snap: SimSnapshot, width: number, height: number, offsetX: number, baseOffsetY: number
  ): void {
    this.oceanTime += dt;
    const blend = 1 - Math.exp(-dt * 1.5);
    this.offshore += ((snap.inInternationalWaters ? 1 : 0) - this.offshore) * blend;

    this.fitCamera();
    this.shader
      .setUniform('uShipOrigin.value.x', offsetX)
      .setUniform('uShipOrigin.value.y', baseOffsetY + HULL_KEEL_HEIGHT_PX)
      .setUniform('uHullSize.value.x', width)
      .setUniform('uHullSize.value.y', height)
      .setUniform('uOceanTime.value', this.oceanTime)
      .setUniform('uOffshore.value', this.offshore)
      .setUniform('uFacing.value', this.projection.horizontalScale);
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
  }

  destroy(): void {
    this.shader.destroy();
  }
}
