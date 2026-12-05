import * as Phaser from 'phaser';

export const OCEAN_FOAM_ART_KEY = 'cruise-foam-art';
const OCEAN_FOAM_KEY = 'cruise-foam-density';

/** Encode authored coverage and cell detail in a POT density map for WebGL1. */
export function prepareOceanFoam(scene: Phaser.Scene): string {
  if (scene.textures.exists(OCEAN_FOAM_KEY)) return OCEAN_FOAM_KEY;
  const source = scene.textures.get(OCEAN_FOAM_ART_KEY).getSourceImage() as HTMLImageElement;
  const texture = scene.textures.createCanvas(OCEAN_FOAM_KEY, 1024, 1024);
  if (!texture) throw new Error('Could not prepare the ocean foam detail');
  texture.getContext().drawImage(source, 0, 0, 1024, 1024);
  const context = texture.getContext();
  const pixels = context.getImageData(0, 0, 1024, 1024);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const luminance = (pixels.data[i] * 0.2126 + pixels.data[i + 1] * 0.7152 + pixels.data[i + 2] * 0.0722) / 255;
    // The authored cells live in luminance as well as coverage. Encoding
    // density explicitly avoids flattening every covered filament to white.
    const density = Math.round(pixels.data[i + 3] * Math.pow(luminance, 2.2));
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = density;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  texture.refresh();
  return OCEAN_FOAM_KEY;
}
