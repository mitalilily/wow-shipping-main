import { useEffect, useRef } from "react";

/** Lazy 3D scene; no network textures, no animation when hidden or reduced-motion. */
export function ShippingScene({ compact = false }: { compact?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let disposed = false;
    let cleanup = () => {};
    void import("three")
      .then((THREE) => {
        if (disposed) return;
        let renderer: InstanceType<typeof THREE.WebGLRenderer>;
        try {
          renderer = new THREE.WebGLRenderer({
            alpha: true,
            antialias: true,
            powerPreference: "low-power",
          });
        } catch {
          return;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        node.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
        camera.position.set(0, 0.3, 7.3);
        const globe = new THREE.Group();
        scene.add(globe);
        globe.rotation.z = -0.22;
        globe.add(
          new THREE.Mesh(
            new THREE.SphereGeometry(1.65, 48, 32),
            new THREE.MeshStandardMaterial({
              color: 0x182839,
              roughness: 0.7,
              metalness: 0.25,
            }),
          ),
        );
        const grid = new THREE.Mesh(
          new THREE.SphereGeometry(1.664, 32, 20),
          new THREE.MeshBasicMaterial({
            color: 0x69aac8,
            wireframe: true,
            transparent: true,
            opacity: 0.14,
          }),
        );
        globe.add(grid);
        const orbit = new THREE.Group();
        scene.add(orbit);
        orbit.rotation.set(0.5, 0.1, -0.35);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(2.12, 0.014, 6, 100),
          new THREE.MeshStandardMaterial({
            color: 0xf58439,
            emissive: 0x6b2100,
            roughness: 0.4,
          }),
        );
        orbit.add(ring);
        const parcel = new THREE.Group();
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(0.42, 0.32, 0.36),
          new THREE.MeshStandardMaterial({ color: 0xf5ba75, roughness: 0.8 }),
        );
        parcel.add(box);
        parcel.add(
          new THREE.Mesh(
            new THREE.BoxGeometry(0.09, 0.326, 0.365),
            new THREE.MeshStandardMaterial({ color: 0x0875c8 }),
          ),
        );
        orbit.add(parcel);
        const points: number[] = [];
        for (let i = 0; i < 180; i++) {
          const y = 1 - (i / 179) * 2,
            r = Math.sqrt(1 - y * y),
            theta = i * Math.PI * (3 - Math.sqrt(5));
          points.push(
            Math.cos(theta) * r * 1.68,
            y * 1.68,
            Math.sin(theta) * r * 1.68,
          );
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(points, 3),
        );
        globe.add(
          new THREE.Points(
            geometry,
            new THREE.PointsMaterial({ color: 0xffb67e, size: 0.026 }),
          ),
        );
        scene.add(new THREE.AmbientLight(0xffffff, 2));
        const light = new THREE.DirectionalLight(0xffead9, 5);
        light.position.set(-3, 4, 5);
        scene.add(light);
        const blue = new THREE.PointLight(0x0875c8, 25);
        blue.position.set(4, -1, 3);
        scene.add(blue);
        const resize = () => {
          const w = node.clientWidth,
            h = node.clientHeight;
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.render(scene, camera);
        };
        const observer = new ResizeObserver(resize);
        observer.observe(node);
        resize();
        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let visible = true;
        let frame = 0;
        let angle = 0;
        let previous = 0;
        let px = 0,
          py = 0;
        const pointer = (event: PointerEvent) => {
          const b = node.getBoundingClientRect();
          px = ((event.clientX - b.left) / b.width - 0.5) * 0.3;
          py = ((event.clientY - b.top) / b.height - 0.5) * 0.15;
        };
        node.addEventListener("pointermove", pointer);
        const render = (now: number) => {
          frame = requestAnimationFrame(render);
          if (!visible || document.hidden || now - previous < 33) return;
          previous = now;
          if (!motion.matches) angle += 0.008;
          globe.rotation.y = angle * 0.16 + px;
          globe.rotation.x = py;
          parcel.position.set(
            Math.cos(angle) * 2.12,
            Math.sin(angle) * 2.12,
            0,
          );
          parcel.rotation.set(angle * 0.7, angle, angle * 0.25);
          renderer.render(scene, camera);
        };
        frame = requestAnimationFrame(render);
        const visibility = new IntersectionObserver((entries) => {
          visible = entries[0].isIntersecting;
        });
        visibility.observe(node);
        cleanup = () => {
          cancelAnimationFrame(frame);
          observer.disconnect();
          visibility.disconnect();
          node.removeEventListener("pointermove", pointer);
          scene.traverse((obj) => {
            if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
              obj.geometry.dispose();
              const materials = Array.isArray(obj.material)
                ? obj.material
                : [obj.material];
              materials.forEach((m) => m.dispose());
            }
          });
          renderer.dispose();
          renderer.domElement.remove();
        };
      })
      .catch(() => {});
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);
  return (
    <div
      ref={host}
      aria-hidden="true"
      className={`wow-shipping-scene ${compact ? "wow-scene-compact" : ""}`}
    >
      <div className="wow-scene-fallback" />
      <img className="wow-scene-plane" src="/brand/cargo-plane.webp" alt="" />
    </div>
  );
}
