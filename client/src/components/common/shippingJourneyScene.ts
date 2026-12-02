import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
export async function mountShippingJourney(
  host: HTMLDivElement,
  getStage: () => number,
) {
  const renderer = new T.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.4;
  host.appendChild(renderer.domElement);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 1, 0.1, 80);
  camera.position.set(6, 4.2, 8);
  camera.lookAt(0, 0.7, 0);
  scene.add(new T.HemisphereLight(0xe8f4ff, 0xb29b85, 3));
  const sun = new T.DirectionalLight(0xfff1dc, 4);
  sun.position.set(-3, 7, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -7;
  sun.shadow.camera.right = 7;
  sun.shadow.camera.top = 7;
  sun.shadow.camera.bottom = -7;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  const rim = new T.DirectionalLight(0xc2e6ff, 2);
  rim.position.set(4, 3, -5);
  scene.add(rim);
  const mat = (
    color: T.ColorRepresentation,
    roughness = 0.65,
    metalness = 0.08,
  ) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const blue = mat("#0875c8", 0.35, 0.3),
    white = mat("#f2f5f5", 0.3, 0.15),
    dark = mat("#172a3d", 0.35, 0.15),
    rubber = mat("#20262e", 0.95),
    glass = mat("#77b6d4", 0.18, 0.5),
    silver = mat("#a6b6c3", 0.3, 0.8),
    tan = mat("#bd8c55", 0.96),
    orange = mat("#f28b44");
  const box = (
    g: T.Group,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    m: T.Material,
    r = 0.06,
  ) => {
    const mesh = new T.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  const cylinder = (
    g: T.Group,
    r: number,
    depth: number,
    x: number,
    y: number,
    z: number,
    m: T.Material,
  ) => {
    const mesh = new T.Mesh(new T.CylinderGeometry(r, r, depth, 24), m);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };
  const decal = (label: string, bg = "#0875c8", fg = "#ffffff") => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const c = canvas.getContext("2d")!;
    c.fillStyle = bg;
    c.fillRect(0, 0, 512, 128);
    c.fillStyle = fg;
    c.font = "800 44px Manrope, Arial";
    c.textAlign = "center";
    c.fillText(label, 256, 79);
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    return new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide });
  };
  const decalMesh = (
    g: T.Group,
    text: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    bg?: string,
    fg?: string,
  ) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), decal(text, bg, fg));
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  const makeParcel = (scale = 1) => {
    const g = new T.Group();
    box(g, 1.35, 1.15, 1.15, 0, 0.58, 0, tan, 0.025);
    box(g, 0.2, 0.018, 1.17, 0, 1.165, 0, blue, 0.004);
    box(g, 0.2, 1.16, 0.015, 0, 0.58, 0.583, blue, 0.004);
    decalMesh(
      g,
      "WOW SHIPPINGS",
      0.82,
      0.21,
      0,
      0.72,
      0.6,
      "#fff8f2",
      "#17324d",
    );
    box(g, 0.36, 0.14, 0.012, 0.27, 0.33, 0.59, white, 0.002);
    g.scale.setScalar(scale);
    return g;
  };
  const parcel = makeParcel(1.25),
    van = new T.Group();
  box(van, 2.35, 1.38, 1.25, -0.35, 1.1, 0, white, 0.16);
  box(van, 0.94, 1.05, 1.2, 1.1, 0.94, 0, blue, 0.2);
  box(van, 0.82, 0.46, 1.1, 1.14, 1.45, 0, glass, 0.12);
  box(van, 0.28, 0.12, 1.32, 1.55, 0.55, 0, silver);
  box(van, 2.2, 0.12, 1.24, -0.42, 0.57, 0, blue);
  decalMesh(van, "WOW SHIPPINGS", 1.8, 0.45, -0.42, 1.15, 0.64);
  for (const x of [-1.05, 1.1])
    for (const z of [-0.63, 0.63]) {
      cylinder(van, 0.3, 0.18, x, 0.37, z, rubber);
      cylinder(van, 0.15, 0.185, x, 0.37, z, silver);
      cylinder(van, 0.055, 0.19, x, 0.37, z, blue);
    }
  for (const z of [-0.45, 0.45])
    box(van, 0.025, 0.16, 0.18, 1.59, 0.9, z, mat("#ffe7ac"), 0.02);
  box(van, 0.035, 0.1, 0.32, 0.82, 0.99, 0.63, silver, 0.01);
  box(van, 0.06, 0.03, 1.2, -0.95, 1.78, 0, silver);
  const ship = new T.Group(),
    hullShape = new T.Shape();
  hullShape.moveTo(-2, 0.05);
  hullShape.lineTo(-1.6, -0.5);
  hullShape.lineTo(1.65, -0.5);
  hullShape.quadraticCurveTo(2.25, -0.2, 2.35, 0.42);
  hullShape.lineTo(-2, 0.42);
  hullShape.closePath();
  const hull = new T.Mesh(
    new T.ExtrudeGeometry(hullShape, {
      depth: 1.05,
      bevelEnabled: true,
      bevelSize: 0.07,
      bevelThickness: 0.07,
      bevelSegments: 3,
      steps: 1,
    }),
    blue,
  );
  hull.position.set(-0.1, 0.6, -0.525);
  hull.castShadow = true;
  ship.add(hull);
  box(ship, 3.8, 0.12, 1.05, 0, 1.1, 0, white, 0.03);
  box(ship, 0.7, 0.85, 0.83, -1.45, 1.55, 0, white);
  box(ship, 0.78, 0.22, 0.9, -1.45, 2.06, 0, glass);
  box(ship, 0.1, 0.55, 0.1, -1.5, 2.4, 0, silver);
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 3; col++) {
      const material = [blue, orange, white][(row + col) % 3];
      box(
        ship,
        0.8,
        0.42,
        0.85,
        -0.45 + col * 0.85,
        1.35 + row * 0.44,
        0,
        material,
        0.02,
      );
      for (let rib = 0; rib < 7; rib++)
        box(
          ship,
          0.015,
          0.36,
          0.018,
          -0.77 + col * 0.85 + rib * 0.1,
          1.35 + row * 0.44,
          0.44,
          silver,
          0.002,
        );
    }
  decalMesh(ship, "WOW SHIPPINGS", 1.8, 0.32, 0.1, 0.65, 0.62);
  const plane = new T.Group(),
    profile = [
      new T.Vector2(0.02, -2.25),
      new T.Vector2(0.18, -2),
      new T.Vector2(0.29, -1.65),
      new T.Vector2(0.32, -1),
      new T.Vector2(0.32, 1.2),
      new T.Vector2(0.26, 1.75),
      new T.Vector2(0.05, 2.25),
      new T.Vector2(0, 2.3),
    ];
  const fuselage = new T.Mesh(new T.LatheGeometry(profile, 40), white);
  fuselage.rotation.z = -Math.PI / 2;
  fuselage.castShadow = true;
  plane.add(fuselage);
  const wing = (points: number[][], material: T.Material, y = 0) => {
    const s = new T.Shape();
    points.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
    s.closePath();
    const mesh = new T.Mesh(
      new T.ExtrudeGeometry(s, {
        depth: 0.055,
        bevelEnabled: true,
        bevelSize: 0.035,
        bevelThickness: 0.025,
        bevelSegments: 2,
      }),
      material,
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = y;
    mesh.castShadow = true;
    plane.add(mesh);
    return mesh;
  };
  wing(
    [
      [0.6, 0],
      [-0.6, 0],
      [-1.1, 2.4],
      [-0.6, 2.45],
    ],
    white,
    -0.06,
  );
  wing(
    [
      [0.6, 0],
      [-0.6, 0],
      [-1.1, -2.4],
      [-0.6, -2.45],
    ],
    white,
    -0.06,
  );
  wing(
    [
      [-1.2, 0],
      [-2.1, 0],
      [-2.25, 1],
      [-1.95, 1],
    ],
    blue,
    0.12,
  );
  wing(
    [
      [-1.2, 0],
      [-2.1, 0],
      [-2.25, -1],
      [-1.95, -1],
    ],
    blue,
    0.12,
  );
  const finShape = new T.Shape();
  finShape.moveTo(-2.1, 0.1);
  finShape.lineTo(-2.15, 1.12);
  finShape.lineTo(-1.8, 1.12);
  finShape.lineTo(-1.1, 0.1);
  finShape.closePath();
  const fin = new T.Mesh(
    new T.ExtrudeGeometry(finShape, { depth: 0.045, bevelEnabled: false }),
    blue,
  );
  fin.position.z = -0.023;
  fin.castShadow = true;
  plane.add(fin);
  for (const z of [-0.95, 0.95]) {
    const engine = new T.Mesh(
      new T.CylinderGeometry(0.19, 0.22, 0.7, 32),
      silver,
    );
    engine.rotation.z = Math.PI / 2;
    engine.position.set(-0.05, -0.36, z);
    engine.castShadow = true;
    plane.add(engine);
    const fan = new T.Mesh(new T.CircleGeometry(0.155, 24), dark);
    fan.rotation.y = Math.PI / 2;
    fan.position.set(0.31, -0.36, z);
    plane.add(fan);
  }
  decalMesh(
    plane,
    "WOW SHIPPINGS",
    1.7,
    0.22,
    0.12,
    0.08,
    0.322,
    "#f2f5f5",
    "#0875c8",
  );
  for (let i = 0; i < 10; i++)
    box(plane, 0.07, 0.075, 0.012, -1.1 + i * 0.22, 0.18, 0.31, glass, 0.025);
  plane.rotation.z = 0.08;
  const doorstep = new T.Group();
  doorstep.add(makeParcel(0.68));
  doorstep.children[0].position.set(0.5, 0.1, 0.7);
  const subjects = [parcel, van, ship, plane, doorstep];
  subjects.forEach((g) => {
    scene.add(g);
    g.visible = false;
  });
  const environments = Array.from({ length: 5 }, () => new T.Group());
  environments.forEach((g) => {
    g.visible = false;
    scene.add(g);
  });
  const floor = (g: T.Group, color: string) => {
    const mesh = new T.Mesh(new T.CircleGeometry(6, 64), mat(color, 0.96));
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  floor(environments[0], "#ede7de");
  floor(environments[1], "#d8dfe1");
  box(environments[1], 12, 0.02, 2.35, 0, 0.02, 0, mat("#66747c"));
  for (let i = -6; i < 7; i++)
    box(environments[1], 0.6, 0.015, 0.045, i, 0.04, 0.02, white, 0.004);
  for (let i = 0; i < 8; i++) {
    const x = (i - 3.5) * 1.05;
    box(
      environments[1],
      0.65,
      1.15 + (i % 3) * 0.65,
      0.7,
      x,
      0.6 + (i % 3) * 0.325,
      -2.2,
      mat(["#b5ccd4", "#d4c8ba", "#c0cbd0"][i % 3]),
      0.025,
    );
    for (let j = 0; j < 3; j++)
      box(
        environments[1],
        0.38,
        0.09,
        0.012,
        x,
        0.5 + j * 0.38,
        -1.84,
        glass,
        0.005,
      );
  }
  const waterGeo = new T.PlaneGeometry(18, 18, 45, 45);
  waterGeo.rotateX(-Math.PI / 2);
  const water = new T.Mesh(
    waterGeo,
    new T.MeshStandardMaterial({
      color: "#168bb5",
      roughness: 0.3,
      metalness: 0.3,
      transparent: true,
      opacity: 0.96,
    }),
  );
  water.position.y = 0.03;
  water.receiveShadow = true;
  environments[2].add(water);
  for (let i = 0; i < 7; i++) {
    const arc = new T.Mesh(
      new T.TorusGeometry(0.8 + i * 0.35, 0.009, 3, 60, Math.PI * 1.4),
      white,
    );
    arc.rotation.x = -Math.PI / 2;
    arc.position.set(-1.6 - i * 0.25, 0.07, 0);
    arc.scale.y = 0.5;
    environments[2].add(arc);
  }
  const cloud = (
    g: T.Group,
    x: number,
    y: number,
    z: number,
    scale: number,
  ) => {
    const group = new T.Group();
    for (let n = 0; n < 4; n++) {
      const mesh = new T.Mesh(
        new T.SphereGeometry(0.5, 14, 12),
        mat("#ffffff", 1),
      );
      mesh.position.set((n - 1.5) * 0.5, Math.sin(n) * 0.16, 0);
      mesh.scale.set(1, 0.6, 0.7);
      group.add(mesh);
    }
    group.position.set(x, y, z);
    group.scale.setScalar(scale);
    g.add(group);
  };
  for (let i = 0; i < 7; i++)
    cloud(
      environments[3],
      ((i % 3) - 1) * 3.4,
      -1.5 + (i % 2) * 0.6,
      -1.8 + Math.floor(i / 3) * 2,
      1.1,
    );
  floor(environments[4], "#e5dfd5");
  box(environments[4], 5, 3.5, 0.4, 0, 1.75, -0.8, mat("#e8ded0"));
  box(environments[4], 1.48, 2.65, 0.13, 0.12, 1.36, -0.54, mat("#edf4f4"));
  box(
    environments[4],
    1.25,
    2.46,
    0.14,
    0.12,
    1.26,
    -0.42,
    mat("#35596c", 0.7),
  );
  box(environments[4], 1.7, 0.15, 1.4, 0.12, 0.08, 0.1, mat("#c7b9a6"));
  box(environments[4], 0.08, 0.25, 0.08, 0.52, 1.25, -0.31, silver, 0.03);
  box(environments[4], 0.85, 0.03, 0.55, 0.48, 0.18, 0.57, mat("#9f8364"));
  for (const x of [-1.6, 1.8]) {
    const pot = new T.Mesh(
      new T.CylinderGeometry(0.23, 0.18, 0.4, 20),
      mat("#b57f59"),
    );
    pot.position.set(x, 0.25, -0.12);
    environments[4].add(pot);
    for (let n = 0; n < 4; n++) {
      const leaf = new T.Mesh(
        new T.SphereGeometry(0.26, 12, 10),
        mat("#4e795f"),
      );
      leaf.scale.set(0.5, 1.5, 0.7);
      leaf.position.set(x + Math.sin(n) * 0.13, 0.65 + n * 0.09, -0.12);
      environments[4].add(leaf);
    }
  }
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let visible = true,
    frame = 0,
    previous = 0,
    lastStage = -1,
    changedAt = 0;
  const resize = () => {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.position.set(6, 4.2, 8);
    if (camera.aspect < 1.15) camera.position.multiplyScalar(1.15);
    camera.lookAt(0, 0.7, 0);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  const visibility = new IntersectionObserver(
    (entries) => (visible = entries[0].isIntersecting),
  );
  visibility.observe(host);
  const animate = (now: number) => {
    frame = requestAnimationFrame(animate);
    if (!visible || document.hidden || now - previous < 40) return;
    previous = now;
    const index = getStage();
    if (index !== lastStage) {
      lastStage = index;
      changedAt = now;
      subjects.forEach((g, i) => (g.visible = i === index));
      environments.forEach((g, i) => (g.visible = i === index));
    }
    const progress = motion.matches ? 1 : Math.min(1, (now - changedAt) / 650),
      ease = 1 - Math.pow(1 - progress, 3),
      subject = subjects[index];
    subject.scale.setScalar((index === 0 ? 1.75 : 1) * (0.75 + 0.25 * ease));
    camera.lookAt(0, index === 4 ? 1.35 : index === 3 ? 0.85 : 0.7, 0);
    subject.position.y =
      (index === 3 ? 1.2 : 0) +
      (motion.matches ? 0 : Math.sin(now * 0.0014) * 0.045);
    subject.rotation.y = (1 - ease) * -0.25 + (index === 0 ? 0.1 : 0);
    if (index === 2 && !motion.matches) {
      ship.rotation.z = Math.sin(now * 0.001) * 0.018;
      const pos = waterGeo.attributes.position;
      for (let i = 0; i < pos.count; i++)
        pos.setY(
          i,
          Math.sin(pos.getX(i) * 1.8 + now * 0.0012) * 0.045 +
            Math.cos(pos.getZ(i) * 1.6 + now * 0.001) * 0.04,
        );
      pos.needsUpdate = true;
      waterGeo.computeVertexNormals();
    }
    renderer.render(scene, camera);
  };
  frame = requestAnimationFrame(animate);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    visibility.disconnect();
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh) {
        obj.geometry.dispose();
        for (const m of Array.isArray(obj.material)
          ? obj.material
          : [obj.material]) {
          if ("map" in m) (m as T.MeshBasicMaterial).map?.dispose();
          m.dispose();
        }
      }
    });
    renderer.dispose();
    renderer.domElement.remove();
  };
}
