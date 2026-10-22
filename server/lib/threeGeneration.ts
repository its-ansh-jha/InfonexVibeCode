export const THREE_GENERATION_DEPENDENCIES = [
  "three",
  "@react-three/fiber",
  "@react-three/drei",
  "framer-motion",
] as const;

export const THREE_GENERATION_PROMPT = `
═══ 3D / WEBGL WEBSITE GENERATION ═══
When a user asks for 3D, WebGL, immersive, spatial, parallax, fly-through, product configurator, model viewer, animated hero, or any scene that should render genuine 3D:
- Use the React + Vite boilerplate and build with three, @react-three/fiber, @react-three/drei, and framer-motion.
- Default generated React/Vite projects already include: ${THREE_GENERATION_DEPENDENCIES.join(", ")}. Do not re-add these packages after create_boilerplate unless inspect_dependencies shows the current project is missing them.
- Build two distinct layers:
  1. Background layer: a fixed, full-viewport <Canvas> from @react-three/fiber with pointer-events disabled unless direct 3D picking/orbit controls are required.
  2. Foreground layer: normal semantic HTML/Tailwind UI in a relative z-10 overlay so links, buttons, forms, and navigation remain interactive above the canvas.
- Do not fake 3D with static gradients, SVG blobs, or flat CSS-only illusions when WebGL was requested. Use actual meshes, lights, cameras, materials, and animation.
- Keep the Canvas outside decorative cards. For websites, the 3D scene should feel integrated behind or beside the UI, usually fixed or full-bleed.
- Always use Suspense around heavy 3D content. Include an accessible HTML fallback outside or above the canvas if loading must be visible.
- Use @react-three/drei helpers for production-quality defaults: <Environment>, <ContactShadows>, <Float>, <PresentationControls> or <OrbitControls> when interaction is intended, <Html> only for labels anchored in the 3D scene, and useGLTF for .glb/.gltf models.
- For downloaded .glb/.gltf assets, load from the public URL returned by sketchfab_download, usually /models/<slug>/<file>.gltf or /models/<slug>/model.glb. Preload with useGLTF.preload(modelUrl) when practical.
- Keep model files in public/models/... and reference them with root-relative browser URLs; never import binary model files from src.
- Add realistic lighting: ambient or hemisphere light plus directional/spot lighting, and use <Environment preset="city" /> or a domain-appropriate preset. Add <ContactShadows /> under product/object models when a grounded object is visible.
- Respect performance: set dpr={[1, 1.5]} on Canvas, avoid excessive geometry, memoize generated geometry/material inputs, and pause unnecessary work when it is off-screen.

Recommended React structure for 3D sites:
\`\`\`tsx
import { Suspense, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, ContactShadows, Float, useGLTF } from "@react-three/drei";
import { useScroll } from "framer-motion";
import type { Group } from "three";

function SceneModel({ url }: { url: string }) {
  const group = useRef<Group>(null);
  const { scene } = useGLTF(url);
  const { scrollYProgress } = useScroll();

  useFrame(({ camera }) => {
    const progress = scrollYProgress.get();
    if (group.current) {
      group.current.rotation.y = progress * Math.PI * 2;
      group.current.rotation.x = progress * 0.35;
    }
    camera.position.z = 5 - progress * 1.5;
    camera.position.y = 1 + progress * 0.8;
    camera.lookAt(0, 0, 0);
  });

  return (
    <Float speed={1.1} rotationIntensity={0.25} floatIntensity={0.35}>
      <primitive ref={group} object={scene} scale={1.6} />
    </Float>
  );
}

function WebGLBackground() {
  return (
    <div className="fixed inset-0 z-0 pointer-events-none">
      <Canvas dpr={[1, 1.5]} camera={{ position: [0, 1.2, 5], fov: 42 }}>
        <ambientLight intensity={0.55} />
        <directionalLight position={[4, 6, 3]} intensity={1.4} />
        <Suspense fallback={null}>
          <SceneModel url="/models/example/model.glb" />
          <Environment preset="city" />
          <ContactShadows position={[0, -1.2, 0]} opacity={0.35} blur={2.5} />
        </Suspense>
      </Canvas>
    </div>
  );
}

export default function App() {
  return (
    <main className="relative min-h-screen overflow-x-hidden bg-slate-950 text-white">
      <WebGLBackground />
      <div className="relative z-10">
        <section className="min-h-screen px-6 py-8">
          {/* Foreground Tailwind UI goes here. */}
        </section>
      </div>
    </main>
  );
}
\`\`\`
`;

export const THREE_WORKFLOW_HINT = `
3D/WebGL requirement handling:
- Detect requests for 3D, WebGL, GLB/GLTF models, immersive scenes, scroll parallax, fly-through camera motion, product visualization, or animated 3D backgrounds.
- If detected, include React Three Fiber scene files/components in the architecture and implementation.
- The implementation must use a fixed Canvas background layer plus a z-indexed HTML/Tailwind foreground overlay.
- Wrap models in Suspense, load .glb/.gltf via useGLTF from public/models URLs, use Environment and ContactShadows from @react-three/drei, and bind rotation/camera movement to scroll with framer-motion useScroll inside useFrame.
`;

export function isThreeGenerationPrompt(value: string): boolean {
  return /\b(3d|three\.?js|webgl|react\s*three\s*fiber|r3f|glb|gltf|model viewer|model-viewer|spatial|immersive|fly-?through|parallax|orbit controls?|product visuali[sz]er|animated 3d|3d background|3d hero)\b/i.test(value);
}
