import * as Phaser from 'phaser';

// Water-side edges of the painted seawalls, in each original 1672 x 941 image.
// The inset and soft edge keep the railings, roof and concrete completely still.
const CORE_SHORE = [[825, -8], [1050, 81], [1672, 326]];
const OUTER_SHORE = [[55, -8], [244, 56], [490, 160], [735, 217], [900, 278], [1672, 585]];
const PIPELINE_KEY = 'pier-9-water';

function shoreFunction(name: string, points: number[][]): string {
  return `float ${name}(float x) {\n${points.slice(1).map(([x, y], i) => {
    const [px, py] = points[i];
    return `if (x < ${x.toFixed(1)}) return mix(${py.toFixed(1)}, ${y.toFixed(1)},
      clamp((x - ${px.toFixed(1)}) / ${(x - px).toFixed(1)}, 0.0, 1.0));`;
  }).join('\n')}\nreturn ${points[points.length - 1][1].toFixed(1)};\n}`;
}

const WATER_FRAGMENT = `
precision highp float;
uniform sampler2D uMainSampler;
uniform vec2 uTextureSize;
uniform float uWaterTime;
uniform float uCore;
uniform float uReverse;
varying vec2 outTexCoord;
varying vec4 outTint;
${shoreFunction('coreShore', CORE_SHORE)}
${shoreFunction('outerShore', OUTER_SHORE)}

void main() {
    vec2 uv = outTexCoord;
    vec2 p = vec2(mix(uv.x, 1.0 - uv.x, uReverse), uv.y) * vec2(1672.0, 941.0);
    float shore = mix(outerShore(p.x), coreShore(p.x), uCore);
    float water = smoothstep(0.0, 12.0, shore - p.y);
    vec4 original = texture2D(uMainSampler, uv);
    vec4 tint = vec4(outTint.bgr * outTint.a, outTint.a);
    if (water <= 0.0) {
        gl_FragColor = original * tint;
        return;
    }
    // Keep the flow continuous where the sharp original fades into the outpaint.
    vec2 scale = mix(vec2(1.0), vec2(0.439670764, 0.435948609), uCore);
    vec2 q = p * scale + vec2(470.7952113, 254.2358738) * uCore;
    float t = uWaterTime;
    vec2 ripple = vec2(
        sin(q.y * 0.16 + q.x * 0.025 - t * 1.3) * 1.5
          + sin(q.y * 0.31 - q.x * 0.018 + t * 1.7) * 0.6,
        sin(q.x * 0.075 + q.y * 0.04 - t * 1.05) * 0.7);
    vec2 displacement = ripple / scale / vec2(1672.0, 941.0);
    displacement.x *= mix(1.0, -1.0, uReverse);
    vec2 sampleUV = clamp(uv + displacement * water,
        0.5 / uTextureSize, 1.0 - 0.5 / uTextureSize);
    vec4 displaced = texture2D(uMainSampler, sampleUV);
    vec3 color = displaced.rgb * original.a / max(displaced.a, 0.001);
    float shimmer = sin(q.y * 0.21 + q.x * 0.035 - t * 1.6)
                  * sin(q.x * 0.063 - q.y * 0.09 + t * 0.8);
    color *= 1.0 + shimmer * water * 0.09;
    // Preserve the original edge alpha so the two painted layers still blend.
    gl_FragColor = vec4(color, original.a) * tint;
}
`;

class DrydockWaterPipeline extends Phaser.Renderer.WebGL.Pipelines.SinglePipeline {
  waterTime = 0;

  constructor(game: Phaser.Game) {
    super({ game, fragShader: WATER_FRAGMENT });
  }

  onBind(gameObject?: Phaser.GameObjects.GameObject): void {
    if (!gameObject) return;
    const image = gameObject as Phaser.GameObjects.Image;
    // Both background layers share this pipeline, but need separate shorelines.
    this.flush();
    this.set2f('uTextureSize', image.width, image.height);
    this.set1f('uWaterTime', this.waterTime);
    this.set1f('uCore', (image.pipelineData as { drydockCore: boolean }).drydockCore ? 1 : 0);
    this.set1f('uReverse', image.texture.key.endsWith('-reverse') ? 1 : 0);
  }

  destroy(): this {
    // Phaser 3.90 tries to destroy -1 locations for optimized-out attributes.
    for (const shader of this.shaders) {
      shader.attributes = shader.attributes.filter(attribute => attribute.location !== -1);
    }
    return super.destroy();
  }
}

interface CanvasWater {
  texture: Phaser.Textures.CanvasTexture;
  mask: HTMLCanvasElement;
  source: HTMLCanvasElement | HTMLImageElement;
  core: boolean;
  reverse: boolean;
}

/** Animate the existing painted water in place, including Canvas-only devices. */
export class DrydockWaterRenderer {
  private pipeline: DrydockWaterPipeline | null = null;
  private readonly canvasWater = new Map<string, CanvasWater>();
  private time = 0;
  private lastCanvasFrame = -1;

  constructor(private readonly scene: Phaser.Scene, private readonly layers: Phaser.GameObjects.Image[]) {
    if (scene.game.renderer.type === Phaser.WEBGL) {
      const renderer = scene.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
      this.pipeline = new DrydockWaterPipeline(scene.game);
      renderer.pipelines.add(PIPELINE_KEY, this.pipeline);
      layers.forEach((image, i) => image.setPipeline(this.pipeline!, { drydockCore: i === 1 }));
    }
  }

  update(dt: number): void {
    this.time += dt;
    if (this.pipeline) {
      this.pipeline.waterTime = this.time;
      return;
    }
    // Canvas needs no GPU uploads. Redraw only the water, at a capped 24 Hz.
    const frame = Math.floor(this.time * 24);
    this.layers.forEach((image, i) => {
      const key = image.texture.key;
      let water = this.canvasWater.get(key);
      const created = !water;
      if (!water) {
        water = this.createCanvasWater(key, i === 1);
        this.canvasWater.set(key, water);
      }
      if (created || frame !== this.lastCanvasFrame) this.drawCanvasWater(water);
      image.setTexture(water.texture.key);
    });
    this.lastCanvasFrame = frame;
  }

  destroy(): void {
    if (this.pipeline) {
      this.layers.forEach(image => image.resetPipeline());
      const renderer = this.scene.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
      renderer.pipelines.remove(PIPELINE_KEY);
      this.pipeline.destroy();
      this.pipeline = null;
    }
    for (const { texture } of this.canvasWater.values()) this.scene.textures.remove(texture.key);
    this.canvasWater.clear();
  }

  private createCanvasWater(key: string, core: boolean): CanvasWater {
    const source = this.scene.textures.get(key).getSourceImage() as HTMLCanvasElement | HTMLImageElement;
    const texture = this.scene.textures.createCanvas(`${key}-water`, source.width, source.height);
    if (!texture) throw new Error('Could not prepare the animated drydock water');
    const mask = document.createElement('canvas');
    mask.width = source.width;
    mask.height = source.height;
    const ctx = mask.getContext('2d')!;
    const reverse = key.endsWith('-reverse');
    if (reverse) { ctx.translate(mask.width, 0); ctx.scale(-1, 1); }
    ctx.scale(mask.width / 1672, mask.height / 941);
    const points = core ? CORE_SHORE : OUTER_SHORE;
    // Match the shader's soft shoreline; original alpha is applied after warping.
    for (let x = 0; x < 1672; x++) {
      const i = Math.max(0, points.findIndex(point => point[0] > x) - 1);
      const [x0, y0] = points[i], [x1, y1] = points[i + 1];
      const y = y0 + (y1 - y0) * Phaser.Math.Clamp((x - x0) / (x1 - x0), 0, 1);
      const fade = ctx.createLinearGradient(0, y - 12, 0, y);
      fade.addColorStop(0, 'white');
      fade.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(x, 0, 1, Math.max(0, y));
    }
    return { texture, mask, source, core, reverse };
  }

  private drawCanvasWater({ texture, mask, source, core, reverse }: CanvasWater): void {
    const ctx = texture.getContext(), w = texture.width, h = texture.height;
    const scale = core ? 0.439670764 : 1;
    ctx.clearRect(0, 0, w, h);
    for (let y = 0; y < h * (core ? 0.36 : 0.64); y += 2) {
      const qy = y * 941 / h * scale + (core ? 254.2358738 : 0);
      const shift = (Math.sin(qy * 0.16 - this.time * 1.3) * 1.5
        + Math.sin(qy * 0.31 + this.time * 1.7) * 0.6) / scale * w / 1672;
      ctx.drawImage(source, 0, y, w, 2, shift * (reverse ? -1 : 1), y, w, 2);
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0);
    // The underlying unwarped image fills all pixels outside the water mask.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(source, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
}
