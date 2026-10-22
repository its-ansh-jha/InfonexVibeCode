import { storage } from "../storage";
import { writeFileToSandbox } from "./e2b";

export type GameEngine = "canvas" | "phaser" | "three";
export type GameGenre = "arcade" | "platformer" | "puzzle" | "shooter" | "racer" | "rpg" | "sandbox";

export interface GameBoilerplateFile {
  path: string;
  content: string;
}

export interface GameDesignPlan {
  title: string;
  genre: GameGenre;
  engine: GameEngine;
  camera: string;
  coreLoop: string[];
  controls: string[];
  systems: string[];
  scenes: string[];
  assets: Array<{ name: string; type: string; notes: string }>;
  milestones: string[];
  recommendedFiles: string[];
}

function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "infonex-game";
}

function normalizeGenre(value: unknown): GameGenre {
  const raw = String(value || "arcade").toLowerCase();
  const allowed: GameGenre[] = ["arcade", "platformer", "puzzle", "shooter", "racer", "rpg", "sandbox"];
  return allowed.includes(raw as GameGenre) ? raw as GameGenre : "arcade";
}

function normalizeEngine(value: unknown): GameEngine {
  const raw = String(value || "canvas").toLowerCase();
  if (raw === "phaser" || raw === "three") return raw;
  return "canvas";
}

function controlsForGenre(genre: GameGenre, engine: GameEngine): string[] {
  if (engine === "three") {
    return ["WASD or arrow keys move", "Mouse drag rotates camera", "Space performs the primary action"];
  }
  if (genre === "platformer") return ["Arrow keys or A/D move", "Space jumps", "R restarts after failure"];
  if (genre === "shooter") return ["WASD or arrows move", "Pointer aims", "Click or Space shoots"];
  if (genre === "racer") return ["Arrow keys steer and accelerate", "Space brakes", "R resets the track"];
  return ["Arrow keys or WASD move", "Space performs the main action", "R restarts the run"];
}

export function buildGameDesignPlan(input: {
  title?: string;
  genre?: string;
  engine?: string;
  theme?: string;
  target?: string;
}): GameDesignPlan {
  const genre = normalizeGenre(input.genre);
  const engine = normalizeEngine(input.engine);
  const title = titleCase(input.title || `${input.theme || genre} game`);
  const theme = input.theme?.trim() || "compact neon arcade";
  const target = input.target?.trim() || "browser and mobile-friendly desktop";
  const camera = engine === "three"
    ? "Third-person 3D camera with a readable horizon and simple follow behavior."
    : genre === "platformer"
      ? "Side-view 2D camera with a fixed playable viewport."
      : "Top-down or single-screen 2D camera with all important action visible.";

  return {
    title,
    genre,
    engine,
    camera,
    coreLoop: [
      "Present a clear objective immediately.",
      "Let the player move, collect/avoid/interact, and receive instant feedback.",
      "Increase pressure through score, timer, waves, obstacles, or level layout.",
      "End each run with a restart path and visible score/progress.",
    ],
    controls: controlsForGenre(genre, engine),
    systems: [
      "Deterministic game loop with delta-time updates.",
      "Input state manager for keyboard/pointer/touch.",
      "Collision or hit-test layer appropriate to the engine.",
      "HUD for score, health/lives, timer, and restart state.",
      "Audio and animation hooks kept optional so the game still runs without assets.",
    ],
    scenes: [
      "Boot/setup scene",
      "Main gameplay scene",
      "Game-over or win overlay",
    ],
    assets: [
      { name: "player", type: engine === "three" ? "mesh/material" : "sprite", notes: `Readable ${theme} hero shape.` },
      { name: "obstacles", type: engine === "three" ? "mesh set" : "sprite set", notes: "High-contrast hazards with clear collision bounds." },
      { name: "collectibles", type: "sprite/icon", notes: "Small reward items with simple animation." },
      { name: "arena", type: engine === "three" ? "level geometry" : "tile/background", notes: `Designed for ${target}.` },
      { name: "ui", type: "HUD", notes: "Score, state, and restart controls." },
    ],
    milestones: [
      "Create a running starter with visible player, arena, and HUD.",
      "Implement controls and the core objective.",
      "Add collision/game-over/restart behavior.",
      "Add progression and difficulty tuning.",
      "Verify with browser preview and screenshot checks.",
    ],
    recommendedFiles: engine === "canvas"
      ? ["src/main.ts", "src/game/Game.ts", "src/game/input.ts", "src/game/entities.ts", "src/styles.css"]
      : engine === "phaser"
        ? ["src/main.ts", "src/scenes/BootScene.ts", "src/scenes/GameScene.ts", "src/scenes/GameOverScene.ts", "src/styles.css"]
        : ["src/main.ts", "src/game/Game.ts", "src/game/input.ts", "src/game/world.ts", "src/styles.css"],
  };
}

function sharedHtml(title: string): GameBoilerplateFile {
  return {
    path: "index.html",
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>`,
  };
}

function canvasFiles(title: string, genre: GameGenre): GameBoilerplateFile[] {
  return [
    {
      path: "package.json",
      content: `{
  "name": "${slugify(title)}",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite --host 0.0.0.0",
    "build": "tsc && vite build",
    "preview": "vite preview --host 0.0.0.0"
  },
  "devDependencies": {
    "typescript": "^5.6.3",
    "vite": "^5.4.11"
  }
}`,
    },
    sharedHtml(title),
    {
      path: "tsconfig.json",
      content: `{
  "compilerOptions": {
    "target": "ES2020",
    "useDefineForClassFields": true,
    "module": "ESNext",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true,
    "strict": true
  },
  "include": ["src"]
}`,
    },
    {
      path: "src/styles.css",
      content: `html,
body,
#app {
  margin: 0;
  min-height: 100%;
  background: #111827;
  color: #f8fafc;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

#app {
  display: grid;
  min-height: 100vh;
  place-items: center;
  overflow: hidden;
}

.game-shell {
  width: min(100vw, 980px);
  padding: 16px;
}

.game-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.game-header h1 {
  margin: 0;
  font-size: clamp(18px, 4vw, 28px);
}

.game-header p {
  margin: 0;
  color: #cbd5e1;
  font-size: 13px;
}

canvas {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  max-height: calc(100vh - 110px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  background: #020617;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.45);
}`,
    },
    {
      path: "src/main.ts",
      content: `import "./styles.css";

type InputState = {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  action: boolean;
  restart: boolean;
};

type Entity = {
  x: number;
  y: number;
  r: number;
  vx?: number;
  vy?: number;
};

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing #app");

app.innerHTML = \`
  <main class="game-shell">
    <header class="game-header">
      <div>
        <h1>${title}</h1>
        <p>${titleCase(genre)} starter - move, collect, survive</p>
      </div>
      <p>WASD / arrows + Space</p>
    </header>
    <canvas id="game" width="960" height="540" aria-label="${title} game canvas"></canvas>
  </main>
\`;

const canvas = document.querySelector<HTMLCanvasElement>("#game");
if (!canvas) throw new Error("Missing game canvas");
const ctx = canvas.getContext("2d");
if (!ctx) throw new Error("Canvas 2D context unavailable");

const input: InputState = { left: false, right: false, up: false, down: false, action: false, restart: false };
const keyMap: Record<string, keyof InputState> = {
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  Space: "action",
  KeyR: "restart",
};

window.addEventListener("keydown", (event) => {
  const key = keyMap[event.code];
  if (!key) return;
  event.preventDefault();
  input[key] = true;
});

window.addEventListener("keyup", (event) => {
  const key = keyMap[event.code];
  if (!key) return;
  event.preventDefault();
  input[key] = false;
});

const player: Entity = { x: 120, y: 270, r: 18 };
const collectible: Entity = { x: 760, y: 270, r: 13 };
const hazards: Entity[] = Array.from({ length: 5 }, (_, index) => ({
  x: 260 + index * 120,
  y: 130 + (index % 2) * 250,
  r: 18,
  vx: index % 2 === 0 ? 90 : -90,
}));

let score = 0;
let lives = 3;
let elapsed = 0;
let gameOver = false;
let lastTime = performance.now();

function resetRun() {
  player.x = 120;
  player.y = 270;
  score = 0;
  lives = 3;
  elapsed = 0;
  gameOver = false;
  placeCollectible();
}

function placeCollectible() {
  collectible.x = 140 + Math.random() * 680;
  collectible.y = 90 + Math.random() * 350;
}

function distance(a: Entity, b: Entity) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function update(dt: number) {
  if (input.restart) {
    input.restart = false;
    resetRun();
  }
  if (gameOver) return;

  elapsed += dt;
  const speed = input.action ? 300 : 220;
  const dx = Number(input.right) - Number(input.left);
  const dy = Number(input.down) - Number(input.up);
  const len = Math.hypot(dx, dy) || 1;
  player.x += (dx / len) * speed * dt;
  player.y += (dy / len) * speed * dt;
  player.x = Math.max(player.r, Math.min(canvas.width - player.r, player.x));
  player.y = Math.max(player.r, Math.min(canvas.height - player.r, player.y));

  for (const hazard of hazards) {
    hazard.x += (hazard.vx || 0) * dt;
    if (hazard.x < hazard.r || hazard.x > canvas.width - hazard.r) {
      hazard.vx = -(hazard.vx || 0);
    }
    if (distance(player, hazard) < player.r + hazard.r) {
      lives -= 1;
      player.x = 120;
      player.y = 270;
      if (lives <= 0) gameOver = true;
    }
  }

  if (distance(player, collectible) < player.r + collectible.r) {
    score += 100 + Math.max(0, Math.round(30 - elapsed));
    placeCollectible();
  }
}

function drawCircle(entity: Entity, color: string) {
  ctx.beginPath();
  ctx.arc(entity.x, entity.y, entity.r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, "#0f172a");
  gradient.addColorStop(1, "#111827");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
  for (let x = 0; x < canvas.width; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  drawCircle(collectible, "#facc15");
  hazards.forEach((hazard) => drawCircle(hazard, "#fb7185"));
  drawCircle(player, "#38bdf8");

  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 18px Inter, sans-serif";
  ctx.fillText(\`Score \${score}\`, 24, 34);
  ctx.fillText(\`Lives \${lives}\`, 24, 62);
  ctx.fillText(\`Time \${Math.floor(elapsed)}s\`, canvas.width - 120, 34);

  if (gameOver) {
    ctx.fillStyle = "rgba(2, 6, 23, 0.72)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#f8fafc";
    ctx.textAlign = "center";
    ctx.font = "800 42px Inter, sans-serif";
    ctx.fillText("Game Over", canvas.width / 2, canvas.height / 2 - 12);
    ctx.font = "500 18px Inter, sans-serif";
    ctx.fillText("Press R to restart", canvas.width / 2, canvas.height / 2 + 28);
    ctx.textAlign = "left";
  }
}

function loop(now: number) {
  const dt = Math.min(0.033, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);`,
    },
  ];
}

function phaserFiles(title: string, genre: GameGenre): GameBoilerplateFile[] {
  return [
    {
      path: "package.json",
      content: `{
  "name": "${slugify(title)}",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite --host 0.0.0.0",
    "build": "tsc && vite build",
    "preview": "vite preview --host 0.0.0.0"
  },
  "dependencies": {
    "phaser": "^3.87.0"
  },
  "devDependencies": {
    "typescript": "^5.6.3",
    "vite": "^5.4.11"
  }
}`,
    },
    sharedHtml(title),
    {
      path: "tsconfig.json",
      content: `{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "lib": ["ES2020", "DOM"],
    "strict": true,
    "moduleResolution": "bundler",
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src"]
}`,
    },
    {
      path: "src/main.ts",
      content: `import Phaser from "phaser";
import "./styles.css";

class GameScene extends Phaser.Scene {
  private player!: Phaser.Types.Physics.Arcade.ImageWithDynamicBody;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private score = 0;
  private scoreText!: Phaser.GameObjects.Text;

  constructor() {
    super("game");
  }

  create() {
    this.add.rectangle(480, 270, 960, 540, 0x0f172a);
    for (let x = 24; x < 960; x += 48) {
      this.add.line(0, 0, x, 0, x, 540, 0x334155, 0.35).setOrigin(0);
    }

    this.player = this.physics.add.image(120, 270, "player");
    this.player.setCollideWorldBounds(true);

    const goal = this.physics.add.image(780, 270, "goal");
    const hazards = this.physics.add.group();
    for (let index = 0; index < 5; index += 1) {
      const hazard = hazards.create(270 + index * 110, 120 + (index % 2) * 300, "hazard");
      hazard.setVelocityX(index % 2 === 0 ? 110 : -110);
      hazard.setCollideWorldBounds(true);
      hazard.setBounce(1, 0);
    }

    this.physics.add.overlap(this.player, goal, () => {
      this.score += 100;
      this.scoreText.setText(\`Score \${this.score}\`);
      goal.setPosition(140 + Math.random() * 680, 90 + Math.random() * 350);
    });

    this.physics.add.overlap(this.player, hazards, () => {
      this.scene.restart();
    });

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.scoreText = this.add.text(20, 18, "Score 0", {
      fontFamily: "Inter, sans-serif",
      fontSize: "20px",
      color: "#f8fafc",
    });
    this.add.text(20, 48, "${titleCase(genre)} starter", {
      fontFamily: "Inter, sans-serif",
      fontSize: "13px",
      color: "#cbd5e1",
    });
  }

  preload() {
    const graphics = this.add.graphics();
    graphics.fillStyle(0x38bdf8, 1).fillCircle(18, 18, 18).generateTexture("player", 36, 36).clear();
    graphics.fillStyle(0xfacc15, 1).fillCircle(14, 14, 14).generateTexture("goal", 28, 28).clear();
    graphics.fillStyle(0xfb7185, 1).fillCircle(16, 16, 16).generateTexture("hazard", 32, 32).destroy();
  }

  update() {
    const speed = 230;
    this.player.setVelocity(0);
    if (this.cursors.left.isDown) this.player.setVelocityX(-speed);
    if (this.cursors.right.isDown) this.player.setVelocityX(speed);
    if (this.cursors.up.isDown) this.player.setVelocityY(-speed);
    if (this.cursors.down.isDown) this.player.setVelocityY(speed);
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "app",
  width: 960,
  height: 540,
  backgroundColor: "#020617",
  physics: {
    default: "arcade",
    arcade: { debug: false },
  },
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [GameScene],
});`,
    },
    {
      path: "src/styles.css",
      content: `html,
body,
#app {
  margin: 0;
  width: 100%;
  min-height: 100%;
  background: #020617;
  overflow: hidden;
}

#app {
  display: grid;
  min-height: 100vh;
  place-items: center;
}`,
    },
  ];
}

function threeFiles(title: string, genre: GameGenre): GameBoilerplateFile[] {
  return [
    {
      path: "package.json",
      content: `{
  "name": "${slugify(title)}",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite --host 0.0.0.0",
    "build": "tsc && vite build",
    "preview": "vite preview --host 0.0.0.0"
  },
  "dependencies": {
    "three": "^0.171.0"
  },
  "devDependencies": {
    "@types/three": "^0.171.0",
    "typescript": "^5.6.3",
    "vite": "^5.4.11"
  }
}`,
    },
    sharedHtml(title),
    {
      path: "tsconfig.json",
      content: `{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "lib": ["ES2020", "DOM"],
    "strict": true,
    "moduleResolution": "bundler",
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src"]
}`,
    },
    {
      path: "src/main.ts",
      content: `import * as THREE from "three";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing #app");

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x020617);
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x020617, 9, 34);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 6, 10);

const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(4, 8, 5);
scene.add(light);
scene.add(new THREE.AmbientLight(0x7dd3fc, 0.55));

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(24, 24, 24, 24),
  new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.82 })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const player = new THREE.Mesh(
  new THREE.BoxGeometry(1, 1, 1),
  new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.1, roughness: 0.35 })
);
player.position.y = 0.5;
scene.add(player);

const goal = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.45),
  new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x7c2d12, roughness: 0.2 })
);
goal.position.set(5, 0.6, -3);
scene.add(goal);

const hazards = Array.from({ length: 7 }, (_, index) => {
  const hazard = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0xfb7185, roughness: 0.45 })
  );
  hazard.position.set(-7 + index * 2.2, 0.42, -4 + (index % 2) * 6);
  scene.add(hazard);
  return hazard;
});

const keys = new Set<string>();
let score = 0;
const hud = document.createElement("div");
hud.className = "hud";
hud.textContent = "${title} - ${titleCase(genre)} starter - Score 0";
document.body.appendChild(hud);

window.addEventListener("keydown", (event) => keys.add(event.code));
window.addEventListener("keyup", (event) => keys.delete(event.code));
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function moveGoal() {
  goal.position.x = -8 + Math.random() * 16;
  goal.position.z = -8 + Math.random() * 16;
}

const clock = new THREE.Clock();
function animate() {
  const dt = Math.min(clock.getDelta(), 0.033);
  const speed = 5;
  const x = Number(keys.has("KeyD") || keys.has("ArrowRight")) - Number(keys.has("KeyA") || keys.has("ArrowLeft"));
  const z = Number(keys.has("KeyS") || keys.has("ArrowDown")) - Number(keys.has("KeyW") || keys.has("ArrowUp"));
  const length = Math.hypot(x, z) || 1;
  player.position.x += (x / length) * speed * dt;
  player.position.z += (z / length) * speed * dt;
  player.position.x = THREE.MathUtils.clamp(player.position.x, -10, 10);
  player.position.z = THREE.MathUtils.clamp(player.position.z, -10, 10);

  hazards.forEach((hazard, index) => {
    hazard.position.x += Math.sin(performance.now() * 0.001 + index) * dt * 2;
    hazard.rotation.y += dt * 2;
    if (hazard.position.distanceTo(player.position) < 0.85) {
      player.position.set(0, 0.5, 0);
      score = Math.max(0, score - 50);
    }
  });

  goal.rotation.y += dt * 2;
  goal.position.y = 0.7 + Math.sin(performance.now() * 0.004) * 0.18;
  if (goal.position.distanceTo(player.position) < 1) {
    score += 100;
    moveGoal();
  }

  camera.position.x += (player.position.x - camera.position.x) * 0.06;
  camera.position.z += (player.position.z + 10 - camera.position.z) * 0.06;
  camera.lookAt(player.position.x, 0.6, player.position.z);
  hud.textContent = "${title} - Score " + score;
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

animate();`,
    },
    {
      path: "src/styles.css",
      content: `html,
body,
#app {
  margin: 0;
  width: 100%;
  min-height: 100%;
  overflow: hidden;
  background: #020617;
}

canvas {
  display: block;
}

.hud {
  position: fixed;
  top: 14px;
  left: 14px;
  z-index: 5;
  max-width: calc(100vw - 28px);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.72);
  color: #f8fafc;
  font: 600 14px/1.3 Inter, ui-sans-serif, system-ui, sans-serif;
  padding: 10px 12px;
  backdrop-filter: blur(12px);
}`,
    },
  ];
}

export function getGameBoilerplateFiles(input: {
  title?: string;
  genre?: string;
  engine?: string;
}): { title: string; genre: GameGenre; engine: GameEngine; files: GameBoilerplateFile[] } {
  const genre = normalizeGenre(input.genre);
  const engine = normalizeEngine(input.engine);
  const title = titleCase(input.title || `${genre} game`);
  const files = engine === "phaser"
    ? phaserFiles(title, genre)
    : engine === "three"
      ? threeFiles(title, genre)
      : canvasFiles(title, genre);
  return { title, genre, engine, files };
}

export async function createGameBoilerplateProject(
  projectId: string,
  input: { title?: string; genre?: string; engine?: string },
): Promise<{ success: true; title: string; genre: GameGenre; engine: GameEngine; filesCreated: number; files: string[] }> {
  const template = getGameBoilerplateFiles(input);

  for (const file of template.files) {
    await writeFileToSandbox(projectId, file.path, file.content);
    const existingFile = await storage.getFileByPath(projectId, file.path);
    if (existingFile) {
      await storage.updateFile(existingFile.id, {
        content: file.content,
        size: Buffer.byteLength(file.content, "utf-8"),
      });
    } else {
      await storage.createFile({
        projectId,
        path: file.path,
        content: file.content,
        size: Buffer.byteLength(file.content, "utf-8"),
      });
    }
  }

  return {
    success: true,
    title: template.title,
    genre: template.genre,
    engine: template.engine,
    filesCreated: template.files.length,
    files: template.files.map((file) => file.path),
  };
}
