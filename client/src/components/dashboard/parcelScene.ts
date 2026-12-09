import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export function mountParcelScene(host: HTMLElement, paused: () => boolean) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.5;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, .1, 30);
  camera.position.set(4.5, 3.3, 7);
  camera.lookAt(0, .1, 0);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, .04);
  scene.environment = environment.texture;
  room.dispose();
  pmrem.dispose();
  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const physical = (color: number, metalness = .2, roughness = .24) => {
    const m = new THREE.MeshPhysicalMaterial({ color, metalness, roughness, clearcoat: 1, clearcoatRoughness: .15 });
    materials.push(m); return m;
  };
  const blue = physical(0x148bd5, .4, .2);
  const tape = physical(0x85e4ef, .55, .19);
  const silver = physical(0xceddea, .75, .2);
  const white = physical(0xf6faff, .12, .35);
  const ink = physical(0x153654, .1, .5);
  const orange = physical(0xf48a42, .3, .22);
  function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, position: [number, number, number] = [0,0,0]) {
    geometries.push(geometry); const object = new THREE.Mesh(geometry, material); object.position.set(...position); parent.add(object); return object;
  }
  const group = new THREE.Group();
  scene.add(group);
  group.rotation.y = -.22;
  mesh(new RoundedBoxGeometry(1.9, 1.55, 1.65, 4, .08), blue, group, [0,.25,0]);
  mesh(new RoundedBoxGeometry(.3,1.566,1.666,3,.02), tape, group, [0,.25,0]);
  mesh(new RoundedBoxGeometry(1.3,.54,.025,3,.035), white, group, [0,.24,.834]);
  // A physical label and barcode add scale without a texture or remote asset.
  for(let i=0;i<18;i++) mesh(new THREE.BoxGeometry(i%3===0?.023:.011,.18,.009), ink, group, [-.5+i*.038,.26,.853]);
  mesh(new RoundedBoxGeometry(.16,.16,.018,2,.025), orange, group, [.49,.27,.855]);
  mesh(new THREE.BoxGeometry(.42,.025,.012), silver, group, [-.31,.08,.855]);
  const pedestal = mesh(new THREE.CylinderGeometry(1.75,1.85,.16,80), silver, scene, [0,-.94,0]);
  mesh(new THREE.CylinderGeometry(1.74,1.74,.024,80), white, scene, [0,-.845,0]);
  const orbit = mesh(new THREE.TorusGeometry(2.2,.012,8,120), tape, scene, [0,-.35,0]);
  orbit.rotation.x = Math.PI/2.7;
  orbit.rotation.z = -.4;
  mesh(new THREE.SphereGeometry(.07,18,18), orange, orbit, [2.2,0,0]);
  const key = new THREE.DirectionalLight(0xd6f9ff,4); key.position.set(-3,5,4);scene.add(key);
  const rim = new THREE.DirectionalLight(0x48baff,3);rim.position.set(4,2,-3);scene.add(rim);
  scene.add(new THREE.AmbientLight(0xffffff,.8));
  host.appendChild(renderer.domElement);
  let visible = true, pointerX = 0, pointerY = 0, frame = 0, last = 0, time = 0;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const resize = () => { const {width,height}=host.getBoundingClientRect(); if(!width||!height)return; renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix(); };
  const observer = new ResizeObserver(resize); observer.observe(host);resize();
  const visibility = new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;});visibility.observe(host);
  const move = (event: PointerEvent) => { const rect=host.getBoundingClientRect();pointerX=(event.clientX-rect.left)/rect.width-.5;pointerY=(event.clientY-rect.top)/rect.height-.5; };
  const leave = () => {pointerX=0;pointerY=0;};
  host.addEventListener("pointermove",move);host.addEventListener("pointerleave",leave);
  const render = (now: number) => {
    frame=requestAnimationFrame(render);
    if(now-last<1000/30)return;
    const delta=Math.min((now-last)/1000,.06);last=now;
    if(!visible||document.hidden)return;
    if(!paused()&&!reduced.matches)time+=delta;
    group.position.y = reduced.matches ? 0 : Math.sin(time*.85)*.065;
    group.rotation.y += ((-.22+(reduced.matches?0:pointerX*.7))-group.rotation.y)*.07;
    group.rotation.x += ((reduced.matches?0:pointerY*.14)-group.rotation.x)*.07;
    pedestal.rotation.y = .1;
    renderer.render(scene,camera);
  };
  frame=requestAnimationFrame(render);
  return () => {cancelAnimationFrame(frame);observer.disconnect();visibility.disconnect();host.removeEventListener("pointermove",move);host.removeEventListener("pointerleave",leave);geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());environment.dispose();renderer.dispose();renderer.domElement.remove();};
}
