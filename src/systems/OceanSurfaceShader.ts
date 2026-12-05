// Layered analytic wave normals: GPU Gems, Effective Water Simulation from Physical Models.
// https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models
import { WATER_NOISE_GLSL } from '@/systems/WaterNoiseGLSL';
import { WAKE_SHAPE } from '@/systems/ShipWaterMotion';

// Preserve world-coordinate precision at wide zooms and during long pans.
export const OCEAN_VERTEX = `
precision highp float;
uniform mat4 uProjectionMatrix;
uniform mat4 uViewMatrix;
uniform vec2 uResolution;
attribute vec2 inPosition;
varying vec2 fragCoord;
void main() {
    gl_Position = uProjectionMatrix * uViewMatrix * vec4(inPosition, 1.0, 1.0);
    fragCoord = vec2(inPosition.x, uResolution.y - inPosition.y);
}
`;

export const OCEAN_FRAGMENT = `
precision highp float;
uniform vec2 resolution;
uniform sampler2D iChannel0;
uniform vec2 uWorldOrigin;
uniform vec2 uShipOrigin;
uniform vec2 uHullContour[32];
uniform vec4 uHullBounds;
uniform vec2 uStern;
uniform vec2 uWakeOrigin;
uniform vec2 uBow;
uniform float uBeam;
uniform float uShipLength;
uniform float uOceanTime;
uniform float uWakeTime;
uniform float uTravel;
uniform float uSpeed;
uniform float uWakeStrength;
uniform float uWakeReach;
uniform float uOffshore;
uniform float uFacing;
uniform float uPixelWorld;
varying vec2 fragCoord;

${WATER_NOISE_GLSL}

float noise(vec2 p) {
    vec2 gradient;
    return 0.5 + 0.5 * flowNoise(p, 0.0, gradient);
}

float fbm(vec2 p) {
    float value = noise(p) * 0.57;
    p = mat2(1.62, -1.17, 1.17, 1.62) * p + 13.7;
    value += noise(p) * 0.28;
    p = mat2(1.62, -1.17, 1.17, 1.62) * p + 9.2;
    return value + noise(p) * 0.15;
}

// A physical height gradient, transformed back from the wind basis before
// lighting. No repeated UV tiles or rotated normals in the wrong coordinate frame.
vec2 surfaceRipples(vec2 plane) {
    const vec2 wind = vec2(0.8660254, 0.5);
    const vec2 crosswind = vec2(-0.5, 0.8660254);
    const vec2 secondWind = vec2(0.6946584, 0.7193398);
    const vec2 secondCross = vec2(-0.7193398, 0.6946584);
    const vec2 thirdWind = vec2(0.9902681, 0.1391731);
    const vec2 thirdCross = vec2(-0.1391731, 0.9902681);
    vec2 p = vec2(dot(plane, wind), dot(plane, crosswind));
    vec2 p1 = vec2(dot(plane, secondWind), dot(plane, secondCross));
    vec2 p2 = vec2(dot(plane, thirdWind), dot(plane, thirdCross));
    vec2 g0, g1, g2;
    flowNoise(p * vec2(0.039, 0.026) + vec2(-uOceanTime * 0.08, 3.7), uOceanTime * 0.12, g0);
    flowNoise(p1 * vec2(0.091, 0.062) + vec2(uOceanTime * 0.06, 17.3), -uOceanTime * 0.19, g1);
    flowNoise(p2 * vec2(0.213, 0.137) + vec2(31.1, -uOceanTime * 0.09), uOceanTime * 0.23, g2);
    vec2 a = g0 * vec2(0.039, 0.026) * 0.95;
    vec2 b = g1 * vec2(0.091, 0.062) * 0.18;
    vec2 c = g2 * vec2(0.213, 0.137) * 0.04
           * (1.0 - smoothstep(0.4, 1.4, 0.213 * uPixelWorld));
    vec2 ripples = wind * a.x + crosswind * a.y + secondWind * b.x + secondCross * b.y
                 + thirdWind * c.x + thirdCross * c.y;
    // Irregular gradient noise supplies capillary detail without straight
    // periodic cosine rails across the entire surface.
    return ripples;
}

void wave(vec2 p, vec2 direction, float frequency, float amplitude,
          float speed, float phaseOffset, inout float height, inout vec2 slope) {
    vec2 normal = normalize(direction), tangent = vec2(-normal.y, normal.x);
    vec2 band = vec2(dot(p, normal), dot(p, tangent));
    // A swell is a bent packet with a changing lifetime, rather than an
    // infinite straight sine stripe. Different phases prevent parallel bars.
    vec2 bendGradient, packetGradient;
    float bend = flowNoise(band * vec2(0.48, 0.34)
        + phaseOffset * vec2(7.1, 3.7), uOceanTime * 0.017, bendGradient);
    float phase = band.x * frequency + bend * 0.65 - uOceanTime * speed + phaseOffset;
    vec2 phaseGradient = normal * (frequency + bendGradient.x * 0.48 * 0.65)
                       + tangent * (bendGradient.y * 0.34 * 0.65);
    float packet = flowNoise(band * vec2(0.23, 0.31)
        + phaseOffset * vec2(11.3, -5.9), -uOceanTime * 0.011, packetGradient);
    float t = clamp((packet + 0.55) / 1.1, 0.0, 1.0);
    float envelope = 0.15 + 0.85 * t * t * (3.0 - 2.0 * t);
    vec2 envelopeGradient = (normal * packetGradient.x * 0.23 + tangent * packetGradient.y * 0.31)
                          * (0.85 * 6.0 * t * (1.0 - t) / 1.1);
    // Suppress waves smaller than a pixel as the camera zooms out.
    float filter = 1.0 - smoothstep(0.65, 2.8, frequency * uPixelWorld / 120.0);
    float crest = sin(phase);
    float profile = crest + 0.22 * sin(phase * 2.0);
    height += amplitude * profile * envelope * filter;
    slope += amplitude * (phaseGradient * (cos(phase) + 0.44 * cos(phase * 2.0)) * envelope
                          + envelopeGradient * profile) * filter;
}

float gaussian(float distance, float width) {
    float x = distance / max(width, 0.5);
    return exp(-x * x);
}

// Physical, isotropic detail scale: a round foam cell stays round in the water
// plane. Independent warped samples conceal the source's non-seamless edges.
float foamDensity(vec2 flow) {
    vec2 deform = vec2(noise(flow * 0.013 + 9.7), noise(flow * 0.011 - 13.9)) - 0.5;
    vec2 uv0 = (flow + deform * 7.0) / 103.0 + vec2(0.13, 0.37);
    vec2 uv1 = mat2(0.8, -0.6, 0.6, 0.8) * (flow - deform * 5.0) / 67.0 + vec2(0.53, 0.19);
    float a = pow(texture2D(iChannel0, fract(uv0)).r, 0.9);
    float b = pow(texture2D(iChannel0, fract(uv1)).r, 0.9);
    return a * 0.67 + b * 0.33;
}

// Output: entrained bubbles, surface foam and pressure-wave slope.
vec4 shipWake(vec2 q, vec2 forward, vec2 across) {
    if (uWakeStrength < 0.001) return vec4(0.0);
    vec2 sternPoint = q - uWakeOrigin;
    float aft = -dot(sternPoint, forward);
    float side = dot(sternPoint, across);
    float length = uShipLength * 2.1;
    float downstream = max(0.0, aft);
    float fade = exp(-downstream / (uShipLength * 1.10))
               * (1.0 - smoothstep(length * 0.65, length, downstream));
    float reach = 1.0 - smoothstep(max(0.0, uWakeReach - uBeam * 0.5),
                                 max(1.0, uWakeReach), downstream);
    float start = smoothstep(-uBeam * 0.12, uBeam * 0.12, aft);
    float bubbles = 0.0, foam = 0.0;
    vec2 pressure = vec2(0.0);
    if (aft > -uBeam * 0.15 && aft < min(length, uWakeReach) + uBeam
        && abs(side) < uBeam * 0.65 + downstream * 0.45) {
        vec2 flow = vec2(side, aft - uTravel);
        float eddies = fbm(flow * 0.009 + 21.3);
        float age = downstream / uShipLength;
        float width = uBeam * 0.11 + sqrt(downstream) * 1.45;
        float ragged = (noise(flow * 0.018) - 0.5) * 0.50;
        float washCenter = uBeam * ${(WAKE_SHAPE.upperSide + WAKE_SHAPE.lowerSide) / 2};
        float wash = 1.0 - smoothstep(0.50, 1.20, abs(side - washCenter) / width + ragged);
        // The near propeller attaches farther down the painted stern, at the
        // requested aft corner. Both streams retain the hull's travel heading.
        float jetWidth = uBeam * ${WAKE_SHAPE.width} + downstream * ${WAKE_SHAPE.spread};
        float bend = uBeam * sin(aft * 0.018 - uWakeTime * 0.80) * 0.008
                   * smoothstep(0.0, uShipLength * 0.3, downstream);
        float leftSide = side - uBeam * ${WAKE_SHAPE.upperSide} + bend;
        float rightSide = side - uBeam * ${WAKE_SHAPE.lowerSide} - bend;
        float leftJet = gaussian(leftSide, jetWidth);
        float rightJet = gaussian(rightSide, jetWidth);
        float leftLace = foamDensity(vec2(leftSide, aft - uTravel));
        float rightLace = foamDensity(vec2(rightSide + 47.7, aft - uTravel + 113.7));
        float lace = leftLace * 0.5 + rightLace * 0.5;
        float fresh = exp(-age / 0.56) * (1.0 - smoothstep(0.95, 1.65, age));
        float patches = smoothstep(0.25 + min(age, 1.0) * 0.23, 0.72, eddies);
        float jetBubbles = gaussian(leftSide, jetWidth * 1.6) + gaussian(rightSide, jetWidth * 1.6);
        bubbles = min(1.0, jetBubbles * 0.44 + wash * 0.12) * fade * start * reach;
        foam = (leftJet * leftLace + rightJet * rightLace) * 1.45 * fresh * start * reach
             * (0.55 + patches * 0.45);
        // Newly entrained air is dense at each screw. The photographed lace
        // takes over as the two independent streams disperse downstream.
        float freshCores = gaussian(leftSide, jetWidth * 0.65)
                         + gaussian(rightSide, jetWidth * 0.65);
        foam += freshCores * (0.48 + lace * 0.52) * exp(-age / 0.46) * start * reach * 0.95;
        foam += wash * lace * fresh * smoothstep(0.5, 1.0, age) * start * reach * 0.07;

        // Diverging wave trains spread within the deep-water Kelvin envelope.
        float edge = abs(side) - uBeam * 0.22 - downstream * 0.35355;
        float envelope = gaussian(edge, 12.0 + downstream * 0.032);
        float phase = (downstream - abs(side) * 1.65) * 0.085 - uWakeTime * 2.7;
        float ridges = pow(max(0.0, sin(phase + eddies * 2.5)), 8.0);
        float divergent = envelope * fade * start * reach;
        foam += divergent * ridges * smoothstep(0.78, 0.98, lace) * 0.045;
        bubbles += divergent * 0.035;
        pressure += across * sign(side) * divergent * cos(phase) * 0.065;

        // Broken transverse crests, with a broad fading trail between them.
        float crossPhase = downstream * 0.048 + side * side / max(150.0, downstream * 22.0)
                         - uWakeTime * 2.1 + eddies * 2.0;
        float transverse = pow(max(0.0, sin(crossPhase)), 12.0) * wash * fade * start * reach;
        foam += transverse * lace * 0.055;
        pressure += forward * transverse * cos(crossPhase) * 0.055;
    }
    return vec4(bubbles, foam, pressure) * uWakeStrength;
}

vec3 skyRadiance(vec3 direction) {
    float elevation = clamp(direction.y, 0.0, 1.0);
    vec3 sky = mix(vec3(0.32, 0.46, 0.55), vec3(0.045, 0.13, 0.26), pow(elevation, 0.55));
    vec2 cloudPoint = direction.xz / (0.35 + abs(direction.y));
    float cloud = smoothstep(0.48, 0.78, fbm(cloudPoint * 3.0 + vec2(uOceanTime * 0.009, 7.0)));
    sky = mix(sky, vec3(0.58, 0.64, 0.67), cloud * 0.28);
    return sky;
}

float sunReflection(vec3 n, vec3 view, vec3 light, float roughness) {
    vec3 halfVector = normalize(light + view);
    float nh = max(0.0, dot(n, halfVector));
    float nv = max(0.02, dot(n, view)), nl = max(0.02, dot(n, light));
    float alpha = roughness * roughness;
    float a2 = alpha * alpha;
    float denominator = nh * nh * (a2 - 1.0) + 1.0;
    float distribution = a2 / max(0.00001, 3.141593 * denominator * denominator);
    float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
    float visibility = 1.0 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k));
    float fresnel = 0.0204 + 0.9796 * pow(1.0 - max(0.0, dot(view, halfVector)), 5.0);
    return distribution * fresnel * visibility * nl * 0.25;
}

void main() {
    vec2 world = vec2(fragCoord.x, resolution.y - fragCoord.y) + uWorldOrigin;
    vec2 q = vec2((world.x - uShipOrigin.x) * uFacing, (world.y - uShipOrigin.y) * 2.0);
    vec2 forward = normalize(uBow - uStern);
    vec2 across = vec2(-forward.y, forward.x);
    vec4 wake = shipWake(q, forward, across);
    // Rotate the complete material, including swell, ripples, color variation
    // and foam detail, into the wake frame. The old dominant crest direction
    // was fixed on screen at 43 degrees; translation alone could not align it.
    vec2 alongWater = forward * vec2(uFacing, 1.0);
    vec2 acrossWater = vec2(-alongWater.y, alongWater.x);
    vec2 sourceNormal = normalize(vec2(0.88, 0.47));
    vec2 sourceTangent = vec2(-sourceNormal.y, sourceNormal.x);
    vec2 worldPlane = vec2(world.x, world.y * 2.0) + alongWater * uTravel;
    vec2 plane = sourceNormal * dot(worldPlane, acrossWater)
               + sourceTangent * dot(worldPlane, alongWater);
    vec2 p = plane / 120.0;
    vec2 warp = vec2(noise(p * 0.73 + uOceanTime * 0.015),
                     noise(p * 0.68 + 37.0 - uOceanTime * 0.011));
    p += (warp - 0.5) * 0.35;
    float height = 0.0;
    vec2 slope = vec2(0.0);
    wave(p, vec2(0.88, 0.47), 1.137, 0.14, 0.53, 0.4, height, slope);
    wave(p, vec2(0.8480481, 0.5299193), 1.793, 0.062, 0.76, 2.7, height, slope);
    wave(p, vec2(0.9135455, 0.4067366), 2.819, 0.024, 0.98, 4.1, height, slope);
    float group = 0.88 + noise(plane / 620.0 + 9.4) * 0.24;
    slope *= group * 0.55;
    vec2 swellWorld = acrossWater * dot(slope, sourceNormal) + alongWater * dot(slope, sourceTangent);
    vec3 swellNormal = normalize(vec3(-swellWorld.x * 0.65, 1.0, -swellWorld.y * 0.65));
    slope += surfaceRipples(plane);
    // Derivatives are in material coordinates; rotate them once for lighting.
    slope = acrossWater * dot(slope, sourceNormal) + alongWater * dot(slope, sourceTangent);
    // Isometric views are oblique: grazing facets reflect much more sky.
    slope += wake.zw * vec2(uFacing, 1.0);
    vec3 normal = normalize(vec3(-slope.x * 0.65, 1.0, -slope.y * 0.65));
    vec3 view = normalize(vec3(0.0, 0.58, 1.0));
    vec3 sun = normalize(vec3(-0.16, 0.56, -0.813));
    float fresnel = 0.0204 + 0.9796 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
    float depth = noise(plane / 1800.0 + 4.3);
    vec3 deep = mix(vec3(0.005, 0.035, 0.068), vec3(0.003, 0.022, 0.052), uOffshore);
    vec3 scattered = mix(vec3(0.009, 0.055, 0.076), vec3(0.005, 0.035, 0.066), uOffshore);
    vec3 water = mix(deep, scattered, depth * 0.25);
    water *= 0.84 + max(dot(swellNormal, sun), 0.0) * 0.20;
    water += vec3(0.001, 0.006, 0.008) * smoothstep(-0.02, 0.20, height);
    vec3 color = mix(water, skyRadiance(reflect(-view, normal)), fresnel);
    float roughness = 0.25 + min(0.045, uPixelWorld * 0.009);
    float sunGlint = sunReflection(normal, view, sun, roughness);
    color += vec3(1.0, 0.94, 0.82) * min(1.5, sunGlint * 0.32);

    // Sparse wind-driven whitecaps break up crests without a repeated foam tile.
    float whitecap = smoothstep(0.44, 0.65, height * group)
                   * smoothstep(0.62, 0.90, noise(plane * 0.045 - uOceanTime * 0.32));
    color = mix(color, vec3(0.40, 0.57, 0.62), whitecap * 0.16);

    // Only trace the contour close to the ship, rather than 31 segments per sea pixel.
    if (q.x > uHullBounds.x - 95.0 && q.x < uHullBounds.z + 95.0
        && q.y > uHullBounds.y - 70.0 && q.y < uHullBounds.w + 110.0) {
        float hull = 10000.0;
        vec2 nearest = q;
        for (int i = 0; i < 31; i++) {
            vec2 a = uHullContour[i], ab = uHullContour[i + 1] - a;
            float t = clamp(dot(q - a, ab) / max(0.001, dot(ab, ab)), 0.0, 1.0);
            vec2 point = a + ab * t;
            float distance = length(q - point);
            if (distance < hull) { hull = distance; nearest = point; }
        }
        float breakup = noise(q * 0.12 + vec2(-uWakeTime * 1.7, uWakeTime * 0.6));
        color *= 1.0 - exp(-hull / 12.0) * 0.48;
        float reflection = exp(-hull / 33.0) * (0.12 + breakup * 0.16);
        color = mix(color, vec3(0.013, 0.028, 0.043), reflection);
        float progress = dot(nearest - uStern, forward) / uShipLength;
        float lowerSide = dot(nearest - uBow, across);
        float visibleBow = smoothstep(0.0, uBeam * 0.055, lowerSide);
        float bow = smoothstep(0.58, 0.94, progress) * visibleBow;
        float contact = (1.0 - smoothstep(1.5, 15.0, hull)) * bow * uSpeed * uWakeStrength;
        vec2 bowFlow = vec2(dot(nearest, across), dot(nearest, forward) - uTravel);
        float froth = foamDensity(bowFlow);
        float contactPatch = 0.30 + 0.70 * smoothstep(0.25, 0.78,
            noise(nearest * 0.075 + vec2(-uWakeTime * 0.65, uWakeTime * 0.23)));
        // A rolling, broken bow crest grows directly out of the measured keel.
        // The broader blue shoulder remains visible underneath the white froth.
        wake.y += contact * contactPatch * (0.65 + froth * 0.65);
        wake.x += exp(-hull / 23.0) * bow * uSpeed * uWakeStrength * 0.42;
    }

    // Aerated water is visible below the broken, high-frequency surface froth.
    color = mix(color, vec3(0.026, 0.115, 0.15), clamp(wake.x * 0.52, 0.0, 0.35));
    color = mix(color, vec3(0.70, 0.80, 0.82), clamp(wake.y * 1.65, 0.0, 0.92));
    color = color / (color + vec3(0.72));
    gl_FragColor = vec4(pow(max(color, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
`;
