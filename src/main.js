import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';

const TAU = Math.PI * 2;
const ARENA_RADIUS = 76;
const WATER_LEVEL = 0.18;
const START_POSITION = new THREE.Vector3(4, 0, -7);
const NEST_POSITION = new THREE.Vector3(7, 0, -9);
const CAVE_POSITION = new THREE.Vector3(-42, 0, 12);
const UP = new THREE.Vector3(0, 1, 0);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (min, max, value) => {
  const x = clamp((value - min) / (max - min), 0, 1);
  return x * x * (3 - 2 * x);
};
const distance2D = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

let randomSeed = 48271;
function seededRandom() {
  randomSeed = (randomSeed * 16807) % 2147483647;
  return (randomSeed - 1) / 2147483646;
}
const randomRange = (min, max) => lerp(min, max, seededRandom());

function riverCenter(z) {
  return Math.sin(z * 0.047) * 10 + Math.sin(z * 0.112 + 1.2) * 2.2;
}

function rawTerrainHeight(x, z) {
  const broad = Math.sin(x * 0.052 + 1.1) * 3.1 + Math.cos(z * 0.045 - 0.7) * 2.65;
  const folds = Math.sin((x + z) * 0.083) * 1.2 + Math.cos((x - z) * 0.105) * 0.8;
  const highlands = smoothstep(10, 58, x) * (2.8 + Math.sin(z * 0.12) * 1.5);
  const northernRise = smoothstep(25, 68, z) * 1.9;
  return broad + folds + highlands + northernRise;
}

function terrainHeight(x, z) {
  const base = rawTerrainHeight(x, z);
  const riverDistance = Math.abs(x - riverCenter(z));
  const riverCut = smoothstep(2.4, 7.2, riverDistance);
  const bed = -1.15 + Math.sin(z * 0.16) * 0.13;
  return lerp(bed, base, riverCut);
}

function inRiver(x, z) {
  return Math.abs(x - riverCenter(z)) < 3.35 && Math.abs(z) < 73;
}

function biomeAt(x, z) {
  if (inRiver(x, z) || Math.abs(x - riverCenter(z)) < 5.2) {
    return { id: 'river', name: 'Silverrun', icon: '≈', color: '#72d9d3' };
  }
  if (x < -18 && z > -27) {
    return { id: 'forest', name: 'Whisperwood', icon: '♣', color: '#71d488' };
  }
  if (z > 29 && x > 4) {
    return { id: 'marsh', name: 'Sporefen', icon: '◉', color: '#d5a3ef' };
  }
  if (x > 22 || terrainHeight(x, z) > 6.4) {
    return { id: 'highlands', name: 'Windscar', icon: '△', color: '#d8d7bf' };
  }
  return { id: 'meadow', name: 'Sunmeadow', icon: '♧', color: '#b9f36a' };
}

const mutationCatalog = [
  {
    id: 'speed', icon: 'ϟ', type: 'Locomotion', name: 'Fleet Limbs',
    description: 'Long, spring-loaded legs turn open ground into an escape route.',
    benefit: '+24% ground speed', cost: '+16% movement energy', pressure: ['meadow', 'highlands'],
  },
  {
    id: 'jaws', icon: '⋖', type: 'Feeding & defense', name: 'Power Jaws',
    description: 'A wider bite cracks tough food and can drive hunters away.',
    benefit: '+45% bite strength', cost: 'Heavier head; slower turning', pressure: ['forest', 'meadow'],
  },
  {
    id: 'camo', icon: '◌', type: 'Predator defense', name: 'Living Camouflage',
    description: 'Reactive skin pigments echo the habitat while you move slowly.',
    benefit: 'Hunters detect you later', cost: '-8% health recovery', pressure: ['forest', 'marsh'],
  },
  {
    id: 'eyes', icon: '⊙', type: 'Senses', name: 'Far-Sight Eyes',
    description: 'Larger light-sensitive eyes reveal food, shelter, and danger sooner.',
    benefit: '+10m sense radius', cost: '+5% resting energy use', pressure: ['highlands', 'forest'],
  },
  {
    id: 'armor', icon: '⬡', type: 'Predator defense', name: 'Stoneback Plates',
    description: 'Overlapping keratin plates absorb teeth, thorns, and hard falls.',
    benefit: '-22% incoming damage', cost: '-9% movement speed', pressure: ['highlands', 'meadow'],
  },
  {
    id: 'swim', icon: '≈', type: 'Aquatic movement', name: 'River Fins',
    description: 'Broad fins and a paddle tail make deep water a pathway, not a wall.',
    benefit: 'Fast, efficient swimming', cost: '-6% speed on dry land', pressure: ['river'],
  },
  {
    id: 'wings', icon: '⌁', type: 'Aerial movement', name: 'Glide Wings',
    description: 'Light membranes extend every leap and cross broken terrain safely.',
    benefit: 'Leap farther; soften falls', cost: '+13% sprint energy', pressure: ['highlands'],
  },
  {
    id: 'toxin', icon: '✣', type: 'Biochemistry', name: 'Toxin Filter',
    description: 'A vivid liver-sack neutralizes venom, spores, and poisoned water.',
    benefit: '-70% toxin damage', cost: '-8% food energy gained', pressure: ['marsh'],
  },
  {
    id: 'digestion', icon: '◎', type: 'Metabolism', name: 'Efficient Gut',
    description: 'A longer digestive tract extracts more energy from every mouthful.',
    benefit: '+24% energy from food', cost: '-5% maximum speed', pressure: ['forest', 'marsh'],
  },
];

const state = {
  started: false,
  paused: true,
  modal: 'start',
  dead: false,
  generation: 1,
  health: 100,
  energy: 100,
  warmth: 100,
  food: 0,
  foodTarget: 3,
  age: 0,
  survivalTarget: 22,
  ready: false,
  inShelter: false,
  inWater: false,
  biome: biomeAt(START_POSITION.x, START_POSITION.z),
  lastBiome: 'meadow',
  condition: 'Thriving',
  worldClock: 0.08,
  day: 1,
  weather: 'clear',
  weatherTimer: 42,
  weatherIntensity: 0,
  sound: true,
  jumpHeight: 0,
  jumpVelocity: 0,
  grounded: true,
  biteCooldown: 0,
  invulnerable: 0,
  moving: false,
  sprinting: false,
  traits: Object.fromEntries(mutationCatalog.map((trait) => [trait.id, 0])),
  mutationHistory: [],
  biomeTime: { meadow: 0, forest: 0, river: 0, marsh: 0, highlands: 0 },
  visitedBiomes: new Set(['meadow']),
  selectedMutationIds: [],
};

const ui = Object.fromEntries([
  'boot-screen', 'ui', 'start-modal', 'start-button', 'pause-modal', 'pause-button', 'resume-button',
  'restart-button', 'help-modal', 'help-button', 'close-help', 'death-modal', 'death-summary', 'retry-button',
  'mutation-modal', 'mutation-choices', 'mutation-flash', 'health-value', 'health-bar', 'energy-value',
  'energy-bar', 'warmth-value', 'warmth-bar', 'food-count', 'food-pips', 'diet-hint', 'generation-label',
  'species-name', 'species-portrait', 'biome-chip', 'condition-chip', 'day-label', 'time-icon',
  'weather-label', 'weather-icon', 'weather-vignette', 'sense-range', 'radar-blips', 'nearby-alert',
  'objective', 'objective-icon', 'objective-kicker', 'objective-title', 'objective-detail', 'objective-percent',
  'objective-side', 'side-icon', 'side-kicker', 'side-title', 'side-progress',
  'survive-time', 'trait-list', 'age-label', 'toast-stack', 'sound-button', 'touch-controls', 'joystick',
  'joystick-knob', 'touch-bite', 'touch-leap',
].map((id) => [id.replaceAll('-', '_'), document.getElementById(id)]));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8db4a2);
scene.fog = new THREE.FogExp2(0x779d8d, 0.0095);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(12, 10, 10);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.getElementById('game').appendChild(renderer.domElement);

const composerTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: 4,
});
const composer = new EffectComposer(renderer, composerTarget);
composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.38, 0.5, 1.05);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

const clock = new THREE.Clock();
const cameraTarget = new THREE.Vector3();
const desiredCamera = new THREE.Vector3();
const CAMERA_HOME_YAW = Math.atan2(9.5, 11.5);
const cameraOrbit = {
  yaw: CAMERA_HOME_YAW,
  pitch: Math.atan2(7.2, Math.hypot(9.5, 11.5)),
  distance: Math.hypot(9.5, 7.2, 11.5),
};
const moveDirection = new THREE.Vector3();
const tempVector = new THREE.Vector3();
const tempVectorB = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();

const hemisphereLight = new THREE.HemisphereLight(0xc9eddd, 0x263b25, 2.4);
scene.add(hemisphereLight);

const sunLight = new THREE.DirectionalLight(0xffedbf, 3.2);
sunLight.position.set(-34, 56, 26);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.left = -65;
sunLight.shadow.camera.right = 65;
sunLight.shadow.camera.top = 65;
sunLight.shadow.camera.bottom = -65;
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 140;
sunLight.shadow.bias = -0.0004;
scene.add(sunLight);

const rimLight = new THREE.DirectionalLight(0x7bdbc9, 0.65);
rimLight.position.set(40, 18, -30);
scene.add(rimLight);

const moonLight = new THREE.DirectionalLight(0x8fb2e8, 0);
moonLight.position.set(34, 48, -26);
scene.add(moonLight);

const skyUniforms = {
  topColor: { value: new THREE.Color(0x4f887f) },
  horizonColor: { value: new THREE.Color(0xd0d7a2) },
  bottomColor: { value: new THREE.Color(0x637f67) },
  sunDirection: { value: new THREE.Vector3(0, 1, 0) },
  sunColor: { value: new THREE.Color(0xfff1c9) },
  moonDirection: { value: new THREE.Vector3(0, -1, 0) },
  dayLight: { value: 1 },
  cloudCover: { value: 0.32 },
  skyTime: { value: 0 },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(220, 48, 28),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      uniform vec3 sunDirection;
      uniform vec3 sunColor;
      uniform vec3 moonDirection;
      uniform float dayLight;
      uniform float cloudCover;
      uniform float skyTime;
      varying vec3 vWorldPosition;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float value = 0.0;
        float amplitude = 0.55;
        for (int i = 0; i < 4; i += 1) {
          value += vnoise(p) * amplitude;
          p = p * 2.13 + vec2(17.7, 9.2);
          amplitude *= 0.5;
        }
        return value;
      }

      void main() {
        vec3 dir = normalize(vWorldPosition);
        float h = dir.y;
        vec3 low = mix(bottomColor, horizonColor, smoothstep(-0.15, 0.18, h));
        vec3 color = mix(low, topColor, smoothstep(0.12, 0.82, h));

        // Sun disc and halo
        float sunAmount = max(dot(dir, sunDirection), 0.0);
        color += sunColor * pow(sunAmount, 420.0) * 2.6;
        color += sunColor * pow(sunAmount, 32.0) * 0.42;
        color += sunColor * pow(sunAmount, 5.0) * 0.14 * (0.35 + 0.65 * (1.0 - dayLight));

        // Moon disc and cool glow
        float moonAmount = max(dot(dir, moonDirection), 0.0);
        float night = 1.0 - dayLight;
        color += vec3(0.82, 0.88, 1.0) * pow(moonAmount, 900.0) * 2.0 * night;
        color += vec3(0.45, 0.56, 0.78) * pow(moonAmount, 40.0) * 0.3 * night;

        // Stars, fading in at night with a slow twinkle
        if (h > 0.02) {
          vec2 starCell = dir.xz / (h + 0.35) * 90.0;
          float star = hash21(floor(starCell));
          float starMask = smoothstep(0.985, 0.999, star);
          float twinkle = 0.6 + 0.4 * sin(skyTime * 2.4 + star * 87.0);
          color += vec3(0.9, 0.94, 1.0) * starMask * twinkle * night * smoothstep(0.03, 0.25, h);
        }

        // Drifting cloud layer
        float cloudMask = smoothstep(0.03, 0.2, h);
        if (cloudMask > 0.0) {
          vec2 cloudUv = dir.xz / (h + 0.18) * 0.72 + vec2(skyTime * 0.008, skyTime * 0.0034);
          float shape = fbm(cloudUv * 1.7);
          float clouds = smoothstep(0.62 - cloudCover * 0.34, 0.78, shape);
          float lit = fbm(cloudUv * 1.7 + sunDirection.xz * 0.35);
          vec3 cloudDay = mix(vec3(0.72, 0.76, 0.78), vec3(1.04, 1.01, 0.96), smoothstep(0.4, 0.85, lit));
          vec3 cloudNight = vec3(0.09, 0.11, 0.17);
          vec3 cloudTint = mix(cloudNight, cloudDay, dayLight);
          cloudTint += sunColor * pow(sunAmount, 3.0) * 0.3;
          color = mix(color, cloudTint, clouds * cloudMask * (0.5 + cloudCover * 0.45));
        }

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  }),
);
scene.add(sky);

function terrainSlope(x, z) {
  const step = 0.6;
  const dx = terrainHeight(x + step, z) - terrainHeight(x - step, z);
  const dz = terrainHeight(x, z + step) - terrainHeight(x, z - step);
  return Math.hypot(dx, dz) / (step * 2);
}

function terrainColor(x, y, z) {
  const color = new THREE.Color();
  const riverDistance = Math.abs(x - riverCenter(z));
  if (riverDistance < 4.7) {
    if (y < -0.4) {
      color.set(0x3f6350).lerp(new THREE.Color(0x2c4a44), smoothstep(-0.4, -1.2, y));
    } else {
      // Sandy banks blending back into grass
      color.set(0xb3a06b).lerp(new THREE.Color(0x8f9d61), smoothstep(3.4, 4.7, riverDistance));
    }
  } else if (z > 29 && x > 4) {
    color.set(0x596e48).lerp(new THREE.Color(0x6f5a86), smoothstep(28, 65, z) * 0.55);
  } else if (x < -18 && z > -27) {
    color.set(0x33613c).lerp(new THREE.Color(0x1f4230), smoothstep(-18, -60, x));
  } else if (y > 6.2 || x > 28) {
    color.set(0x66755a).lerp(new THREE.Color(0x8b897c), smoothstep(5, 11, y));
    if (y > 8.6) color.lerp(new THREE.Color(0xd8dcd2), smoothstep(8.6, 11.5, y) * 0.55);
  } else {
    color.set(0x5c8a44).lerp(new THREE.Color(0x94ad58), Math.sin(x * 0.12 + z * 0.08) * 0.2 + 0.22);
    color.lerp(new THREE.Color(0x789b4e), smoothstep(0.4, 0.8, Math.sin(x * 0.31 + z * 0.27)) * 0.3);
  }
  // Rocky exposure on steep ground
  const slope = terrainSlope(x, z);
  if (riverDistance >= 3.6) color.lerp(new THREE.Color(0x7a7568), smoothstep(0.55, 1.15, slope) * 0.6);
  return color.offsetHSL(0, randomRange(-0.03, 0.03), randomRange(-0.03, 0.03));
}

function createTerrain() {
  const geometry = new THREE.PlaneGeometry(172, 172, 172, 172);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  const colors = [];
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const y = terrainHeight(x, z);
    position.setY(i, y);
    const color = terrainColor(x, y, z);
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0,
  });
  // Procedural close-range detail so the ground reads as textured, not flat-shaded
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'varying vec3 vTerrainPos;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `
        varying vec3 vTerrainPos;
        float terrainHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float terrainNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), f.x),
            mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        #include <common>`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float terrainDetail = terrainNoise(vTerrainPos.xz * 1.7) * 0.45
          + terrainNoise(vTerrainPos.xz * 6.3) * 0.35
          + terrainNoise(vTerrainPos.xz * 21.0) * 0.2;
        diffuseColor.rgb *= 0.84 + terrainDetail * 0.32;`);
  };
  const terrain = new THREE.Mesh(geometry, material);
  terrain.receiveShadow = true;
  scene.add(terrain);
  return terrain;
}

const terrain = createTerrain();

function createRiver() {
  const segments = 100;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segments; i += 1) {
    const z = lerp(-76, 76, i / segments);
    const center = riverCenter(z);
    const tangent = (riverCenter(z + 0.2) - riverCenter(z - 0.2)) / 0.4;
    const normal = new THREE.Vector2(1, -tangent).normalize();
    const width = 3.15 + Math.sin(z * 0.13) * 0.35;
    positions.push(center + normal.x * width, WATER_LEVEL, z + normal.y * width);
    positions.push(center - normal.x * width, WATER_LEVEL, z - normal.y * width);
    uvs.push(0, i / segments * 8, 1, i / segments * 8);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        time: { value: 0 },
        sunDirection: { value: new THREE.Vector3(0, 1, 0) },
        sunColor: { value: new THREE.Color(0xfff1c9) },
        skyColor: { value: new THREE.Color(0x9fc7bb) },
        deepColor: { value: new THREE.Color(0x1c5b5c) },
        shallowColor: { value: new THREE.Color(0x59b8ae) },
        glintStrength: { value: 1 },
      },
    ]),
    vertexShader: `
      #include <fog_pars_vertex>
      uniform float time;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        pos.y += sin(pos.z * 1.4 + time * 2.1) * 0.028 + sin(pos.x * 2.2 + time * 1.5) * 0.022;
        vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPosition.xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform float time;
      uniform vec3 sunDirection;
      uniform vec3 sunColor;
      uniform vec3 skyColor;
      uniform vec3 deepColor;
      uniform vec3 shallowColor;
      uniform float glintStrength;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      float whash(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float wnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(whash(i), whash(i + vec2(1.0, 0.0)), f.x),
          mix(whash(i + vec2(0.0, 1.0)), whash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        // Two layers of flowing ripples along the river
        vec2 flowA = vec2(vUv.x * 5.0, vUv.y * 34.0 - time * 0.65);
        vec2 flowB = vec2(vUv.x * 11.0 + 4.7, vUv.y * 61.0 - time * 1.15);
        float ripple = wnoise(flowA) * 0.62 + wnoise(flowB) * 0.38;

        // Perturbed normal for lighting
        float e = 0.09;
        float rx = wnoise(flowA + vec2(e, 0.0)) * 0.62 + wnoise(flowB + vec2(e, 0.0)) * 0.38;
        float rz = wnoise(flowA + vec2(0.0, e)) * 0.62 + wnoise(flowB + vec2(0.0, e)) * 0.38;
        vec3 normal = normalize(vec3((ripple - rx) * 2.4, 1.0, (ripple - rz) * 2.4));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, vec3(0.0, 1.0, 0.0)), 0.0), 2.4);

        vec3 color = mix(deepColor, shallowColor, ripple * 0.65 + 0.18);
        color = mix(color, skyColor, fresnel * 0.55);

        // Sun glint
        vec3 halfDir = normalize(viewDir + sunDirection);
        float spec = pow(max(dot(normal, halfDir), 0.0), 160.0);
        color += sunColor * spec * 0.9 * glintStrength;

        // Scattered sparkles drifting with the current
        float sparkle = smoothstep(0.992, 1.0, wnoise(flowB * 2.3 + time * 0.4));
        color += sunColor * sparkle * 0.45 * glintStrength;

        // Soft foam along the banks
        float bank = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        float foam = (1.0 - bank) * smoothstep(0.55, 0.95, wnoise(vec2(vUv.x * 8.0, vUv.y * 48.0 - time * 0.9)));
        color = mix(color, vec3(0.86, 0.94, 0.92), foam * 0.35);

        gl_FragColor = vec4(color, 0.86 + fresnel * 0.1);
        #include <fog_fragment>
      }
    `,
  });
  const river = new THREE.Mesh(geometry, material);
  river.receiveShadow = true;
  river.renderOrder = 1;
  scene.add(river);
  return { mesh: river, uniforms: material.uniforms };
}

const river = createRiver();

function setShadow(object, cast = true, receive = true) {
  object.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
  return object;
}

const worldObjects = new THREE.Group();
scene.add(worldObjects);

function validGroundPosition(x, z, margin = 5) {
  return Math.hypot(x, z) < ARENA_RADIUS - margin && !inRiver(x, z);
}

const windUniform = { value: 0 };

function addWindSway(material, strength, speed) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = windUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'uniform float windTime;\n#include <common>')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float windPhase = instanceMatrix[3][0] * 0.37 + instanceMatrix[3][2] * 0.43;
        #else
          float windPhase = 0.0;
        #endif
        float windBend = max(transformed.y, 0.0);
        transformed.x += sin(windTime * ${speed.toFixed(2)} + windPhase) * ${strength.toFixed(3)} * windBend;
        transformed.z += cos(windTime * ${(speed * 0.77).toFixed(2)} + windPhase * 1.3) * ${(strength * 0.6).toFixed(3)} * windBend;
      `);
  };
}

function createVegetation() {
  const treePositions = [];
  let attempts = 0;
  while (treePositions.length < 104 && attempts < 1500) {
    attempts += 1;
    const x = randomRange(-71, 71);
    const z = randomRange(-71, 71);
    const forestBias = x < -17 && z > -30;
    const edgeBias = Math.hypot(x, z) > 55;
    if (!validGroundPosition(x, z, 4) || Math.abs(x - riverCenter(z)) < 6.5) continue;
    if (!forestBias && !edgeBias && seededRandom() > 0.13) continue;
    if (distance2D({ x, z }, CAVE_POSITION) < 7) continue;
    const hue = seededRandom();
    const elevation = terrainHeight(x, z);
    const conifer = x > 24 || elevation > 6.2 || (edgeBias && !forestBias && hue > 0.45);
    treePositions.push({ x, z, scale: randomRange(0.65, 1.35), hue, conifer, forest: forestBias, elevation });
  }
  const leafyTrees = treePositions.filter((tree) => !tree.conifer);
  const coniferTrees = treePositions.filter((tree) => tree.conifer);

  const dummy = new THREE.Object3D();
  const treeColor = new THREE.Color();

  const trunkGeometry = new THREE.CylinderGeometry(0.16, 0.34, 2.9, 7);
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, treePositions.length);
  trunks.castShadow = trunks.receiveShadow = true;
  treePositions.forEach((tree, index) => {
    const y = terrainHeight(tree.x, tree.z);
    dummy.position.set(tree.x, y + 1.45 * tree.scale, tree.z);
    dummy.rotation.set((tree.hue - 0.5) * 0.12, tree.hue * TAU, (tree.hue - 0.5) * 0.09);
    if (tree.conifer) dummy.scale.set(0.72 * tree.scale, 1.3 * tree.scale, 0.72 * tree.scale);
    else dummy.scale.setScalar(tree.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(index, dummy.matrix);
    trunks.setColorAt(index, treeColor.setHSL(0.06 + tree.hue * 0.03, 0.42, 0.14 + tree.hue * 0.06));
  });
  worldObjects.add(trunks);

  // Leafy trees: three asymmetric flat-shaded canopy blobs per tree
  const canopyGeometry = new THREE.IcosahedronGeometry(1.45, 1);
  const canopyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  addWindSway(canopyMaterial, 0.055, 1.4);
  const canopies = new THREE.InstancedMesh(canopyGeometry, canopyMaterial, leafyTrees.length * 3);
  canopies.castShadow = canopies.receiveShadow = true;
  const blossomSpots = [];
  leafyTrees.forEach((tree, index) => {
    const y = terrainHeight(tree.x, tree.z);
    const theta = tree.hue * TAU;
    const baseHue = tree.forest ? 0.38 + tree.hue * 0.03 : 0.31 + tree.hue * 0.05;
    const baseLightness = tree.forest ? 0.14 + tree.hue * 0.05 : 0.2 + tree.hue * 0.06;
    const puffs = [
      { offset: [0, 3.15, 0], size: 1.12 + tree.hue * 0.2, squash: 0.86, lift: 0 },
      { offset: [Math.sin(theta) * 0.72, 2.6, Math.cos(theta) * 0.72], size: 0.74, squash: 0.9, lift: 0.02 },
      { offset: [-Math.sin(theta + 1.1) * 0.45, 4.05, -Math.cos(theta + 1.1) * 0.45], size: 0.58, squash: 0.92, lift: 0.06 },
    ];
    puffs.forEach((puff, puffIndex) => {
      dummy.position.set(
        tree.x + puff.offset[0] * tree.scale,
        y + puff.offset[1] * tree.scale,
        tree.z + puff.offset[2] * tree.scale,
      );
      dummy.rotation.set(tree.hue * 2 + puffIndex, theta + puffIndex * 2.1, tree.hue * 1.3);
      dummy.scale.set(puff.size * tree.scale, puff.size * puff.squash * tree.scale, puff.size * tree.scale);
      dummy.updateMatrix();
      canopies.setMatrixAt(index * 3 + puffIndex, dummy.matrix);
      canopies.setColorAt(index * 3 + puffIndex, treeColor.setHSL(
        baseHue,
        0.52 + tree.hue * 0.1,
        baseLightness + puff.lift,
      ));
    });
    if (!tree.forest && tree.hue > 0.66) blossomSpots.push(tree);
  });
  worldObjects.add(canopies);

  // A few meadow trees carry glowing blossoms that catch the bloom pass
  if (blossomSpots.length) {
    const blossomGeometry = new THREE.SphereGeometry(0.075, 6, 5);
    const blossomMaterial = new THREE.MeshStandardMaterial({
      color: 0xffc7d8, emissive: 0xd96a9a, emissiveIntensity: 1.4, roughness: 0.5,
    });
    const blossoms = new THREE.InstancedMesh(blossomGeometry, blossomMaterial, blossomSpots.length * 4);
    blossomSpots.forEach((tree, index) => {
      const y = terrainHeight(tree.x, tree.z);
      for (let i = 0; i < 4; i += 1) {
        const angle = tree.hue * TAU + i * 1.7;
        dummy.position.set(
          tree.x + Math.sin(angle) * 1.15 * tree.scale,
          y + (2.9 + Math.sin(i * 2.4) * 0.7) * tree.scale,
          tree.z + Math.cos(angle) * 1.15 * tree.scale,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(0.8 + ((i + tree.hue) % 1) * 0.5);
        dummy.updateMatrix();
        blossoms.setMatrixAt(index * 4 + i, dummy.matrix);
      }
    });
    worldObjects.add(blossoms);
  }

  // Conifers: stacked flat-shaded cones, frost-dusted at altitude
  const coniferGeometry = new THREE.ConeGeometry(1.15, 1.55, 7);
  const coniferMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, flatShading: true });
  addWindSway(coniferMaterial, 0.04, 1.6);
  const coniferLayers = new THREE.InstancedMesh(coniferGeometry, coniferMaterial, coniferTrees.length * 3);
  coniferLayers.castShadow = coniferLayers.receiveShadow = true;
  coniferTrees.forEach((tree, index) => {
    const y = terrainHeight(tree.x, tree.z);
    const frosted = tree.elevation > 7.4;
    const layers = [
      { height: 2.15, size: 1.28, lightness: 0.16 },
      { height: 3.05, size: 0.96, lightness: 0.19 },
      { height: 3.85, size: 0.64, lightness: 0.22 },
    ];
    layers.forEach((layer, layerIndex) => {
      dummy.position.set(tree.x, y + layer.height * tree.scale, tree.z);
      dummy.rotation.set(0, tree.hue * TAU + layerIndex * 0.5, 0);
      dummy.scale.setScalar(layer.size * tree.scale);
      dummy.updateMatrix();
      coniferLayers.setMatrixAt(index * 3 + layerIndex, dummy.matrix);
      treeColor.setHSL(0.4 - tree.hue * 0.04, 0.4 + tree.hue * 0.1, layer.lightness + tree.hue * 0.04);
      if (frosted && layerIndex === 2) treeColor.lerp(new THREE.Color(0xdfe8e4), 0.55);
      coniferLayers.setColorAt(index * 3 + layerIndex, treeColor);
    });
  });
  worldObjects.add(coniferLayers);

  const grassCount = 2800;
  const grassGeometry = new THREE.ConeGeometry(0.055, 0.42, 3);
  grassGeometry.translate(0, 0.21, 0);
  const grassMaterial = new THREE.MeshStandardMaterial({ color: 0x80a94f, roughness: 1 });
  addWindSway(grassMaterial, 0.22, 2.3);
  const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, grassCount);
  grass.receiveShadow = true;
  let grassIndex = 0;
  while (grassIndex < grassCount) {
    const x = randomRange(-74, 74);
    const z = randomRange(-74, 74);
    if (!validGroundPosition(x, z, 1) || Math.abs(x - riverCenter(z)) < 3.7) continue;
    const y = terrainHeight(x, z);
    const scale = randomRange(0.5, 1.7);
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, randomRange(0, TAU), randomRange(-0.15, 0.15));
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    grass.setMatrixAt(grassIndex, dummy.matrix);
    grass.setColorAt(grassIndex, new THREE.Color().setHSL(randomRange(0.22, 0.31), randomRange(0.3, 0.55), randomRange(0.32, 0.5)));
    grassIndex += 1;
  }
  worldObjects.add(grass);
}

createVegetation();

function createRocksAndMountains() {
  const rockCount = 92;
  const rockGeometry = new THREE.DodecahedronGeometry(0.75, 0);
  const rockMaterial = new THREE.MeshStandardMaterial({ color: 0x6c7469, roughness: 0.98 });
  const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, rockCount);
  rocks.castShadow = rocks.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rockCount; i += 1) {
    let x;
    let z;
    do {
      x = randomRange(-74, 74);
      z = randomRange(-74, 74);
    } while (!validGroundPosition(x, z, 1) || (x < 14 && seededRandom() > 0.3));
    const y = terrainHeight(x, z);
    dummy.position.set(x, y + 0.25, z);
    dummy.rotation.set(randomRange(-0.35, 0.35), randomRange(0, TAU), randomRange(-0.35, 0.35));
    dummy.scale.set(randomRange(0.4, 1.4), randomRange(0.35, 1.05), randomRange(0.45, 1.45));
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
    rocks.setColorAt(i, new THREE.Color().setHSL(randomRange(0.12, 0.2), randomRange(0.04, 0.13), randomRange(0.34, 0.5)));
  }
  worldObjects.add(rocks);

  const mountainMaterial = new THREE.MeshStandardMaterial({ color: 0x53675d, roughness: 1, flatShading: true });
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * TAU + randomRange(-0.08, 0.08);
    const radius = randomRange(91, 108);
    const height = randomRange(16, 34);
    const mountain = new THREE.Mesh(new THREE.ConeGeometry(randomRange(8, 15), height, 7), mountainMaterial);
    mountain.position.set(Math.cos(angle) * radius, -1 + height / 2, Math.sin(angle) * radius);
    mountain.rotation.y = randomRange(0, TAU);
    mountain.scale.z = randomRange(0.7, 1.25);
    mountain.receiveShadow = true;
    worldObjects.add(mountain);
  }
}

createRocksAndMountains();

function createCave() {
  const group = new THREE.Group();
  group.position.copy(CAVE_POSITION);
  group.position.y = terrainHeight(group.position.x, group.position.z) + 1.35;
  group.rotation.y = Math.PI / 2.9;
  const dark = new THREE.Mesh(
    new THREE.CircleGeometry(3.15, 32),
    new THREE.MeshBasicMaterial({ color: 0x07100d, fog: false }),
  );
  dark.scale.y = 1.15;
  group.add(dark);
  const stoneMaterial = new THREE.MeshStandardMaterial({ color: 0x555e56, roughness: 1, flatShading: true });
  for (let i = 0; i < 13; i += 1) {
    const angle = lerp(0.03, Math.PI - 0.03, i / 12);
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(randomRange(0.75, 1.15), 0), stoneMaterial);
    stone.position.set(Math.cos(angle) * 3.25, Math.sin(angle) * 3.3 - 0.1, 0.12);
    stone.scale.set(randomRange(0.8, 1.35), randomRange(0.75, 1.25), randomRange(0.8, 1.2));
    stone.rotation.set(randomRange(-0.4, 0.4), randomRange(0, TAU), randomRange(-0.4, 0.4));
    stone.castShadow = stone.receiveShadow = true;
    group.add(stone);
  }
  const shelterGlow = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.04, 36),
    new THREE.MeshBasicMaterial({ color: 0xdcefd6, transparent: true, opacity: 0.42, side: THREE.DoubleSide }),
  );
  shelterGlow.position.set(0, 4.6, 0);
  shelterGlow.userData.beacon = true;
  group.add(shelterGlow);
  setShadow(group);
  worldObjects.add(group);
  return { group, glow: shelterGlow };
}

const cave = createCave();

function createNest() {
  const group = new THREE.Group();
  group.position.copy(NEST_POSITION);
  group.position.y = terrainHeight(group.position.x, group.position.z) + 0.15;
  const twigMaterial = new THREE.MeshStandardMaterial({ color: 0x735439, roughness: 1 });
  for (let i = 0; i < 12; i += 1) {
    const twig = new THREE.Mesh(new THREE.TorusGeometry(1.25 + i * 0.025, 0.06, 5, 18), twigMaterial);
    twig.rotation.x = Math.PI / 2 + randomRange(-0.18, 0.18);
    twig.rotation.z = randomRange(0, TAU);
    twig.position.y = i * 0.025;
    twig.scale.y = randomRange(0.72, 1.05);
    twig.castShadow = true;
    group.add(twig);
  }
  const eggMaterial = new THREE.MeshStandardMaterial({ color: 0xc9dda3, roughness: 0.55, emissive: 0x273b20, emissiveIntensity: 0.3 });
  for (let i = 0; i < 3; i += 1) {
    const egg = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), eggMaterial);
    egg.scale.y = 1.35;
    egg.position.set((i - 1) * 0.38, 0.45, i % 2 ? 0.18 : -0.08);
    egg.castShadow = true;
    group.add(egg);
  }
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.7, 1.82, 48),
    new THREE.MeshBasicMaterial({ color: 0xcfff84, transparent: true, opacity: 0.08, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  group.add(ring);
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.55, 9, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xcfff96, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
  );
  beacon.position.y = 4.5;
  group.add(beacon);
  const light = new THREE.PointLight(0xcaff82, 0, 12, 2);
  light.position.y = 2;
  group.add(light);
  worldObjects.add(group);
  return { group, ring, beacon, light };
}

const nest = createNest();

const hazardZones = [];

function createHazards() {
  const marshCenter = new THREE.Vector3(28, terrainHeight(28, 43), 43);
  const poolMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x8060a1, emissive: 0x381d56, emissiveIntensity: 1.2, roughness: 0.2,
    transparent: true, opacity: 0.84, clearcoat: 1,
  });
  const marsh = new THREE.Group();
  for (let i = 0; i < 8; i += 1) {
    const radius = randomRange(1.4, 3.6);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), poolMaterial);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(randomRange(-7, 7), 0.06, randomRange(-6, 6));
    pool.scale.y = randomRange(0.5, 1.1);
    marsh.add(pool);
    for (let j = 0; j < 3; j += 1) {
      const bubble = new THREE.Mesh(
        new THREE.SphereGeometry(randomRange(0.08, 0.21), 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xd7a9ed, transparent: true, opacity: 0.7 }),
      );
      bubble.position.set(pool.position.x + randomRange(-radius, radius), randomRange(0.1, 0.7), pool.position.z + randomRange(-radius * 0.5, radius * 0.5));
      bubble.userData.bubbleOffset = seededRandom() * TAU;
      marsh.add(bubble);
    }
  }
  marsh.position.copy(marshCenter);
  worldObjects.add(marsh);
  hazardZones.push({ type: 'toxin', center: marshCenter, radius: 10.5, group: marsh });

  const thornCenter = new THREE.Vector3(37, terrainHeight(37, -23), -23);
  const thorns = new THREE.Group();
  const thornMaterial = new THREE.MeshStandardMaterial({ color: 0x704242, roughness: 0.92 });
  for (let i = 0; i < 28; i += 1) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, randomRange(0.7, 1.6), 5), thornMaterial);
    const angle = randomRange(0, TAU);
    const radius = Math.sqrt(seededRandom()) * 7;
    spike.position.set(Math.cos(angle) * radius, 0.45, Math.sin(angle) * radius);
    spike.rotation.z = randomRange(-0.5, 0.5);
    spike.castShadow = true;
    thorns.add(spike);
  }
  thorns.position.copy(thornCenter);
  worldObjects.add(thorns);
  hazardZones.push({ type: 'thorns', center: thornCenter, radius: 7.2, group: thorns });

  const ventCenter = new THREE.Vector3(49, terrainHeight(49, 12), 12);
  const vents = new THREE.Group();
  for (let i = 0; i < 5; i += 1) {
    const rock = new THREE.Mesh(
      new THREE.CylinderGeometry(randomRange(0.35, 0.7), randomRange(0.55, 0.9), randomRange(0.7, 1.7), 7),
      new THREE.MeshStandardMaterial({ color: 0x4d514b, roughness: 1, flatShading: true }),
    );
    rock.position.set(randomRange(-3, 3), rock.geometry.parameters.height / 2, randomRange(-3, 3));
    rock.castShadow = true;
    vents.add(rock);
    const ember = new THREE.PointLight(0xff9c57, 0.6, 5, 2);
    ember.position.copy(rock.position).add(new THREE.Vector3(0, 1.1, 0));
    vents.add(ember);
  }
  vents.position.copy(ventCenter);
  worldObjects.add(vents);
  hazardZones.push({ type: 'heat', center: ventCenter, radius: 6.5, group: vents });
}

createHazards();

function createGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.35, inner.replace(/1\)$/, '0.55)'));
  gradient.addColorStop(1, outer);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const glowTexture = createGlowTexture();

function createAmbientParticles() {
  const count = 190;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = randomRange(-73, 73);
    positions[i * 3 + 1] = randomRange(0.8, 9);
    positions[i * 3 + 2] = randomRange(-73, 73);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xd4ff8c, size: 0.34, transparent: true, opacity: 0.58,
    map: glowTexture, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const particles = new THREE.Points(geometry, material);
  scene.add(particles);
  return particles;
}

const ambientParticles = createAmbientParticles();

function createFireflies() {
  const count = 120;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    // Cluster fireflies around the forest and meadow lowlands
    const forest = i % 2 === 0;
    const x = forest ? randomRange(-62, -14) : randomRange(-14, 26);
    const z = forest ? randomRange(-22, 48) : randomRange(-34, 26);
    positions[i * 3] = x;
    positions[i * 3 + 1] = terrainHeight(x, z) + randomRange(0.5, 2.6);
    positions[i * 3 + 2] = z;
    seeds[i] = seededRandom() * TAU;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xd9ffa1, size: 0.5, transparent: true, opacity: 0,
    map: glowTexture, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.visible = false;
  scene.add(points);
  return { points, seeds, base: positions.slice() };
}

const fireflies = createFireflies();

function updateFireflies(delta, elapsed, nightness) {
  fireflies.points.visible = nightness > 0.04;
  if (!fireflies.points.visible) return;
  fireflies.points.material.opacity = nightness * 0.9;
  const positions = fireflies.points.geometry.attributes.position;
  for (let i = 0; i < positions.count; i += 1) {
    const seed = fireflies.seeds[i];
    positions.setX(i, fireflies.base[i * 3] + Math.sin(elapsed * 0.5 + seed) * 1.6 + Math.sin(elapsed * 1.7 + seed * 2.0) * 0.35);
    positions.setY(i, fireflies.base[i * 3 + 1] + Math.sin(elapsed * 0.9 + seed * 3.1) * 0.7);
    positions.setZ(i, fireflies.base[i * 3 + 2] + Math.cos(elapsed * 0.6 + seed * 1.4) * 1.6);
  }
  positions.needsUpdate = true;
}

function createRain() {
  const count = 900;
  const positions = new Float32Array(count * 6);
  const drops = [];
  for (let i = 0; i < count; i += 1) {
    drops.push({ x: randomRange(-34, 34), y: randomRange(0, 30), z: randomRange(-34, 34) });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: 0xb9e3e4, transparent: true, opacity: 0.4, depthWrite: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.visible = false;
  lines.frustumCulled = false;
  scene.add(lines);
  return { lines, drops, material };
}

const rain = createRain();

const foods = [];

function createFoodItem(position, type = 'fruit') {
  const group = new THREE.Group();
  group.position.copy(position);
  group.position.y = terrainHeight(position.x, position.z) + 0.3;
  const stemMaterial = new THREE.MeshStandardMaterial({ color: 0x52733f, roughness: 0.9 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.7, 6), stemMaterial);
  stem.position.y = 0.35;
  group.add(stem);
  const orbMaterial = new THREE.MeshStandardMaterial({
    color: type === 'mushroom' ? 0xf4ba88 : 0xc9f46d,
    emissive: type === 'mushroom' ? 0x7b3828 : 0x4a7a27,
    emissiveIntensity: 1.3,
    roughness: 0.5,
  });
  const orbit = new THREE.Group();
  orbit.position.y = 0.8;
  const count = type === 'mushroom' ? 2 : 3;
  for (let i = 0; i < count; i += 1) {
    const orb = new THREE.Mesh(
      type === 'mushroom' ? new THREE.SphereGeometry(0.19, 12, 8, 0, TAU, 0, Math.PI * 0.55) : new THREE.SphereGeometry(0.18, 12, 8),
      orbMaterial,
    );
    orb.position.set(Math.cos(i / count * TAU) * 0.22, Math.sin(i * 2.1) * 0.09, Math.sin(i / count * TAU) * 0.22);
    orb.castShadow = true;
    orbit.add(orb);
  }
  group.add(orbit);
  const aura = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 12, 8),
    new THREE.MeshBasicMaterial({ color: type === 'mushroom' ? 0xffb28d : 0xcaff7e, transparent: true, opacity: 0.055, depthWrite: false }),
  );
  aura.position.y = 0.78;
  group.add(aura);
  group.userData.orbit = orbit;
  group.userData.aura = aura;
  worldObjects.add(group);
  return { group, active: true, respawn: 0, type, baseY: group.position.y, phase: seededRandom() * TAU };
}

function populateFood() {
  const fixed = [
    [10, -15], [-7, -17], [15, 4], [-16, 7], [-28, -8], [-34, 24], [-20, 37],
    [17, 24], [34, 22], [44, -8], [30, -34], [7, -42], [-15, -45], [-47, -18],
    [23, 48], [40, 43], [-45, 43], [4, 59], [57, 31], [-58, 3],
  ];
  fixed.forEach(([x, z], index) => {
    let px = x;
    if (inRiver(px, z)) px += px > riverCenter(z) ? 5 : -5;
    foods.push(createFoodItem(new THREE.Vector3(px, 0, z), index % 5 === 0 ? 'mushroom' : 'fruit'));
  });
}

populateFood();

const predators = [];

function createPredator(position, variant = 0) {
  const group = new THREE.Group();
  const baseColor = new THREE.Color([0x8f493f, 0x71424e, 0x986044][variant % 3]);
  const material = new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.8 });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: baseColor.clone().multiplyScalar(0.5), roughness: 0.88 });
  const maneMaterial = new THREE.MeshStandardMaterial({ color: baseColor.clone().multiplyScalar(0.66), roughness: 0.92 });
  const bellyMaterial = new THREE.MeshStandardMaterial({ color: baseColor.clone().lerp(new THREE.Color(0xd9c294), 0.42), roughness: 0.85 });
  const fangMaterial = new THREE.MeshStandardMaterial({ color: 0xe9dfc8, roughness: 0.45 });

  const body = mesh(new THREE.SphereGeometry(0.72, 20, 14), material, [0, 0.84, -0.05], [0.95, 0.72, 1.5]);
  const belly = mesh(new THREE.SphereGeometry(0.5, 16, 12), bellyMaterial, [0, 0.66, 0.12], [0.82, 0.6, 1.3]);
  const ruff = mesh(new THREE.SphereGeometry(0.52, 16, 12), maneMaterial, [0, 0.92, 0.55], [1.05, 0.88, 0.75]);
  group.add(body, belly, ruff);

  [-1, 1].forEach((side) => {
    const haunch = mesh(new THREE.SphereGeometry(0.36, 14, 10), material, [side * 0.34, 0.74, -0.62], [0.75, 1, 1.15]);
    group.add(haunch);
  });

  for (let i = 0; i < 5; i += 1) {
    const t = i / 4;
    const spike = mesh(
      new THREE.ConeGeometry(0.115 - t * 0.05, 0.3 - t * 0.12, 5),
      darkMaterial,
      [0, 1.3 - Math.abs(t - 0.3) * 0.34, 0.42 - t * 1.2],
    );
    spike.rotation.x = -0.35 - t * 0.2;
    group.add(spike);
  }

  const eyeMaterial = new THREE.MeshBasicMaterial({ color: 0xe08a4f });
  const head = new THREE.Group();
  head.position.set(0, 1.02, 1.08);
  const skull = mesh(new THREE.SphereGeometry(0.46, 18, 13), material, [0, 0, 0], [0.88, 0.8, 1]);
  const muzzle = mesh(new THREE.SphereGeometry(0.26, 14, 10), darkMaterial, [0, -0.1, 0.38], [0.8, 0.6, 1.25]);
  const nose = mesh(new THREE.SphereGeometry(0.06, 8, 6), darkMaterial, [0, -0.02, 0.68], [1.2, 0.7, 0.8]);
  head.add(skull, muzzle, nose);
  [-1, 1].forEach((side) => {
    const fang = mesh(new THREE.ConeGeometry(0.035, 0.13, 5), fangMaterial, [side * 0.11, -0.26, 0.5]);
    fang.rotation.x = Math.PI;
    const ear = mesh(new THREE.ConeGeometry(0.13, 0.32, 6), material, [side * 0.25, 0.42, -0.04]);
    ear.rotation.x = -0.22;
    ear.rotation.z = side * -0.18;
    const earInner = mesh(new THREE.ConeGeometry(0.07, 0.2, 5), darkMaterial, [side * 0.25, 0.4, 0.01]);
    earInner.rotation.x = -0.22;
    earInner.rotation.z = side * -0.18;
    const brow = mesh(new THREE.SphereGeometry(0.09, 8, 6), darkMaterial, [side * 0.2, 0.24, 0.32], [1.25, 0.4, 0.6]);
    brow.rotation.z = side * 0.4;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), eyeMaterial);
    eye.position.set(side * 0.19, 0.12, 0.39);
    eye.scale.set(1, 0.72, 1);
    const pupil = mesh(new THREE.SphereGeometry(0.026, 6, 5), new THREE.MeshBasicMaterial({ color: 0x1c120e }), [side * 0.19, 0.12, 0.44], [0.65, 1.3, 0.6]);
    head.add(fang, ear, earInner, brow, eye, pupil);
  });
  group.add(head);

  const legs = [];
  [[-0.48, 0.52], [0.48, 0.52], [-0.48, -0.55], [0.48, -0.55]].forEach(([x, z], index) => {
    const leg = new THREE.Group();
    const limb = mesh(new THREE.CapsuleGeometry(0.095, 0.62, 3, 6), darkMaterial, [0, 0, 0]);
    const paw = mesh(new THREE.SphereGeometry(0.13, 10, 8), maneMaterial, [0, -0.36, 0.05], [1.1, 0.6, 1.3]);
    leg.add(limb, paw);
    [-1, 0, 1].forEach((c) => {
      const claw = mesh(new THREE.ConeGeometry(0.028, 0.1, 5), fangMaterial, [c * 0.07, -0.38, 0.2]);
      claw.rotation.x = Math.PI / 2;
      leg.add(claw);
    });
    leg.position.set(x, 0.35, z);
    leg.rotation.z = x < 0 ? -0.25 : 0.25;
    leg.userData.phase = index % 2 ? Math.PI : 0;
    legs.push(leg);
    group.add(leg);
  });

  const tail = mesh(new THREE.CapsuleGeometry(0.09, 1.1, 4, 7), material, [0, 0.9, -1.25]);
  tail.rotation.x = -1.1;
  const tuft = mesh(new THREE.ConeGeometry(0.14, 0.34, 7), darkMaterial, [0, 0.72, 0]);
  tail.add(tuft);
  group.add(tail);

  group.position.copy(position);
  group.position.y = terrainHeight(position.x, position.z) + 0.05;
  setShadow(group);
  scene.add(group);
  return {
    group, legs, tail, eyeMaterial, origin: position.clone(), angle: seededRandom() * TAU,
    state: 'patrol', speed: randomRange(2.0, 2.55), attackCooldown: 0, stun: 0,
    health: 100, variant, phase: seededRandom() * TAU,
    chaseTimer: 0, giveUpAfter: randomRange(6, 9.5), rest: 0,
  };
}

predators.push(
  createPredator(new THREE.Vector3(-30, 0, 30), 0),
  createPredator(new THREE.Vector3(38, 0, -15), 1),
  createPredator(new THREE.Vector3(-42, 0, -30), 2),
  createPredator(new THREE.Vector3(32, 0, 39), 0),
  createPredator(new THREE.Vector3(8, 0, 56), 1),
);

const transientParticles = [];

function burstParticles(position, color = 0xb9f36a, count = 14, spread = 2.2) {
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
  for (let i = 0; i < count; i += 1) {
    const particle = new THREE.Mesh(new THREE.TetrahedronGeometry(randomRange(0.035, 0.1), 0), material.clone());
    particle.position.copy(position);
    particle.position.y += randomRange(0.2, 1.1);
    particle.userData.velocity = new THREE.Vector3(randomRange(-spread, spread), randomRange(1.3, 3.8), randomRange(-spread, spread));
    particle.userData.life = randomRange(0.55, 1.05);
    particle.userData.maxLife = particle.userData.life;
    scene.add(particle);
    transientParticles.push(particle);
  }
}

const player = {
  group: new THREE.Group(),
  legs: [],
  wings: [],
  eyes: [],
  body: null,
  head: null,
  tail: null,
  facing: 0,
  visualTime: 0,
};
scene.add(player.group);

function mesh(geometry, material, position, scale) {
  const item = new THREE.Mesh(geometry, material);
  if (position) item.position.set(...position);
  if (scale) item.scale.set(...scale);
  item.castShadow = true;
  item.receiveShadow = true;
  return item;
}

function rebuildPlayer() {
  while (player.group.children.length) {
    const child = player.group.children.pop();
    child.traverse?.((part) => {
      if (part.geometry) part.geometry.dispose();
      if (part.material) {
        const materials = Array.isArray(part.material) ? part.material : [part.material];
        materials.forEach((material) => material.dispose());
      }
    });
  }
  player.legs = [];
  player.wings = [];
  player.eyes = [];

  const level = state.traits;
  const bodyHue = level.camo ? 0.29 + Math.min(level.camo, 2) * 0.015 : 0.24;
  const bodyColor = new THREE.Color().setHSL(bodyHue, level.camo ? 0.43 : 0.52, level.camo ? 0.4 : 0.46);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.62,
    metalness: 0.02,
    emissive: new THREE.Color(bodyColor).multiplyScalar(0.1),
  });
  const creamMaterial = new THREE.MeshStandardMaterial({ color: 0xf3ecc6, roughness: 0.68 });
  const lightMaterial = new THREE.MeshStandardMaterial({ color: 0xc4e08c, roughness: 0.65 });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x2a3a2f, roughness: 0.82 });
  const blushMaterial = new THREE.MeshStandardMaterial({ color: 0xf29b9b, roughness: 0.85, emissive: 0x5e2626, emissiveIntensity: 0.22 });
  const armorMaterial = new THREE.MeshStandardMaterial({ color: 0x68806b, roughness: 0.42, metalness: 0.08 });
  const size = 1 + level.armor * 0.035 + level.jaws * 0.025 + level.digestion * 0.045;

  const body = mesh(new THREE.SphereGeometry(0.82, 30, 22), bodyMaterial, [0, 0.58, -0.06], [1.02 * size, 0.8 * size, 1.12 * size]);
  body.userData.baseScaleY = 0.8 * size;
  player.body = body;
  player.group.add(body);

  const belly = mesh(
    new THREE.SphereGeometry(0.62, 22, 16),
    creamMaterial,
    [0, 0.48, 0.3],
    [0.88, 0.72 + level.digestion * 0.06, 0.98],
  );
  player.group.add(belly);

  const spotMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(bodyHue, 0.42, 0.66), roughness: 0.85 });
  [[-0.26, 1.06, -0.42], [0.3, 1.08, -0.14], [-0.12, 1.12, 0.12], [0.2, 1.02, -0.58], [-0.34, 0.98, 0.28]].forEach(([x, y, z], i) => {
    const spot = mesh(new THREE.SphereGeometry(0.06 + (i % 3) * 0.02, 9, 7), spotMaterial, [x, y, z], [1, 0.32, 1]);
    player.group.add(spot);
  });

  const headScale = 1.3 + level.jaws * 0.07 + level.eyes * 0.03;
  const head = new THREE.Group();
  head.position.set(0, 0.78, 0.84);
  head.scale.setScalar(headScale);
  head.userData.baseY = 0.78;
  player.head = head;
  player.group.add(head);

  const skull = mesh(new THREE.SphereGeometry(0.56, 28, 20), bodyMaterial, [0, 0, 0], [1.04, 0.96, 1]);
  head.add(skull);

  const muzzle = mesh(new THREE.SphereGeometry(0.3, 18, 14), creamMaterial, [0, -0.14, 0.42], [1.05, 0.7, 0.8]);
  head.add(muzzle);

  const nose = mesh(new THREE.SphereGeometry(0.055, 10, 8), darkMaterial, [0, -0.03, 0.64], [1.3, 0.75, 0.8]);
  head.add(nose);

  const smileArc = Math.PI * 0.85;
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.016, 6, 18, smileArc), darkMaterial);
  smile.position.set(0, -0.12, 0.62);
  smile.rotation.z = -Math.PI / 2 - smileArc / 2;
  smile.rotation.x = -0.18;
  head.add(smile);

  [-1, 1].forEach((side) => {
    const ear = mesh(new THREE.SphereGeometry(0.16, 12, 10), bodyMaterial, [side * 0.3, 0.48, -0.05], [0.78, 1.25, 0.66]);
    ear.rotation.z = side * -0.32;
    const earTip = mesh(new THREE.SphereGeometry(0.09, 10, 8), lightMaterial, [side * 0.35, 0.57, -0.03], [0.66, 1, 0.55]);
    earTip.rotation.z = side * -0.32;
    head.add(ear, earTip);

    const blush = mesh(new THREE.SphereGeometry(0.105, 10, 8), blushMaterial, [side * 0.38, -0.13, 0.34], [1, 0.6, 0.5]);
    blush.rotation.y = side * 0.55;
    head.add(blush);

    for (let f = 0; f < 3; f += 1) {
      const freckle = mesh(new THREE.SphereGeometry(0.016, 6, 5), darkMaterial, [side * (0.16 + f * 0.06), -0.1 - (f % 2) * 0.045, 0.56 - f * 0.035]);
      head.add(freckle);
    }
  });

  const legLength = 0.5 + level.speed * 0.13;
  const legPositions = [[-0.52, 0.36], [0.52, 0.36], [-0.52, -0.5], [0.52, -0.5]];
  legPositions.forEach(([x, z], index) => {
    const leg = new THREE.Group();
    const upper = mesh(new THREE.CapsuleGeometry(0.105, legLength, 4, 8), bodyMaterial, [0, -legLength * 0.32, 0]);
    const paw = mesh(new THREE.SphereGeometry(0.15, 12, 9), creamMaterial, [0, -legLength * 0.7, 0.08], [1.15 + level.speed * 0.06, 0.58, 1.4]);
    leg.add(upper, paw);
    [-1, 0, 1].forEach((toe) => {
      const bean = mesh(new THREE.SphereGeometry(0.042, 8, 6), blushMaterial, [toe * 0.085, -legLength * 0.72, 0.26], [1, 0.55, 1.1]);
      leg.add(bean);
    });
    leg.position.set(x, 0.42, z);
    leg.userData.phase = index % 2 ? Math.PI : 0;
    player.legs.push(leg);
    player.group.add(leg);
  });

  const eyeSize = 0.15 + level.eyes * 0.05;
  const eyeWhiteMaterial = new THREE.MeshStandardMaterial({ color: 0xfffdf2, roughness: 0.22 });
  const irisMaterial = new THREE.MeshStandardMaterial({ color: 0x6fae63, emissive: 0x4f8a43, emissiveIntensity: level.eyes ? 0.55 : 0.18, roughness: 0.3 });
  const pupilMaterial = new THREE.MeshBasicMaterial({ color: 0x16231b });
  const sparkleMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  [-1, 1].forEach((side) => {
    const eyeBase = new THREE.Group();
    let lift = 0;
    if (level.eyes >= 2) {
      const stalk = mesh(new THREE.CapsuleGeometry(0.035, 0.16 + level.eyes * 0.035, 3, 6), bodyMaterial, [0, 0.08, 0]);
      eyeBase.add(stalk);
      lift = 0.15 + level.eyes * 0.03;
    }
    const ball = new THREE.Group();
    const white = mesh(new THREE.SphereGeometry(eyeSize, 18, 14), eyeWhiteMaterial, [0, 0, 0]);
    const iris = mesh(new THREE.SphereGeometry(eyeSize * 0.64, 14, 11), irisMaterial, [0, 0, eyeSize * 0.44]);
    const pupil = mesh(new THREE.SphereGeometry(eyeSize * 0.42, 12, 9), pupilMaterial, [0, -eyeSize * 0.02, eyeSize * 0.66]);
    const sparkleBig = mesh(new THREE.SphereGeometry(eyeSize * 0.15, 8, 6), sparkleMaterial, [eyeSize * 0.26, eyeSize * 0.3, eyeSize * 0.88]);
    const sparkleSmall = mesh(new THREE.SphereGeometry(eyeSize * 0.075, 8, 6), sparkleMaterial, [-eyeSize * 0.2, -eyeSize * 0.14, eyeSize * 0.94]);
    ball.add(white, iris, pupil, sparkleBig, sparkleSmall);
    ball.position.y = lift;
    eyeBase.add(ball);
    eyeBase.userData.ball = ball;
    eyeBase.position.set(side * (0.26 + level.eyes * 0.03), 0.13, 0.44);
    eyeBase.rotation.y = side * 0.2;
    player.eyes.push(eyeBase);
    head.add(eyeBase);
  });

  const tailLength = 0.66 + level.swim * 0.22;
  const tail = mesh(new THREE.CapsuleGeometry(0.075 + level.swim * 0.025, tailLength, 5, 8), bodyMaterial, [0, 0.62, -0.98 - tailLength * 0.36]);
  tail.rotation.x = Math.PI / 2.5;
  const tailTuft = mesh(new THREE.SphereGeometry(0.15 + level.swim * 0.02, 12, 10), lightMaterial, [0, -(tailLength * 0.5 + 0.09), 0], [1, 1.15, 1]);
  tail.add(tailTuft);
  player.tail = tail;
  player.group.add(tail);

  if (level.swim) {
    const finMaterial = new THREE.MeshStandardMaterial({ color: 0x70c7a1, transparent: true, opacity: 0.78, side: THREE.DoubleSide, roughness: 0.5 });
    [-1, 1].forEach((side) => {
      const finGeometry = new THREE.BufferGeometry();
      finGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, side * (0.62 + level.swim * 0.08), -0.08, -0.18, side * 0.25, 0.06, 0.38], 3));
      finGeometry.computeVertexNormals();
      const fin = mesh(finGeometry, finMaterial.clone(), [side * 0.68, 0.61, 0.05]);
      player.group.add(fin);
    });
    const tailFin = mesh(new THREE.ConeGeometry(0.42 + level.swim * 0.09, 0.55, 3), finMaterial, [0, 0.62, -1.72 - level.swim * 0.18], [0.35, 1, 1]);
    tailFin.rotation.x = Math.PI / 2;
    tailFin.rotation.z = Math.PI / 2;
    player.group.add(tailFin);
  }

  if (level.jaws) {
    const jawLength = 0.38 + level.jaws * 0.08;
    [-1, 1].forEach((side) => {
      const jaw = mesh(new THREE.ConeGeometry(0.105 + level.jaws * 0.018, jawLength, 6), lightMaterial, [side * 0.2, 0.58, 1.56 + jawLength * 0.33]);
      jaw.rotation.x = Math.PI / 2;
      jaw.rotation.z = side * 0.13;
      player.group.add(jaw);
    });
  }

  if (level.armor) {
    for (let i = 0; i < 3 + level.armor * 2; i += 1) {
      const t = i / (2 + level.armor * 2);
      const plate = mesh(new THREE.DodecahedronGeometry(0.24 + level.armor * 0.025, 0), armorMaterial, [0, 1.13 - Math.abs(t - 0.45) * 0.25, lerp(-0.7, 0.58, t)], [1.22, 0.38, 1]);
      plate.rotation.y = i * 0.45;
      player.group.add(plate);
    }
  }

  if (level.camo) {
    const patchMaterial = new THREE.MeshStandardMaterial({ color: 0x385f42, roughness: 0.9 });
    for (let i = 0; i < 5 + level.camo * 2; i += 1) {
      const angle = i / (5 + level.camo * 2) * TAU;
      const patch = mesh(new THREE.SphereGeometry(randomRange(0.09, 0.17), 9, 6), patchMaterial, [Math.sin(angle) * 0.76, 0.65 + Math.sin(i * 2.7) * 0.28, Math.cos(angle) * 0.78], [1, 0.35, 1]);
      player.group.add(patch);
    }
  }

  if (level.wings) {
    const wingMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x9bdfb1, emissive: 0x294f3a, emissiveIntensity: 0.4,
      transparent: true, opacity: 0.62, side: THREE.DoubleSide, roughness: 0.35,
    });
    [-1, 1].forEach((side) => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.quadraticCurveTo(side * (0.95 + level.wings * 0.18), 0.38, side * (1.18 + level.wings * 0.27), -0.17);
      shape.quadraticCurveTo(side * 0.55, -0.43, 0, 0);
      const wing = mesh(new THREE.ShapeGeometry(shape, 10), wingMaterial.clone(), [side * 0.25, 1.0, -0.1]);
      wing.rotation.x = -Math.PI / 2.5;
      wing.rotation.z = side * -0.1;
      wing.userData.side = side;
      player.wings.push(wing);
      player.group.add(wing);
    });
  }

  if (level.toxin) {
    const toxinMaterial = new THREE.MeshStandardMaterial({ color: 0xd277b9, emissive: 0x602456, emissiveIntensity: 0.8, roughness: 0.48 });
    [-1, 1].forEach((side) => {
      const sac = mesh(new THREE.SphereGeometry(0.14 + level.toxin * 0.025, 12, 8), toxinMaterial, [side * 0.77, 0.62, 0.38], [1, 0.72, 1]);
      player.group.add(sac);
    });
  }

  if (level.digestion) {
    const glowMaterial = new THREE.MeshBasicMaterial({ color: 0xffd477, transparent: true, opacity: 0.65 });
    for (let i = 0; i < level.digestion + 2; i += 1) {
      const glow = mesh(new THREE.SphereGeometry(0.055 + i * 0.008, 8, 6), glowMaterial, [0.58 - i * 0.25, 0.43, 0.78], [1, 0.55, 0.35]);
      player.group.add(glow);
    }
  }

  player.group.scale.setScalar(1 + (state.generation - 1) * 0.012);
  updateSpeciesIdentity();
  updateTraitsUI();
}

player.group.position.copy(START_POSITION);
player.group.position.y = terrainHeight(START_POSITION.x, START_POSITION.z) + 0.66;
rebuildPlayer();

class Soundscape {
  constructor() {
    this.context = null;
    this.master = null;
    this.ambience = null;
  }

  start() {
    if (this.context) {
      this.context.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.gain.value = state.sound ? 0.12 : 0;
    this.master.connect(this.context.destination);
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 92;
    gain.gain.value = 0.022;
    oscillator.connect(gain).connect(this.master);
    oscillator.start();
    this.ambience = { oscillator, gain };
  }

  setEnabled(enabled) {
    if (!this.master || !this.context) return;
    this.master.gain.cancelScheduledValues(this.context.currentTime);
    this.master.gain.linearRampToValueAtTime(enabled ? 0.12 : 0, this.context.currentTime + 0.15);
  }

  tone(frequency = 440, duration = 0.14, type = 'sine', volume = 0.2, glide = 1) {
    if (!this.context || !state.sound) return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, frequency * glide), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  }

  collect() {
    this.tone(520, 0.16, 'sine', 0.24, 1.7);
    window.setTimeout(() => this.tone(790, 0.18, 'sine', 0.16, 1.25), 70);
  }

  danger() { this.tone(130, 0.32, 'sawtooth', 0.12, 0.68); }
  bite() { this.tone(180, 0.1, 'square', 0.1, 0.45); }
  evolve() {
    [260, 390, 520, 780].forEach((tone, index) => window.setTimeout(() => this.tone(tone, 0.42, 'sine', 0.16, 1.12), index * 90));
  }
}

const soundscape = new Soundscape();

function updateSpeciesIdentity() {
  if (!ui.species_name) return;
  const ordered = mutationCatalog
    .map((trait) => ({ ...trait, level: state.traits[trait.id] }))
    .filter((trait) => trait.level)
    .sort((a, b) => {
      const levelDifference = b.level - a.level;
      if (levelDifference) return levelDifference;
      return state.mutationHistory.indexOf(a.id) - state.mutationHistory.indexOf(b.id);
    });
  const names = {
    speed: 'Swiftstrider', jaws: 'Bramblejaw', camo: 'Shadehide', eyes: 'Starwatcher',
    armor: 'Stoneback', swim: 'Riverfin', wings: 'Skydrifter', toxin: 'Sporeblood', digestion: 'Deepgut',
  };
  const roots = {
    speed: 'Swift', jaws: 'Bramble', camo: 'Shade', eyes: 'Star', armor: 'Stone',
    swim: 'River', wings: 'Sky', toxin: 'Spore', digestion: 'Deep',
  };
  const suffixes = {
    speed: 'runner', jaws: 'jaw', camo: 'hide', eyes: 'seer', armor: 'back',
    swim: 'fin', wings: 'wing', toxin: 'blood', digestion: 'gut',
  };
  let speciesName = 'Common Mossling';
  if (ordered.length === 1) speciesName = `${ordered[0].level > 1 ? 'Greater ' : ''}${names[ordered[0].id]} Mossling`;
  if (ordered.length > 1) speciesName = `${ordered[0].level > 1 ? 'Greater ' : ''}${roots[ordered[0].id]}${suffixes[ordered[1].id]} Mossling`;
  ui.species_name.textContent = speciesName;
  ui.species_portrait.style.filter = state.traits.camo ? 'hue-rotate(22deg) saturate(.9)' : '';
}

function showToast(title, detail, icon = '✦', duration = 3200) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `<i>${icon}</i><div><strong>${title}</strong><small>${detail}</small></div>`;
  ui.toast_stack.appendChild(toast);
  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 380);
  }, duration);
}

const questCounters = { distance: 0, leaps: 0, bites: 0, mushrooms: 0, fruits: 0, nightTime: 0, shelterTime: 0, sprintTime: 0 };
const lastQuestPosition = new THREE.Vector3();
let questPositionReady = false;
let sideQuest = null;

const sideQuestPool = [
  {
    id: 'wander', icon: '✥', title: 'Roam the wilds', target: 120, unit: 'm',
    measure: () => questCounters.distance,
    reward: { label: 'Matures 8s sooner', apply: () => { state.survivalTarget = Math.max(6, state.survivalTarget - 8); } },
  },
  {
    id: 'sporecap', icon: '☂', title: 'Digest two sporecaps', target: 2, unit: '',
    measure: () => questCounters.mushrooms,
    eligible: () => state.food < state.foodTarget,
    reward: { label: '+1 reproduction energy', apply: () => { state.food = Math.min(state.foodTarget, state.food + 1); } },
  },
  {
    id: 'leap', icon: '⤴', title: 'Leap six times', target: 6, unit: '',
    measure: () => questCounters.leaps,
    reward: { label: '+30 energy', apply: () => { state.energy = clamp(state.energy + 30, 0, 100); } },
  },
  {
    id: 'bite', icon: '⋖', title: 'Bite a hunter', target: 1, unit: '',
    measure: () => questCounters.bites,
    reward: { label: 'Matures 10s sooner', apply: () => { state.survivalTarget = Math.max(6, state.survivalTarget - 10); } },
  },
  {
    id: 'explore', icon: '◈', title: 'Discover a new habitat', target: 1, unit: '',
    measure: () => state.visitedBiomes.size,
    eligible: () => state.visitedBiomes.size < 5,
    reward: { label: '+1 reproduction energy', apply: () => { state.food = Math.min(state.foodTarget, state.food + 1); } },
  },
  {
    id: 'river', icon: '≈', title: 'Brave the Silverrun for 6s', target: 6, unit: 's',
    measure: () => state.biomeTime.river,
    reward: { label: 'Matures 8s sooner', apply: () => { state.survivalTarget = Math.max(6, state.survivalTarget - 8); } },
  },
  {
    id: 'shelter', icon: '◇', title: 'Rest sheltered for 5s', target: 5, unit: 's',
    measure: () => questCounters.shelterTime,
    reward: { label: 'Warmth & health restored', apply: () => { state.warmth = clamp(state.warmth + 30, 0, 100); state.health = clamp(state.health + 15, 0, 100); } },
  },
  {
    id: 'night', icon: '☾', title: 'Endure 10s of night', target: 10, unit: 's',
    measure: () => questCounters.nightTime,
    reward: { label: '+1 reproduction energy', apply: () => { state.food = Math.min(state.foodTarget, state.food + 1); } },
  },
  {
    id: 'sprint', icon: '⇢', title: 'Sprint for 5s', target: 5, unit: 's',
    measure: () => questCounters.sprintTime,
    reward: { label: '+25 energy', apply: () => { state.energy = clamp(state.energy + 25, 0, 100); } },
  },
];

function assignSideQuest(previousId = null) {
  const pool = sideQuestPool.filter((quest) => quest.id !== previousId && (!quest.eligible || quest.eligible()));
  const def = pool[Math.floor(Math.random() * pool.length)] || sideQuestPool[0];
  sideQuest = { def, start: def.measure() };
}

function sideQuestProgress() {
  if (!sideQuest) return 0;
  return clamp(sideQuest.def.measure() - sideQuest.start, 0, sideQuest.def.target);
}

function updateSideQuest(delta) {
  if (questPositionReady) {
    const step = distance2D(player.group.position, lastQuestPosition);
    if (step < 3) questCounters.distance += step;
  }
  lastQuestPosition.copy(player.group.position);
  questPositionReady = true;
  if (state.worldClock > 0.72 || state.worldClock < 0.16) questCounters.nightTime += delta;
  if (state.inShelter && state.warmth >= 85) questCounters.shelterTime += delta;
  if (state.sprinting && state.moving) questCounters.sprintTime += delta;
  if (!sideQuest) return;
  const def = sideQuest.def;
  if (sideQuestProgress() >= def.target) {
    def.reward.apply();
    showToast(`Instinct fulfilled · ${def.title}`, def.reward.label, def.icon, 4600);
    soundscape.tone(495, 0.5, 'sine', 0.14, 1.6);
    assignSideQuest(def.id);
    updateUI(true);
  }
}

function resetVitals(retry = false) {
  state.health = 100;
  state.energy = 100;
  state.warmth = 100;
  state.food = 0;
  state.age = 0;
  state.ready = false;
  state.dead = false;
  state.inShelter = false;
  state.jumpHeight = 0;
  state.jumpVelocity = 0;
  state.foodTarget = Math.min(6, 2 + state.generation);
  state.survivalTarget = Math.min(45, 18 + state.generation * 4);
  state.biomeTime = { meadow: 0, forest: 0, river: 0, marsh: 0, highlands: 0 };
  player.group.position.copy(START_POSITION);
  player.group.position.y = terrainHeight(START_POSITION.x, START_POSITION.z) + 0.66;
  predators.forEach((predator, index) => {
    predator.group.position.copy(predator.origin);
    predator.group.position.y = terrainHeight(predator.origin.x, predator.origin.z) + 0.05;
    predator.health = 100;
    predator.stun = index * 0.35;
    predator.state = 'patrol';
    predator.chaseTimer = 0;
    predator.rest = 0;
  });
  questPositionReady = false;
  assignSideQuest(sideQuest?.def.id ?? null);
  updateNestState();
  updateUI(true);
  if (retry) showToast('Variation persists', 'Try a different route through this generation.', '⌬');
}

function updateNestState() {
  const intensity = state.ready ? 1 : 0;
  nest.ring.material.opacity = state.ready ? 0.72 : 0.08;
  nest.ring.scale.setScalar(state.ready ? 1.2 : 1);
  nest.beacon.material.opacity = state.ready ? 0.2 : 0;
  nest.light.intensity = intensity * 2.4;
}

function startGame() {
  state.started = true;
  state.paused = false;
  state.modal = null;
  ui.start_modal.classList.add('is-hidden');
  ui.ui.classList.remove('is-hidden');
  ui.touch_controls.setAttribute('aria-hidden', 'false');
  soundscape.start();
  showToast('You are alive', 'Green glimmers are food. Every step costs energy.', '✦', 4200);
  window.setTimeout(() => showToast('The nest remembers', 'Gather enough energy, then return to the woven nest.', '⌬', 4300), 2200);
}

function setPaused(paused) {
  if (!state.started || state.dead || state.modal === 'mutation' || state.modal === 'help') return;
  state.paused = paused;
  state.modal = paused ? 'pause' : null;
  ui.pause_modal.classList.toggle('is-hidden', !paused);
}

function openHelp() {
  if (!state.started) return;
  state.paused = true;
  state.modal = 'help';
  ui.help_modal.classList.remove('is-hidden');
}

function closeHelp() {
  ui.help_modal.classList.add('is-hidden');
  state.paused = false;
  state.modal = null;
}

function die(cause) {
  if (state.dead) return;
  state.dead = true;
  state.paused = true;
  state.modal = 'death';
  ui.death_summary.textContent = `${cause} ended generation ${state.generation}, but the same variation can face the ecosystem again.`;
  ui.death_modal.classList.remove('is-hidden');
  soundscape.tone(190, 0.8, 'sine', 0.16, 0.35);
}

function traitLevelLabel(level) {
  return ['I', 'II', 'III'][level - 1] || 'I';
}

function pickMutationChoices() {
  const available = mutationCatalog.filter((trait) => state.traits[trait.id] < 3);
  const dominantBiome = Object.entries(state.biomeTime).sort((a, b) => b[1] - a[1])[0]?.[0] || state.biome.id;
  const favored = available.filter((trait) => trait.pressure.includes(dominantBiome));
  const selected = [];
  if (favored.length) selected.push(favored[Math.floor(seededRandom() * favored.length)]);
  const shuffled = [...available].sort(() => seededRandom() - 0.5);
  for (const trait of shuffled) {
    if (!selected.some((item) => item.id === trait.id)) selected.push(trait);
    if (selected.length === 3) break;
  }
  if (selected.length < 3) {
    mutationCatalog.filter((trait) => !selected.some((item) => item.id === trait.id)).slice(0, 3 - selected.length).forEach((trait) => selected.push(trait));
  }
  return selected;
}

function openMutation() {
  if (state.modal === 'mutation') return;
  state.paused = true;
  state.modal = 'mutation';
  state.selectedMutationIds = pickMutationChoices().map((trait) => trait.id);
  ui.mutation_choices.innerHTML = '';
  state.selectedMutationIds.forEach((id, index) => {
    const trait = mutationCatalog.find((item) => item.id === id);
    const nextLevel = state.traits[id] + 1;
    const button = document.createElement('button');
    button.className = 'mutation-choice';
    button.type = 'button';
    button.innerHTML = `
      <span class="choice-number">${index + 1}</span>
      <div class="mutation-visual"><i>${trait.icon}</i></div>
      <span class="choice-type">${trait.type} · Tier ${traitLevelLabel(nextLevel)}</span>
      <h3>${nextLevel > 1 ? `Greater ${trait.name}` : trait.name}</h3>
      <p>${trait.description}</p>
      <div class="tradeoffs"><span><i>↑</i> ${trait.benefit}</span><span><i>↓</i> ${trait.cost}</span></div>
    `;
    button.addEventListener('click', () => chooseMutation(id));
    ui.mutation_choices.appendChild(button);
  });
  ui.mutation_modal.classList.remove('is-hidden');
  soundscape.tone(420, 0.5, 'sine', 0.12, 1.6);
}

function chooseMutation(id) {
  if (state.modal !== 'mutation') return;
  const trait = mutationCatalog.find((item) => item.id === id);
  state.traits[id] = Math.min(3, state.traits[id] + 1);
  state.mutationHistory.push(id);
  state.generation += 1;
  ui.mutation_modal.classList.add('is-hidden');
  state.modal = null;
  state.paused = false;
  rebuildPlayer();
  resetVitals();
  ui.mutation_flash.classList.remove('is-active');
  void ui.mutation_flash.offsetWidth;
  ui.mutation_flash.classList.add('is-active');
  burstParticles(player.group.position, 0xd9ff8f, 38, 4.4);
  soundscape.evolve();
  showToast(`${trait.name} inherited`, `${trait.benefit} · ${trait.cost}`, trait.icon, 5200);
}

const keys = new Set();
let touchVector = { x: 0, y: 0 };
let joystickPointer = null;

function tryLeap() {
  if (!state.started || state.paused || !state.grounded || state.energy < 4) return;
  state.jumpVelocity = 6.0 + state.traits.wings * 0.45;
  state.grounded = false;
  questCounters.leaps += 1;
  state.energy = Math.max(0, state.energy - 2.5 - state.traits.wings * 0.4);
  soundscape.tone(260, 0.12, 'sine', 0.08, 1.7);
}

function tryBite() {
  if (!state.started || state.paused || state.biteCooldown > 0 || state.energy < 2) return;
  state.biteCooldown = Math.max(0.32, 0.58 - state.traits.jaws * 0.06);
  state.energy = Math.max(0, state.energy - 1.1 - state.traits.jaws * 0.25);
  soundscape.bite();
  let hit = false;
  predators.forEach((predator) => {
    const distance = distance2D(player.group.position, predator.group.position);
    if (distance < 2.45 + state.traits.jaws * 0.25) {
      const toward = tempVector.copy(predator.group.position).sub(player.group.position).setY(0).normalize();
      const forward = tempVectorB.set(Math.sin(player.facing), 0, Math.cos(player.facing));
      if (toward.dot(forward) > -0.15) {
        predator.health -= 22 + state.traits.jaws * 18;
        predator.stun = 0.75 + state.traits.jaws * 0.18;
        predator.group.position.addScaledVector(toward, 0.8);
        burstParticles(predator.group.position, 0xff9b79, 10, 1.8);
        hit = true;
        if (predator.health <= 0) {
          predator.health = 100;
          predator.group.position.copy(predator.origin);
          predator.group.position.y = terrainHeight(predator.origin.x, predator.origin.z) + 0.05;
          predator.stun = 7;
          state.energy = Math.min(100, state.energy + 8);
          showToast('Hunter repelled', 'Defense created a moment to feed and flee.', '⋖');
        }
      }
    }
  });
  if (hit) questCounters.bites += 1;
  player.group.userData.biteAnimation = 0.24;
  if (!hit && state.traits.jaws) burstParticles(player.group.position.clone().add(new THREE.Vector3(0, 0.5, 1)), 0xddeea1, 3, 0.5);
}

window.addEventListener('keydown', (event) => {
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyE'].includes(event.code)) event.preventDefault();
  if (event.repeat && ['Space', 'KeyE'].includes(event.code)) return;
  keys.add(event.code);
  if (event.code === 'Space') tryLeap();
  if (event.code === 'KeyE') tryBite();
  if (event.code === 'Escape') {
    if (state.modal === 'help') closeHelp();
    else if (state.modal === 'pause') setPaused(false);
    else setPaused(true);
  }
  if (state.modal === 'mutation' && ['Digit1', 'Digit2', 'Digit3'].includes(event.code)) {
    const index = Number(event.code.at(-1)) - 1;
    if (state.selectedMutationIds[index]) chooseMutation(state.selectedMutationIds[index]);
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => {
  keys.clear();
  if (state.started && !state.paused && !state.dead) setPaused(true);
});

ui.start_button.addEventListener('click', startGame);
ui.pause_button.addEventListener('click', () => setPaused(true));
ui.resume_button.addEventListener('click', () => setPaused(false));
ui.help_button.addEventListener('click', openHelp);
ui.close_help.addEventListener('click', closeHelp);
ui.restart_button.addEventListener('click', () => window.location.reload());
ui.retry_button.addEventListener('click', () => {
  ui.death_modal.classList.add('is-hidden');
  state.modal = null;
  state.paused = false;
  resetVitals(true);
});
ui.sound_button.addEventListener('click', () => {
  state.sound = !state.sound;
  ui.sound_button.textContent = state.sound ? '♬' : '×';
  soundscape.setEnabled(state.sound);
});
ui.touch_bite.addEventListener('pointerdown', (event) => { event.preventDefault(); tryBite(); });
ui.touch_leap.addEventListener('pointerdown', (event) => { event.preventDefault(); tryLeap(); });

function updateJoystick(event) {
  const rect = ui.joystick.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const max = rect.width * 0.32;
  const dx = event.clientX - centerX;
  const dy = event.clientY - centerY;
  const length = Math.hypot(dx, dy);
  const scale = length > max ? max / length : 1;
  const x = dx * scale;
  const y = dy * scale;
  touchVector = { x: x / max, y: y / max };
  ui.joystick_knob.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
}

ui.joystick.addEventListener('pointerdown', (event) => {
  joystickPointer = event.pointerId;
  ui.joystick.setPointerCapture(event.pointerId);
  updateJoystick(event);
});
ui.joystick.addEventListener('pointermove', (event) => {
  if (event.pointerId === joystickPointer) updateJoystick(event);
});
const releaseJoystick = (event) => {
  if (event.pointerId !== joystickPointer) return;
  joystickPointer = null;
  touchVector = { x: 0, y: 0 };
  ui.joystick_knob.style.transform = 'translate(-50%, -50%)';
};
ui.joystick.addEventListener('pointerup', releaseJoystick);
ui.joystick.addEventListener('pointercancel', releaseJoystick);

let cameraDragPointer = null;
const lastDragPoint = { x: 0, y: 0 };
renderer.domElement.style.touchAction = 'none';
renderer.domElement.style.cursor = 'grab';
renderer.domElement.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  cameraDragPointer = event.pointerId;
  lastDragPoint.x = event.clientX;
  lastDragPoint.y = event.clientY;
  renderer.domElement.setPointerCapture(event.pointerId);
  renderer.domElement.style.cursor = 'grabbing';
});
renderer.domElement.addEventListener('pointermove', (event) => {
  if (event.pointerId !== cameraDragPointer) return;
  cameraOrbit.yaw -= (event.clientX - lastDragPoint.x) * 0.006;
  cameraOrbit.pitch = clamp(cameraOrbit.pitch + (event.clientY - lastDragPoint.y) * 0.004, 0.12, 1.32);
  lastDragPoint.x = event.clientX;
  lastDragPoint.y = event.clientY;
});
const releaseCameraDrag = (event) => {
  if (event.pointerId !== cameraDragPointer) return;
  cameraDragPointer = null;
  renderer.domElement.style.cursor = 'grab';
};
renderer.domElement.addEventListener('pointerup', releaseCameraDrag);
renderer.domElement.addEventListener('pointercancel', releaseCameraDrag);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  composer.setSize(window.innerWidth, window.innerHeight);
  bloomPass.setSize(window.innerWidth, window.innerHeight);
});

function movementStats() {
  const speed = 4.35
    * (1 + state.traits.speed * 0.24)
    * (1 - state.traits.armor * 0.09)
    * (1 - state.traits.swim * (state.inWater ? 0 : 0.06))
    * (1 - state.traits.digestion * 0.05);
  return {
    speed: Math.max(2.25, speed),
    damageReduction: Math.min(0.66, state.traits.armor * 0.22),
    sense: 24 + state.traits.eyes * 10,
    foodEnergy: (1 + state.traits.digestion * 0.24) * (1 - state.traits.toxin * 0.08),
  };
}

function updatePlayerMovement(delta) {
  moveDirection.set(0, 0, 0);
  if (keys.has('KeyW')) moveDirection.z -= 1;
  if (keys.has('KeyS')) moveDirection.z += 1;
  if (keys.has('KeyA')) moveDirection.x -= 1;
  if (keys.has('KeyD')) moveDirection.x += 1;
  moveDirection.x += touchVector.x;
  moveDirection.z += touchVector.y;
  if (moveDirection.lengthSq() > 1) moveDirection.normalize();
  // Steer relative to the current camera orbit so "up" always moves away from the viewer
  moveDirection.applyAxisAngle(UP, cameraOrbit.yaw - CAMERA_HOME_YAW);

  state.moving = moveDirection.lengthSq() > 0.02;
  state.sprinting = state.moving && (keys.has('ShiftLeft') || keys.has('ShiftRight') || Math.hypot(touchVector.x, touchVector.y) > 0.88) && state.energy > 5;
  const stats = movementStats();
  let surfaceMultiplier = 1;
  state.inWater = inRiver(player.group.position.x, player.group.position.z);
  if (state.inWater) surfaceMultiplier = Math.min(1.02, 0.38 + state.traits.swim * 0.22);
  if (state.biome.id === 'marsh') surfaceMultiplier *= 0.82 + state.traits.toxin * 0.04;
  const sprintMultiplier = state.sprinting ? 1.58 : 1;
  const step = stats.speed * surfaceMultiplier * sprintMultiplier * delta;

  if (state.moving) {
    player.group.position.addScaledVector(moveDirection, step);
    const boundaryDistance = Math.hypot(player.group.position.x, player.group.position.z);
    if (boundaryDistance > ARENA_RADIUS) {
      player.group.position.x *= ARENA_RADIUS / boundaryDistance;
      player.group.position.z *= ARENA_RADIUS / boundaryDistance;
    }
    const targetFacing = Math.atan2(moveDirection.x, moveDirection.z);
    let facingDifference = targetFacing - player.facing;
    while (facingDifference > Math.PI) facingDifference -= TAU;
    while (facingDifference < -Math.PI) facingDifference += TAU;
    const turnRate = Math.max(2.2, 7 - state.traits.jaws * 0.7);
    player.facing += facingDifference * Math.min(1, delta * turnRate);
    player.group.rotation.y = player.facing;
  }

  if (!state.grounded) {
    const wingLift = state.traits.wings && keys.has('Space') && state.jumpVelocity < 1 ? state.traits.wings * 4.0 : 0;
    state.jumpVelocity -= Math.max(4.5, 14 - wingLift) * delta;
    state.jumpHeight += state.jumpVelocity * delta;
    if (state.jumpHeight <= 0) {
      state.jumpHeight = 0;
      state.jumpVelocity = 0;
      state.grounded = true;
    }
  }

  const ground = terrainHeight(player.group.position.x, player.group.position.z);
  const swimSurface = state.inWater ? Math.max(ground, WATER_LEVEL - 0.36 + state.traits.swim * 0.08) : ground;
  player.group.position.y = swimSurface + 0.66 + state.jumpHeight;
}

function updatePlayerVisuals(delta, elapsed) {
  player.visualTime += delta;
  const pace = state.moving ? (state.sprinting ? 14 : 9) : 2.2;
  player.legs.forEach((leg) => {
    const amount = state.moving ? 0.5 : 0.035;
    leg.rotation.x = Math.sin(player.visualTime * pace + leg.userData.phase) * amount;
    leg.rotation.z = leg.position.x < 0 ? -0.08 : 0.08;
  });
  if (player.body) {
    const breathe = 1 + Math.sin(elapsed * 3.2) * 0.018;
    player.body.scale.y = (player.body.userData.baseScaleY ?? 0.72) * breathe;
  }
  if (player.head) {
    player.head.rotation.z = Math.sin(elapsed * 1.6) * 0.045;
    player.head.rotation.x = Math.sin(elapsed * 3.2 + 0.9) * 0.028;
    player.head.position.y = player.head.userData.baseY + Math.sin(elapsed * 3.2) * 0.014;
  }
  const blinkCycle = (elapsed + 0.6) % 3.4;
  const eyeOpenness = blinkCycle < 0.22 ? Math.max(0.1, 1 - Math.sin((blinkCycle / 0.22) * Math.PI) * 0.9) : 1;
  player.eyes.forEach((eyeBase) => {
    if (eyeBase.userData.ball) eyeBase.userData.ball.scale.y = eyeOpenness;
  });
  if (player.tail) {
    player.tail.rotation.z = Math.sin(elapsed * (state.inWater ? 9 : 4.5)) * (state.inWater ? 0.65 : 0.18);
  }
  player.wings.forEach((wing) => {
    const open = state.grounded ? 0.15 : 0.9;
    wing.rotation.z = wing.userData.side * (-0.1 + open * 0.3 + Math.sin(elapsed * 9) * (state.grounded ? 0.03 : 0.12));
    wing.scale.setScalar(lerp(0.72, 1, open));
  });
  if (player.group.userData.biteAnimation > 0) {
    player.group.userData.biteAnimation -= delta;
    player.group.scale.z = 1 + Math.sin((player.group.userData.biteAnimation / 0.24) * Math.PI) * 0.08;
  } else {
    const scale = 1 + (state.generation - 1) * 0.012;
    player.group.scale.lerp(new THREE.Vector3(scale, scale, scale), delta * 8);
  }
}

function applyDamage(amount, cause, knockbackFrom = null) {
  if (state.invulnerable > 0 || state.dead) return;
  const reduction = movementStats().damageReduction;
  state.health = Math.max(0, state.health - amount * (1 - reduction));
  state.invulnerable = 0.45;
  if (knockbackFrom) {
    tempVector.copy(player.group.position).sub(knockbackFrom).setY(0).normalize();
    player.group.position.addScaledVector(tempVector, 1.1);
  }
  burstParticles(player.group.position, 0xff786f, 9, 1.8);
  soundscape.danger();
  if (state.health <= 0) die(cause);
}

function updatePredators(delta, elapsed) {
  let closestDistance = Infinity;
  let activeHunters = 0;
  predators.forEach((predator) => {
    predator.attackCooldown = Math.max(0, predator.attackCooldown - delta);
    predator.stun = Math.max(0, predator.stun - delta);
    const distance = distance2D(predator.group.position, player.group.position);
    closestDistance = Math.min(closestDistance, distance);
    const forestCover = state.biome.id === 'forest' && !state.sprinting ? 0.72 : 1;
    const stillnessCover = !state.moving ? 0.68 : 1;
    const camouflage = Math.max(0.34, 1 - state.traits.camo * 0.2);
    const nightBonus = state.worldClock > 0.72 || state.worldClock < 0.16 ? 1.25 : 1;
    const detectionRadius = (14 + state.generation * 0.45) * forestCover * stillnessCover * camouflage * nightBonus;
    predator.rest = Math.max(0, predator.rest - delta);
    if (predator.state === 'chase') {
      predator.chaseTimer += delta;
      const exhausted = predator.chaseTimer > predator.giveUpAfter;
      if (exhausted || distance > detectionRadius * 1.55 || state.inShelter) {
        predator.state = 'patrol';
        predator.chaseTimer = 0;
        if (exhausted) {
          predator.rest = randomRange(5, 8);
          predator.stun = Math.max(predator.stun, 0.9);
          burstParticles(predator.group.position, 0xb9a68f, 6, 1.1);
        }
      }
    } else if (distance < detectionRadius && !state.inShelter && predator.rest <= 0) {
      predator.state = 'chase';
      predator.chaseTimer = 0;
    }
    predator.eyeMaterial.color.set(predator.state === 'chase' ? 0xff5a38 : predator.rest > 0 ? 0x8a6a52 : 0xe08a4f);

    let target;
    if (predator.state === 'chase') {
      target = player.group.position;
      activeHunters += 1;
    } else {
      predator.angle += delta * (0.22 + predator.variant * 0.03);
      target = tempVector.set(
        predator.origin.x + Math.cos(predator.angle) * (6 + predator.variant * 2),
        0,
        predator.origin.z + Math.sin(predator.angle * 0.81) * (5 + predator.variant),
      );
    }
    if (predator.stun <= 0) {
      const direction = tempVectorB.copy(target).sub(predator.group.position).setY(0);
      if (direction.lengthSq() > 0.1) {
        direction.normalize();
        const chaseBoost = predator.state === 'chase' ? 1.45 + state.generation * 0.015 : 0.62;
        predator.group.position.addScaledVector(direction, predator.speed * chaseBoost * delta);
        const yaw = Math.atan2(direction.x, direction.z);
        predator.group.rotation.y = yaw;
      }
    }
    const y = terrainHeight(predator.group.position.x, predator.group.position.z);
    predator.group.position.y = y + 0.05;
    predator.legs.forEach((leg) => {
      leg.rotation.x = Math.sin(elapsed * (predator.state === 'chase' ? 11 : 5) + leg.userData.phase) * 0.48;
    });
    predator.tail.rotation.z = Math.sin(elapsed * 5 + predator.phase) * 0.28;
    if (distance < 1.75 && predator.attackCooldown <= 0 && predator.stun <= 0 && !state.inShelter) {
      predator.attackCooldown = 1.4;
      applyDamage(13 + state.generation * 0.7, 'A hungry ridge-stalker', predator.group.position);
    }
  });
  return { closestDistance, activeHunters };
}

function collectFood(food) {
  food.active = false;
  food.respawn = randomRange(20, 30);
  food.group.visible = false;
  state.food = Math.min(state.foodTarget, state.food + 1);
  if (food.type === 'mushroom') questCounters.mushrooms += 1;
  else questCounters.fruits += 1;
  const gain = 22 * movementStats().foodEnergy;
  state.energy = Math.min(100, state.energy + gain);
  state.health = Math.min(100, state.health + Math.max(3, 7 * (1 - state.traits.camo * 0.08)));
  burstParticles(food.group.position, food.type === 'mushroom' ? 0xffb18c : 0xcfff7e, 18, 2.4);
  soundscape.collect();
  showToast(food.type === 'mushroom' ? 'Sporecap digested' : 'Sunfruit digested', `+${Math.round(gain)} energy · ${state.foodTarget - state.food} more for offspring`, '✦', 2200);
}

function updateFoods(delta, elapsed) {
  foods.forEach((food) => {
    if (!food.active) {
      food.respawn -= delta;
      if (food.respawn <= 0) {
        food.active = true;
        food.group.visible = true;
      }
      return;
    }
    food.group.position.y = food.baseY + Math.sin(elapsed * 1.8 + food.phase) * 0.08;
    food.group.userData.orbit.rotation.y += delta * 0.9;
    const pulse = 1 + Math.sin(elapsed * 2.4 + food.phase) * 0.1;
    food.group.userData.aura.scale.setScalar(pulse);
    if (distance2D(player.group.position, food.group.position) < 1.45) collectFood(food);
  });
}

function updateHazards(delta, elapsed) {
  let hazard = null;
  hazardZones.forEach((zone) => {
    const distance = distance2D(player.group.position, zone.center);
    if (distance >= zone.radius) return;
    hazard = zone.type;
    if (zone.type === 'toxin') {
      const resistance = Math.min(0.94, state.traits.toxin * 0.7);
      state.health = Math.max(0, state.health - delta * 4.2 * (1 - resistance) * (1 - movementStats().damageReduction * 0.3));
      state.energy = Math.max(0, state.energy - delta * 1.4 * (1 - resistance));
      if (Math.floor(elapsed * 2) !== Math.floor((elapsed - delta) * 2) && state.traits.toxin === 0) burstParticles(player.group.position, 0xc179dc, 2, 0.6);
      if (state.health <= 0) die('Toxic spores');
    } else if (zone.type === 'thorns' && state.moving) {
      state.health = Math.max(0, state.health - delta * 2.9 * (1 - movementStats().damageReduction));
      if (state.health <= 0) die('A maze of thorns');
    } else if (zone.type === 'heat') {
      state.warmth = Math.min(100, state.warmth + delta * 14);
      if (state.warmth > 96 && distance < zone.radius * 0.55) state.health = Math.max(0, state.health - delta * 2.2);
      if (state.health <= 0) die('Scalding geothermal vents');
    }
  });
  const marsh = hazardZones[0]?.group;
  if (marsh) {
    marsh.children.forEach((child) => {
      if (child.userData.bubbleOffset !== undefined) child.position.y = 0.15 + ((elapsed * 0.35 + child.userData.bubbleOffset) % 1) * 0.75;
    });
  }
  return hazard;
}

const weatherTypes = {
  clear: { label: 'Clear', icon: '◌', fog: 0.0095, warmth: 0.14 },
  rain: { label: 'Soft rain', icon: '≋', fog: 0.013, warmth: -0.42 },
  storm: { label: 'Thunderstorm', icon: 'ϟ', fog: 0.017, warmth: -0.9 },
  mist: { label: 'River mist', icon: '≈', fog: 0.022, warmth: -0.24 },
};

function changeWeather(next = null) {
  const options = ['clear', 'rain', 'mist', 'clear', 'storm'];
  let chosen = next || options[Math.floor(seededRandom() * options.length)];
  if (chosen === state.weather) chosen = options[(options.indexOf(chosen) + 1 + Math.floor(seededRandom() * 2)) % options.length];
  state.weather = chosen;
  state.weatherTimer = chosen === 'storm' ? randomRange(22, 31) : randomRange(31, 48);
  rain.lines.visible = chosen === 'rain' || chosen === 'storm';
  ui.weather_vignette.classList.toggle('is-storm', chosen === 'storm');
  const info = weatherTypes[chosen];
  showToast(info.label, chosen === 'storm' ? 'Caves and dense forest preserve warmth.' : chosen === 'rain' ? 'Water returns; exposed bodies cool faster.' : chosen === 'mist' ? 'Sight shortens across the lowlands.' : 'Warmth returns to open ground.', info.icon, 3400);
}

function updateWeather(delta, elapsed) {
  state.weatherTimer -= delta;
  if (state.weatherTimer <= 0) changeWeather();
  const targetIntensity = state.weather === 'clear' ? 0 : state.weather === 'storm' ? 1 : 0.62;
  state.weatherIntensity = lerp(state.weatherIntensity, targetIntensity, delta * 0.7);
  const weather = weatherTypes[state.weather];
  scene.fog.density = lerp(scene.fog.density, weather.fog, delta * 0.8);
  const targetCloudCover = state.weather === 'clear' ? 0.3 : state.weather === 'mist' ? 0.55 : state.weather === 'rain' ? 0.78 : 0.95;
  skyUniforms.cloudCover.value = lerp(skyUniforms.cloudCover.value, targetCloudCover, delta * 0.5);
  if (rain.lines.visible) {
    rain.lines.position.x = player.group.position.x;
    rain.lines.position.z = player.group.position.z;
    const positions = rain.lines.geometry.attributes.position;
    const storm = state.weather === 'storm';
    const fallSpeed = storm ? 34 : 20;
    const drift = storm ? 4.5 : 1.2;
    const streak = storm ? 0.55 : 0.32;
    for (let i = 0; i < rain.drops.length; i += 1) {
      const drop = rain.drops[i];
      drop.y -= fallSpeed * delta;
      drop.x += drift * delta;
      if (drop.y < -2) drop.y += 32;
      if (drop.x > 35) drop.x -= 70;
      positions.setXYZ(i * 2, drop.x, drop.y, drop.z);
      positions.setXYZ(i * 2 + 1, drop.x - drift * 0.016, drop.y + streak, drop.z);
    }
    positions.needsUpdate = true;
    rain.material.opacity = storm ? 0.62 : 0.38;
  }
  if (state.weather === 'storm' && seededRandom() < delta * 0.045) {
    renderer.toneMappingExposure = 1.7;
    window.setTimeout(() => { renderer.toneMappingExposure = 1.05; }, 80);
    soundscape.tone(62, 0.9, 'sawtooth', 0.09, 0.65);
  }
}

const dayPalette = {
  nightTop: new THREE.Color(0x0a1524),
  dayTop: new THREE.Color(0x477e8c),
  duskTop: new THREE.Color(0x3d3a66),
  nightHorizon: new THREE.Color(0x27334a),
  dayHorizon: new THREE.Color(0xd8dcaa),
  duskHorizon: new THREE.Color(0xf59a5c),
  nightFog: new THREE.Color(0x16202f),
  dayFog: new THREE.Color(0x7ba093),
  duskFog: new THREE.Color(0x9a7767),
  sunLow: new THREE.Color(0xff8442),
  sunHigh: new THREE.Color(0xfff3d6),
  hemiNight: new THREE.Color(0x35476b),
  hemiDay: new THREE.Color(0xc9eddd),
};
const tempColor = new THREE.Color();
const tempColorB = new THREE.Color();

function updateDayCycle(delta) {
  state.worldClock += delta / 190;
  if (state.worldClock >= 1) {
    state.worldClock -= 1;
    state.day += 1;
  }
  // Sunrise at the 0.08 starting clock so "Dawn" actually looks like dawn
  const angle = (state.worldClock - 0.08) * TAU;
  const sunHeight = Math.sin(angle);
  const daylight = smoothstep(-0.15, 0.28, sunHeight);
  const twilight = 1 - smoothstep(0.06, 0.4, Math.abs(sunHeight));
  const nightness = 1 - daylight;

  sunLight.position.set(Math.cos(angle) * 55, sunHeight * 52 + 8, 25);
  sunLight.color.lerpColors(dayPalette.sunLow, dayPalette.sunHigh, smoothstep(0.02, 0.45, sunHeight));
  sunLight.intensity = lerp(0.05, 3.2, daylight) * (1 - state.weatherIntensity * 0.3);
  moonLight.position.set(-Math.cos(angle) * 45, -sunHeight * 44 + 12, -20);
  moonLight.intensity = nightness * 0.55 * (1 - state.weatherIntensity * 0.3);
  hemisphereLight.intensity = lerp(0.62, 2.4, daylight) * (1 - state.weatherIntensity * 0.2);
  hemisphereLight.color.lerpColors(dayPalette.hemiNight, dayPalette.hemiDay, daylight);

  // Sky palette: night -> day, pulled toward warm tones at dawn and dusk
  skyUniforms.topColor.value.lerpColors(dayPalette.nightTop, dayPalette.dayTop, daylight)
    .lerp(dayPalette.duskTop, twilight * 0.55);
  skyUniforms.horizonColor.value.lerpColors(dayPalette.nightHorizon, dayPalette.dayHorizon, daylight)
    .lerp(dayPalette.duskHorizon, twilight * 0.8);
  skyUniforms.bottomColor.value.copy(skyUniforms.horizonColor.value).multiplyScalar(0.62);
  scene.fog.color.lerpColors(dayPalette.nightFog, dayPalette.dayFog, daylight)
    .lerp(dayPalette.duskFog, twilight * 0.55);
  scene.background.copy(scene.fog.color);

  // Feed the sky and water shaders
  tempVector.copy(sunLight.position).normalize();
  skyUniforms.sunDirection.value.copy(tempVector);
  skyUniforms.moonDirection.value.copy(moonLight.position).normalize();
  skyUniforms.dayLight.value = daylight;
  tempColor.copy(sunLight.color);
  skyUniforms.sunColor.value.copy(tempColor).multiplyScalar(lerp(0.15, 1, daylight));
  const water = river.uniforms;
  water.sunDirection.value.copy(daylight > 0.12 ? skyUniforms.sunDirection.value : skyUniforms.moonDirection.value);
  water.sunColor.value.copy(daylight > 0.12 ? tempColor : tempColorB.set(0x9fb6e0));
  water.glintStrength.value = lerp(0.3, 1, daylight) * (1 - state.weatherIntensity * 0.5);
  water.skyColor.value.copy(skyUniforms.horizonColor.value).lerp(skyUniforms.topColor.value, 0.4);
  water.deepColor.value.set(0x1c5b5c).lerp(tempColorB.set(0x0d1f30), nightness * 0.8);
  water.shallowColor.value.set(0x59b8ae).lerp(tempColorB.set(0x27455e), nightness * 0.8);

  ambientParticles.material.opacity = lerp(0.72, 0.25, daylight);
  ambientParticles.material.size = lerp(0.44, 0.3, daylight);
  const phase = state.worldClock < 0.18 ? 'Dawn' : state.worldClock < 0.48 ? 'Day' : state.worldClock < 0.66 ? 'Dusk' : 'Night';
  return { daylight, nightness, phase };
}

function updateSurvival(delta, predatorInfo, hazard) {
  const stats = movementStats();
  state.biomeTime[state.biome.id] += delta;
  const movementCost = state.moving ? 0.36 * (1 + state.traits.speed * 0.16) : 0;
  const sprintCost = state.sprinting ? 1.28 * (1 + state.traits.wings * 0.13) : 0;
  const visionCost = state.traits.eyes * 0.035;
  const waterCost = state.inWater ? Math.max(0.08, 0.7 - state.traits.swim * 0.2) : 0;
  const baseCost = 0.2 + state.generation * 0.007;
  state.energy = Math.max(0, state.energy - delta * (baseCost + movementCost + sprintCost + visionCost + waterCost));

  state.inShelter = distance2D(player.group.position, CAVE_POSITION) < 5.4;
  const forestShelter = state.biome.id === 'forest' && !state.sprinting;
  let warmthDelta = weatherTypes[state.weather].warmth;
  if (state.inShelter) warmthDelta = 2.7;
  else if (forestShelter && warmthDelta < 0) warmthDelta *= 0.38;
  if (state.inWater) warmthDelta -= 0.55 * Math.max(0.3, 1 - state.traits.swim * 0.18);
  if (state.worldClock > 0.69 || state.worldClock < 0.15) warmthDelta -= 0.18;
  state.warmth = clamp(state.warmth + warmthDelta * delta, 0, 100);

  if (state.energy <= 0) state.health = Math.max(0, state.health - delta * 4.1);
  if (state.warmth <= 12) state.health = Math.max(0, state.health - delta * 3.2);
  if (state.inShelter && state.energy > 35) state.health = Math.min(100, state.health + delta * 0.65 * (1 - state.traits.camo * 0.08));
  if (state.health <= 0) die(state.energy <= 0 ? 'Starvation' : 'Exposure to the elements');

  state.age += delta;
  if (!state.ready && state.food >= state.foodTarget && state.age >= state.survivalTarget) {
    state.ready = true;
    updateNestState();
    showToast('Reproduction is possible', 'Return to the glowing nest. Your offspring can mutate.', '⌬', 6000);
    soundscape.tone(410, 0.6, 'sine', 0.18, 1.8);
  }
  if (state.ready && distance2D(player.group.position, NEST_POSITION) < 2.4) openMutation();

  state.invulnerable = Math.max(0, state.invulnerable - delta);
  state.biteCooldown = Math.max(0, state.biteCooldown - delta);

  let condition = 'Thriving';
  if (predatorInfo.activeHunters) condition = 'Being hunted';
  else if (hazard === 'toxin') condition = state.traits.toxin ? 'Filtering toxins' : 'Poisoned';
  else if (hazard === 'thorns') condition = 'Among thorns';
  else if (state.inShelter) condition = 'Sheltered';
  else if (state.inWater) condition = state.traits.swim ? 'Swimming' : 'Struggling';
  else if (state.energy < 22) condition = 'Hungry';
  else if (state.warmth < 25) condition = 'Cold';
  state.condition = condition;
  return stats;
}

function updateBiome() {
  const biome = biomeAt(player.group.position.x, player.group.position.z);
  state.biome = biome;
  if (biome.id !== state.lastBiome) {
    state.lastBiome = biome.id;
    if (!state.visitedBiomes.has(biome.id)) {
      state.visitedBiomes.add(biome.id);
      const messages = {
        river: ['Silverrun discovered', 'Current and cold reward fins or wings.'],
        forest: ['Whisperwood discovered', 'Cover rewards camouflage, but hunters hide here too.'],
        marsh: ['Sporefen discovered', 'Rich food grows beside toxic pools.'],
        highlands: ['Windscar discovered', 'Steep, exposed ground favors sight and gliding.'],
        meadow: ['Sunmeadow discovered', 'Open ground makes speed valuable—and hiding difficult.'],
      };
      showToast(messages[biome.id][0], messages[biome.id][1], biome.icon, 4800);
    }
  }
}

function updateWorldAnimation(delta, elapsed) {
  ambientParticles.rotation.y += delta * 0.012;
  const positions = ambientParticles.geometry.attributes.position;
  for (let i = 0; i < positions.count; i += 1) {
    positions.setY(i, positions.getY(i) + Math.sin(elapsed * 0.7 + i) * delta * 0.07);
  }
  positions.needsUpdate = true;
  cave.glow.rotation.z += delta * 0.35;
  cave.glow.material.opacity = 0.3 + Math.sin(elapsed * 2) * 0.11;
  if (state.ready) {
    nest.ring.rotation.z += delta * 0.55;
    nest.ring.scale.setScalar(1.1 + Math.sin(elapsed * 2.4) * 0.08);
    nest.beacon.material.opacity = 0.16 + Math.sin(elapsed * 2) * 0.06;
  }
  transientParticles.forEach((particle, index) => {
    particle.userData.life -= delta;
    particle.userData.velocity.y -= delta * 4.5;
    particle.position.addScaledVector(particle.userData.velocity, delta);
    particle.rotation.x += delta * 4;
    particle.rotation.y += delta * 3;
    particle.material.opacity = clamp(particle.userData.life / particle.userData.maxLife, 0, 1);
    if (particle.userData.life <= 0) {
      scene.remove(particle);
      particle.geometry.dispose();
      particle.material.dispose();
      transientParticles.splice(index, 1);
    }
  });
}

let lastUIUpdate = 0;
let lastRadarUpdate = 0;

function setMeter(element, value) {
  element.style.width = `${clamp(value, 0, 100)}%`;
}

function updateFoodPips() {
  if (ui.food_pips.children.length !== state.foodTarget) {
    ui.food_pips.innerHTML = '';
    for (let i = 0; i < state.foodTarget; i += 1) ui.food_pips.appendChild(document.createElement('i'));
  }
  [...ui.food_pips.children].forEach((pip, index) => pip.classList.toggle('is-full', index < state.food));
}

function updateTraitsUI() {
  const active = mutationCatalog.filter((trait) => state.traits[trait.id]);
  if (!active.length) {
    ui.trait_list.innerHTML = '<div class="empty-trait"><i>⌁</i><span>Your lineage is<br />still unevolved</span></div>';
    return;
  }
  const visible = active.slice(0, active.length > 4 ? 4 : 5);
  ui.trait_list.innerHTML = visible.map((trait) => `
    <div class="trait-pill" title="${trait.benefit}; ${trait.cost}">
      <i>${trait.icon}</i><span>${trait.name}<small>Tier ${traitLevelLabel(state.traits[trait.id])}</small></span>
    </div>
  `).join('') + (active.length > 4 ? `<div class="trait-pill trait-pill--more" title="${active.length - 4} more inherited adaptations"><i>+${active.length - 4}</i></div>` : '');
}

function updateRadar(stats) {
  ui.radar_blips.innerHTML = '';
  const range = stats.sense;
  const entities = [
    ...foods.filter((food) => food.active).map((food) => ({ position: food.group.position, type: 'food' })),
    ...predators.map((predator) => ({ position: predator.group.position, type: 'threat' })),
    { position: CAVE_POSITION, type: 'shelter' },
  ];
  if (state.ready) entities.push({ position: NEST_POSITION, type: 'shelter' });
  entities.forEach((entity) => {
    const dx = entity.position.x - player.group.position.x;
    const dz = entity.position.z - player.group.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > range) return;
    const blip = document.createElement('i');
    blip.className = entity.type;
    blip.style.left = `${50 + (dx / range) * 45}%`;
    blip.style.top = `${50 + (dz / range) * 45}%`;
    ui.radar_blips.appendChild(blip);
  });
}

function updateUI(force = false, phase = null, stats = movementStats(), predatorInfo = { closestDistance: Infinity, activeHunters: 0 }) {
  const now = performance.now();
  if (!force && now - lastUIUpdate < 90) return;
  lastUIUpdate = now;
  const roundedHealth = Math.ceil(state.health);
  const roundedEnergy = Math.ceil(state.energy);
  const roundedWarmth = Math.ceil(state.warmth);
  ui.health_value.textContent = roundedHealth;
  ui.energy_value.textContent = roundedEnergy;
  ui.warmth_value.textContent = roundedWarmth;
  setMeter(ui.health_bar, state.health);
  setMeter(ui.energy_bar, state.energy);
  setMeter(ui.warmth_bar, state.warmth);
  ui.food_count.textContent = `${state.food} / ${state.foodTarget}`;
  updateFoodPips();
  ui.generation_label.textContent = state.generation;
  ui.age_label.textContent = `${String(Math.floor(state.age / 60)).padStart(2, '0')}:${String(Math.floor(state.age % 60)).padStart(2, '0')}`;
  ui.survive_time.textContent = state.age >= state.survivalTarget ? 'ready' : `${Math.ceil(state.survivalTarget - state.age)}s`;
  ui.biome_chip.innerHTML = `<i style="color:${state.biome.color}">${state.biome.icon}</i> ${state.biome.name}`;
  const dangerous = ['Being hunted', 'Poisoned', 'Struggling', 'Cold', 'Hungry'].includes(state.condition);
  ui.condition_chip.className = `condition-chip ${dangerous ? 'condition-chip--danger' : 'condition-chip--good'}`;
  ui.condition_chip.innerHTML = `<i>${dangerous ? '!' : '✓'}</i> ${state.condition}`;
  const dayPhase = phase || (state.worldClock < 0.18 ? 'Dawn' : state.worldClock < 0.48 ? 'Day' : state.worldClock < 0.66 ? 'Dusk' : 'Night');
  ui.day_label.textContent = `Day ${state.day} · ${dayPhase}`;
  ui.time_icon.textContent = dayPhase === 'Night' ? '☾' : dayPhase === 'Dusk' ? '◐' : '☀';
  const weather = weatherTypes[state.weather];
  ui.weather_label.textContent = weather.label;
  ui.weather_icon.textContent = weather.icon;
  ui.sense_range.textContent = `${stats.sense}m`;

  const foodProgress = clamp(state.food / state.foodTarget, 0, 1);
  const survivalProgress = clamp(state.age / state.survivalTarget, 0, 1);
  const progress = state.ready ? 1 : (foodProgress + survivalProgress) / 2;
  const percent = Math.round(progress * 100);
  ui.objective_percent.textContent = `${percent}%`;
  ui.objective.querySelector('.objective-progress').style.background = `conic-gradient(var(--lime) ${percent}%, rgba(255,255,255,.08) ${percent}%)`;
  ui.objective.classList.toggle('is-ready', state.ready);
  if (state.ready) {
    ui.objective_kicker.textContent = 'Reproduction ready';
    ui.objective_title.textContent = 'Return to the glowing nest';
    ui.objective_detail.innerHTML = 'A mutation awaits your offspring';
    ui.objective_icon.textContent = '⌬';
    ui.diet_hint.textContent = 'Enough energy. Find the woven nest.';
  } else if (state.food >= state.foodTarget) {
    ui.objective_kicker.textContent = 'Energy secured';
    ui.objective_title.textContent = 'Stay alive until reproduction age';
    ui.objective_detail.innerHTML = `Shelter conserves warmth · survive for <b>${Math.ceil(state.survivalTarget - state.age)}s</b>`;
    ui.objective_icon.textContent = '♥';
    ui.diet_hint.textContent = 'Fed. Now survive long enough to reproduce.';
  } else {
    ui.objective_kicker.textContent = state.age < 8 ? 'First instinct' : 'Survival instinct';
    ui.objective_title.textContent = 'Gather energy to reproduce';
    ui.objective_detail.innerHTML = `Follow green glimmers · ${state.foodTarget - state.food} food remaining`;
    ui.objective_icon.textContent = '✦';
    ui.diet_hint.textContent = state.energy < 30 ? 'Energy is low. Find a green glimmer now.' : 'Find luminous fruit among the grass.';
  }

  if (sideQuest) {
    const def = sideQuest.def;
    const progress = sideQuestProgress();
    ui.side_icon.textContent = def.icon;
    ui.side_kicker.textContent = `Side instinct · ${def.reward.label}`;
    ui.side_title.textContent = def.title;
    ui.side_progress.textContent = `${Math.floor(progress)}${def.unit} / ${def.target}${def.unit}`;
  }

  if (predatorInfo.closestDistance < stats.sense) {
    ui.nearby_alert.className = 'nearby-alert is-danger';
    ui.nearby_alert.innerHTML = `<span>▲</span><div><small>Predator trace</small><strong>${Math.round(predatorInfo.closestDistance)}m away${predatorInfo.activeHunters ? ' · tracking you' : ''}</strong></div>`;
  } else {
    ui.nearby_alert.className = 'nearby-alert is-calm';
    ui.nearby_alert.innerHTML = '<span>◉</span><div><small>Ecosystem pulse</small><strong>All quiet nearby</strong></div>';
  }
  if (force || now - lastRadarUpdate > 450) {
    lastRadarUpdate = now;
    updateRadar(stats);
  }
}

function updateCamera(delta) {
  const speedOffset = state.sprinting ? 1.4 : 0;
  const orbitDistance = cameraOrbit.distance + speedOffset;
  const horizontal = Math.cos(cameraOrbit.pitch) * orbitDistance;
  desiredCamera.set(
    player.group.position.x + Math.sin(cameraOrbit.yaw) * horizontal,
    player.group.position.y + Math.sin(cameraOrbit.pitch) * orbitDistance,
    player.group.position.z + Math.cos(cameraOrbit.yaw) * horizontal,
  );
  desiredCamera.y = Math.max(desiredCamera.y, terrainHeight(desiredCamera.x, desiredCamera.z) + 1.2);
  const cameraBlend = 1 - Math.exp(-delta * 3.4);
  camera.position.lerp(desiredCamera, cameraBlend);
  cameraTarget.set(player.group.position.x, player.group.position.y + 0.55, player.group.position.z);
  if (state.sprinting) cameraTarget.addScaledVector(moveDirection, 1.4);
  camera.lookAt(cameraTarget);
  const targetFov = state.sprinting ? 57 : 52;
  camera.fov = lerp(camera.fov, targetFov, delta * 3);
  camera.updateProjectionMatrix();
}

let elapsedTime = 0;
let predatorInfo = { closestDistance: Infinity, activeHunters: 0 };
let lastNightness = 0;

function animate() {
  requestAnimationFrame(animate);
  const rawDelta = clock.getDelta();
  const delta = Math.min(rawDelta, 0.05);
  elapsedTime += delta;

  // Keep the world shaders alive even while paused or on menus
  windUniform.value = elapsedTime;
  skyUniforms.skyTime.value = elapsedTime;
  river.uniforms.time.value = elapsedTime;

  if (state.started && !state.paused) {
    updatePlayerMovement(delta);
    updatePlayerVisuals(delta, elapsedTime);
    updateBiome();
    predatorInfo = updatePredators(delta, elapsedTime);
    updateFoods(delta, elapsedTime);
    const hazard = updateHazards(delta, elapsedTime);
    updateWeather(delta, elapsedTime);
    const dayInfo = updateDayCycle(delta);
    lastNightness = dayInfo.nightness;
    const stats = updateSurvival(delta, predatorInfo, hazard);
    updateSideQuest(delta);
    updateWorldAnimation(delta, elapsedTime);
    updateUI(false, dayInfo.phase, stats, predatorInfo);
  } else {
    updatePlayerVisuals(delta, elapsedTime);
    updateWorldAnimation(delta, elapsedTime);
  }
  updateFireflies(delta, elapsedTime, lastNightness);
  updateCamera(delta);
  composer.render();
}

assignSideQuest();
updateFoodPips();
updateTraitsUI();
updateUI(true);
updateNestState();
lastNightness = updateDayCycle(0).nightness;
animate();

window.setTimeout(() => {
  ui.boot_screen.classList.add('is-gone');
  window.setTimeout(() => ui.boot_screen.remove(), 650);
}, 850);

// Useful for automated smoke tests and lightweight debugging without exposing game internals in the UI.
const debugParams = new URLSearchParams(window.location.search);
if (debugParams.has('autostart')) {
  const clockOverride = Number.parseFloat(debugParams.get('clock'));
  if (!Number.isNaN(clockOverride)) state.worldClock = clamp(clockOverride, 0, 0.999);
  const weatherOverride = debugParams.get('weather');
  window.setTimeout(() => {
    startGame();
    if (weatherOverride && weatherTypes[weatherOverride]) changeWeather(weatherOverride);
  }, 100);
}
window.__EVOLUTION_ARENA__ = {
  state,
  start: startGame,
  showMutation: openMutation,
  chooseMutation,
  changeWeather,
  get playerPosition() { return player.group.position.toArray(); },
};
