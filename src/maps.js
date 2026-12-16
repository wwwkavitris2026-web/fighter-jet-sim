// Maps, terrain height functions, and obstacle generators.
// World units: 1 unit = 1 meter. Theater span: -8000 to +8000 meters (16km x 16km).

export const WORLD_HALF_SIZE = 7500;

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z, octaves = 4) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * smoothNoise(x * freq, z * freq);
    freq *= 2.05;
    amp *= 0.48;
  }
  return val;
}

export const MAPS = [
  {
    id: 'canyon',
    name: 'Red Canyon',
    shortDesc: 'Desert mesas, deep winding canyon walls & radar towers.',
    swatch: 'linear-gradient(135deg, #c26a3d, #7c351e 55%, #3a1a12)',
    skyTop: [0.16, 0.40, 0.72],
    skyHorizon: [0.85, 0.67, 0.49],
    fogColor: [0.80, 0.64, 0.48],
    sunDir: [0.55, 0.72, 0.42],
    waterLevel: -999,
    startPos: [1350, 750, 3200],
    getHeight(x, z) {
      // Winding central canyon corridor + tall flanking mesas
      const canyonCenter = Math.sin(z * 0.00055) * 950 + Math.cos(z * 0.00022) * 550;
      const distFromCanyon = Math.abs(x - canyonCenter);
      const ridge = fbm(x * 0.00038 + 11.2, z * 0.00038 + 4.7, 4);
      const mesa = Math.min(1, Math.max(0, (distFromCanyon - 320) / 750));
      const stepped = Math.pow(mesa, 1.35) * (360 + ridge * 680);
      const floorRipple = fbm(x * 0.0012, z * 0.0012, 3) * 70;
      return floorRipple + stepped;
    },
    colorAt(h, slope) {
      if (slope > 0.48) return [0.56, 0.27, 0.18]; // steep red cliff
      if (h > 520) return [0.76, 0.46, 0.28];      // mesa plateau
      if (h > 220) return [0.68, 0.38, 0.23];
      return [0.78, 0.57, 0.38];                   // desert floor
    },
    buildObstacles(difficulty) {
      const obs = [];
      // Tall rock spires & mesas along canyon ridges
      const spireCoords = [
        [-1100, 1200, 140, 640], [1250, 600, 160, 720], [-850, -1100, 150, 690],
        [950, -1900, 170, 760], [-1900, -2500, 180, 810], [2100, 1900, 190, 780],
        [200, -400, 110, 480], [-2400, 400, 200, 820], [2500, -800, 185, 790],
        [-500, -3400, 165, 740], [1600, -3600, 175, 770], [-2900, -1400, 195, 840],
      ];
      spireCoords.forEach(([x, z, r, h], i) => {
        const y = this.getHeight(x, z);
        obs.push({
          id: `mesa-${i}`,
          name: `Rock Spire ${i + 1}`,
          type: 'rock',
          x, z, y,
          radius: r,
          height: h,
          color: [0.58, 0.28, 0.18],
          hasRadar: false,
        });
      });
      // Radar / SAM towers
      const towerCount = difficulty === 'rookie' ? 2 : difficulty === 'veteran' ? 4 : 6;
      const towerCoords = [
        [650, -700], [-650, -1800], [1350, -2800],
        [-1400, 1800], [1800, 900], [-200, -4200],
      ];
      for (let i = 0; i < towerCount; i++) {
        const [x, z] = towerCoords[i];
        const y = this.getHeight(x, z);
        obs.push({
          id: `sam-${i}`,
          name: `SAM Radar ${i + 1}`,
          type: 'tower',
          x, z, y,
          radius: 55,
          height: 240,
          color: [0.75, 0.25, 0.22],
          hasRadar: true,
          alive: true,
          hp: 60,
        });
      }
      return obs;
    },
  },

  {
    id: 'alpine',
    name: 'Alpine Peaks',
    shortDesc: 'Snowy mountain ranges, narrow passes & high-altitude combat.',
    swatch: 'linear-gradient(135deg, #d8e7f2, #5b7890 55%, #1e3142)',
    skyTop: [0.09, 0.25, 0.56],
    skyHorizon: [0.70, 0.82, 0.94],
    fogColor: [0.68, 0.79, 0.90],
    sunDir: [-0.45, 0.78, 0.43],
    waterLevel: 45,
    startPos: [0, 1100, 3500],
    getHeight(x, z) {
      const n1 = fbm(x * 0.00032 + 3.1, z * 0.00032 + 8.4, 4);
      const ridge = 1 - Math.abs(fbm(x * 0.00045 + 20, z * 0.00045 + 5, 3) * 2 - 1);
      const valley = Math.min(1, Math.abs(x) / 900);
      return Math.max(30, (n1 * 620 + Math.pow(ridge, 1.8) * 950) * (0.35 + 0.65 * valley));
    },
    colorAt(h, slope) {
      if (h < 50) return [0.12, 0.30, 0.45];      // glacial lake
      if (h > 620 && slope < 0.52) return [0.90, 0.94, 0.98]; // snowcap
      if (slope > 0.46) return [0.36, 0.40, 0.46]; // granite cliff
      if (h > 360) return [0.58, 0.64, 0.70];
      return [0.22, 0.36, 0.28];                   // alpine pine valley
    },
    buildObstacles(difficulty) {
      const obs = [];
      const peakCoords = [
        [-1400, 900, 210, 920], [1500, 1100, 220, 980], [-1100, -1500, 200, 1020],
        [1200, -1300, 230, 1080], [0, -2900, 240, 1120], [-2600, -600, 230, 990],
        [2700, -900, 215, 960], [-2100, -3300, 250, 1150], [2200, -3100, 240, 1090],
        [-700, 2200, 170, 740], [950, 2400, 180, 790],
      ];
      peakCoords.forEach(([x, z, r, h], i) => {
        const y = this.getHeight(x, z);
        obs.push({
          id: `peak-${i}`,
          name: `Alpine Peak ${i + 1}`,
          type: 'rock',
          x, z, y,
          radius: r,
          height: h,
          color: [0.80, 0.86, 0.92],
          hasRadar: false,
        });
      });
      const towerCount = difficulty === 'rookie' ? 2 : difficulty === 'veteran' ? 4 : 6;
      const towerCoords = [
        [450, -600], [-650, -2100], [1600, -2100],
        [-1800, 300], [1800, 1900], [100, -4100],
      ];
      for (let i = 0; i < towerCount; i++) {
        const [x, z] = towerCoords[i];
        const y = this.getHeight(x, z);
        obs.push({
          id: `sam-${i}`,
          name: `Mountain Radar ${i + 1}`,
          type: 'tower',
          x, z, y,
          radius: 55,
          height: 250,
          color: [0.85, 0.28, 0.25],
          hasRadar: true,
          alive: true,
          hp: 60,
        });
      }
      return obs;
    },
  },

  {
    id: 'ocean',
    name: 'Island Strait',
    shortDesc: 'Open ocean, volcanic islands, oil rigs & naval radar ships.',
    swatch: 'linear-gradient(135deg, #1b6ca8, #0f4c75 60%, #2a9d8f)',
    skyTop: [0.10, 0.36, 0.72],
    skyHorizon: [0.64, 0.84, 0.95],
    fogColor: [0.62, 0.81, 0.92],
    sunDir: [0.60, 0.68, -0.42],
    waterLevel: 5,
    startPos: [0, 680, 3400],
    getHeight(x, z) {
      const n = fbm(x * 0.00042 + 7.5, z * 0.00042 + 1.9, 4);
      const island = Math.max(0, n - 0.50) * 1450;
      return Math.max(0, island);
    },
    colorAt(h, slope) {
      if (h < 6) return [0.06, 0.24, 0.42];       // deep ocean
      if (h < 28) return [0.78, 0.72, 0.52];      // sandy beach
      if (slope > 0.48) return [0.35, 0.34, 0.33]; // volcanic rock
      if (h > 420) return [0.46, 0.43, 0.40];
      return [0.18, 0.46, 0.24];                  // tropical island green
    },
    buildObstacles(difficulty) {
      const obs = [];
      // Volcanic spires + offshore rigs/pylons
      const structs = [
        [-1300, 1200, 175, 580, 'rock', 'Volcano Spire 1'],
        [1500, 600, 185, 620, 'rock', 'Volcano Spire 2'],
        [-900, -1400, 165, 540, 'rock', 'Island Peak 3'],
        [1200, -2300, 210, 680, 'rock', 'Island Peak 4'],
        [-2400, -2100, 200, 650, 'rock', 'Island Peak 5'],
        [2500, -1100, 190, 610, 'rock', 'Island Peak 6'],
        [0, 300, 80, 260, 'tower', 'Offshore Rig Alpha'],
        [-1800, -400, 80, 260, 'tower', 'Offshore Rig Bravo'],
      ];
      structs.forEach(([x, z, r, h, type, name], i) => {
        const y = this.getHeight(x, z);
        obs.push({
          id: `island-${i}`,
          name,
          type,
          x, z, y,
          radius: r,
          height: h,
          color: type === 'tower' ? [0.72, 0.45, 0.22] : [0.34, 0.32, 0.30],
          hasRadar: false,
        });
      });
      const towerCount = difficulty === 'rookie' ? 2 : difficulty === 'veteran' ? 4 : 6;
      const towerCoords = [
        [750, -850], [-850, -2400], [1850, -2600],
        [-2100, 1500], [2200, 1600], [0, -3900],
      ];
      for (let i = 0; i < towerCount; i++) {
        const [x, z] = towerCoords[i];
        const y = this.getHeight(x, z);
        obs.push({
          id: `sam-${i}`,
          name: `Naval SAM Platform ${i + 1}`,
          type: 'tower',
          x, z, y,
          radius: 60,
          height: 230,
          color: [0.85, 0.25, 0.25],
          hasRadar: true,
          alive: true,
          hp: 60,
        });
      }
      return obs;
    },
  },
];
