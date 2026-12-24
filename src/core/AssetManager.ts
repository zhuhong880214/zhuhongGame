import * as THREE from 'three';

export interface AircraftRig {
  root: THREE.Group;
  propeller: THREE.Group;
  muzzles: readonly THREE.Vector3[];
  wingtips: readonly THREE.Vector3[];
  muzzleFlashes?: readonly THREE.Mesh[];
  trailMeshes?: readonly THREE.Mesh[];
}

function makeStarInsigniaMaterial(): THREE.MeshBasicMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    // Blue roundel
    ctx.fillStyle = '#1d3c6a';
    ctx.beginPath();
    ctx.arc(64, 64, 56, 0, Math.PI * 2);
    ctx.fill();
    // White rim
    ctx.strokeStyle = '#eef4fa';
    ctx.lineWidth = 6;
    ctx.stroke();
    // White 5-point star
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 42 : 17;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = 64 + Math.cos(a) * r;
      const y = 64 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
}

function makeHinomaruMaterial(): THREE.MeshBasicMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.fillStyle = '#f1f5f9';
    ctx.beginPath();
    ctx.arc(32, 32, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b91c1c';
    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
}

function createPropellerGroup(radius: number, hubColor: number): THREE.Group {
  const prop = new THREE.Group();
  const bladeMat = new THREE.MeshBasicMaterial({
    color: 0x1e242b,
    transparent: true,
    opacity: 0.78,
  });
  const tipMat = new THREE.MeshBasicMaterial({ color: 0xeab308 });
  const discMat = new THREE.MeshBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Translucent spin blur disc
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 18), discMat);
  prop.add(disc);

  // Three blades
  const bladeGeo = new THREE.BoxGeometry(0.22, radius * 0.96, 0.05);
  const tipGeo = new THREE.BoxGeometry(0.24, radius * 0.14, 0.06);
  for (let i = 0; i < 3; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI * 2) / 3;
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.position.y = radius * 0.48;
    arm.add(blade);
    const tip = new THREE.Mesh(tipGeo, tipMat);
    tip.position.y = radius * 0.92;
    arm.add(tip);
    prop.add(arm);
  }

  const spinner = new THREE.Mesh(
    new THREE.ConeGeometry(0.28, 0.62, 10),
    new THREE.MeshStandardMaterial({ color: hubColor, roughness: 0.35, metalness: 0.45 })
  );
  spinner.rotation.x = -Math.PI / 2;
  spinner.position.z = -0.26;
  prop.add(spinner);

  return prop;
}

/**
 * Procedural F4F Wildcat-style player aircraft facing -Z.
 */
export function createPlayerAircraftRig(): AircraftRig {
  const root = new THREE.Group();

  const bodyBlue = new THREE.MeshStandardMaterial({ color: 0x456280, roughness: 0.55, metalness: 0.25 });
  const bellyGrey = new THREE.MeshStandardMaterial({ color: 0xc2ccd6, roughness: 0.65, metalness: 0.15 });
  const cowlDark = new THREE.MeshStandardMaterial({ color: 0x263547, roughness: 0.45, metalness: 0.5 });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x8cc2eb,
    roughness: 0.18,
    metalness: 0.65,
    transparent: true,
    opacity: 0.78,
  });

  // Fuselage (barrel-chested F4F profile along Z, nose at -Z)
  const midBody = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.72, 2.8, 10), bodyBlue);
  midBody.rotation.x = Math.PI / 2;
  midBody.position.z = -0.45;
  root.add(midBody);

  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.24, 3.2, 10), bodyBlue);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.z = 2.55;
  root.add(tailCone);

  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.77, 1.05, 12), cowlDark);
  cowl.rotation.x = Math.PI / 2;
  cowl.position.z = -2.35;
  root.add(cowl);

  // Belly fairing
  const belly = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.42, 3.4), bellyGrey);
  belly.position.set(0, -0.5, -0.1);
  root.add(belly);

  // Canopy greenhouse
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.52, 1.85), canopyMat);
  canopy.position.set(0, 0.68, 0.05);
  root.add(canopy);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 1.45), bodyBlue);
  spine.position.set(0, 0.56, 1.5);
  root.add(spine);

  // Stubby mid-mounted wings (iconic Wildcat silhouette)
  const wingGeo = new THREE.BoxGeometry(9.6, 0.22, 1.95);
  const wings = new THREE.Mesh(wingGeo, bodyBlue);
  wings.position.set(0, 0.04, -0.35);
  root.add(wings);

  const wingTrimGeo = new THREE.BoxGeometry(0.42, 0.24, 1.5);
  const leftTip = new THREE.Mesh(wingTrimGeo, bellyGrey);
  leftTip.position.set(-4.65, 0.04, -0.35);
  root.add(leftTip);
  const rightTip = new THREE.Mesh(wingTrimGeo, bellyGrey);
  rightTip.position.set(4.65, 0.04, -0.35);
  root.add(rightTip);

  // US star roundels on wings
  const starMat = makeStarInsigniaMaterial();
  const roundelGeo = new THREE.PlaneGeometry(1.25, 1.25);
  for (const sx of [-3.1, 3.1]) {
    const r = new THREE.Mesh(roundelGeo, starMat);
    r.rotation.x = -Math.PI / 2;
    r.position.set(sx, 0.165, -0.35);
    root.add(r);
  }

  // Horizontal stabilizer & elevators
  const hStab = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.14, 1.0), bodyBlue);
  hStab.position.set(0, 0.12, 3.65);
  root.add(hStab);

  // Vertical tail fin
  const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.55, 1.25), bodyBlue);
  vFin.position.set(0, 0.85, 3.6);
  root.add(vFin);
  const rudderStripe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.25, 0.42), bellyGrey);
  rudderStripe.position.set(0, 0.8, 4.15);
  root.add(rudderStripe);

  // Twin wing guns + subtle muzzle flash cones
  const gunMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.8 });
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const muzzles: THREE.Vector3[] = [];
  const muzzleFlashes: THREE.Mesh[] = [];
  for (const mx of [-2.25, 2.25]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 6), gunMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(mx, 0.02, -1.45);
    root.add(barrel);

    const flash = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.15, 7), flashMat);
    flash.rotation.x = -Math.PI / 2;
    flash.position.set(mx, 0.02, -2.15);
    flash.visible = false;
    root.add(flash);
    muzzleFlashes.push(flash);
    muzzles.push(new THREE.Vector3(mx, 0.02, -1.85));
  }

  // Wingtip vapor trails (opacity ramps up during turn or boost)
  const wingtips = [new THREE.Vector3(-4.8, 0.04, 0.55), new THREE.Vector3(4.8, 0.04, 0.55)];
  const trailMeshes: THREE.Mesh[] = [];
  for (const tip of wingtips) {
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xeef6ff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trail = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 12), trailMat);
    trail.rotation.x = Math.PI / 2;
    trail.position.set(tip.x, tip.y, tip.z + 6.0);
    root.add(trail);
    trailMeshes.push(trail);
  }

  // Propeller
  const propeller = createPropellerGroup(1.5, 0xdbeafe);
  propeller.position.set(0, 0, -2.92);
  root.add(propeller);

  return { root, propeller, muzzles, wingtips, muzzleFlashes, trailMeshes };
}

/**
 * Procedural Zero-style enemy aircraft facing -Z.
 */
export function createEnemyAircraftRig(): AircraftRig {
  const root = new THREE.Group();

  const bodyGreen = new THREE.MeshStandardMaterial({ color: 0x3b4d3e, roughness: 0.6, metalness: 0.2 });
  const cowlBlack = new THREE.MeshStandardMaterial({ color: 0x1b2128, roughness: 0.45, metalness: 0.45 });
  const yellowAccent = new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.55 });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x9ec5e6,
    roughness: 0.2,
    metalness: 0.6,
    transparent: true,
    opacity: 0.72,
  });

  // Sleeker Zero fuselage
  const midBody = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.56, 3.0, 10), bodyGreen);
  midBody.rotation.x = Math.PI / 2;
  midBody.position.z = -0.5;
  root.add(midBody);

  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.18, 3.5, 10), bodyGreen);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.z = 2.7;
  root.add(tailCone);

  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.64, 1.0, 12), cowlBlack);
  cowl.rotation.x = Math.PI / 2;
  cowl.position.z = -2.45;
  root.add(cowl);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 1.95), canopyMat);
  canopy.position.set(0, 0.56, 0.0);
  root.add(canopy);

  // Wider low-mounted wings
  const wings = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.18, 1.75), bodyGreen);
  wings.position.set(0, -0.1, -0.45);
  root.add(wings);

  // Leading-edge yellow recognition stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.2, 0.22), yellowAccent);
  stripe.position.set(0, -0.1, -1.28);
  root.add(stripe);

  // Hinomaru discs
  const hinomaruMat = makeHinomaruMaterial();
  const discGeo = new THREE.PlaneGeometry(1.18, 1.18);
  for (const sx of [-3.4, 3.4]) {
    const topDisc = new THREE.Mesh(discGeo, hinomaruMat);
    topDisc.rotation.x = -Math.PI / 2;
    topDisc.position.set(sx, 0.01, -0.45);
    root.add(topDisc);
    const botDisc = new THREE.Mesh(discGeo, hinomaruMat);
    botDisc.rotation.x = Math.PI / 2;
    botDisc.position.set(sx, -0.21, -0.45);
    root.add(botDisc);
  }

  // Tail surfaces
  const hStab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 0.9), bodyGreen);
  hStab.position.set(0, 0.06, 3.85);
  root.add(hStab);

  const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.48, 1.15), bodyGreen);
  vFin.position.set(0, 0.78, 3.8);
  root.add(vFin);

  const propeller = createPropellerGroup(1.4, 0x334155);
  propeller.position.set(0, 0, -2.98);
  root.add(propeller);

  return {
    root,
    propeller,
    muzzles: [new THREE.Vector3(-1.4, -0.1, -1.6), new THREE.Vector3(1.4, -0.1, -1.6)],
    wingtips: [new THREE.Vector3(-5.3, -0.1, 0.3), new THREE.Vector3(5.3, -0.1, 0.3)],
  };
}

/**
 * Recursively dispose geometries, materials, and textures attached to an Object3D.
 */
export function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        const std = mat as THREE.MeshBasicMaterial;
        if (std.map) std.map.dispose();
        mat.dispose();
      }
    }
  });
}
