/* BIO_VAULT // Three.js 3D Optical Scanner & 3D Orange/White Cyber Robot */
function mkRRect(w, h, r) {
    const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    return s;
}

function mkExtrude(shape, opts, mat) {
    return new THREE.Mesh(new THREE.ExtrudeGeometry(shape, opts), mat);
}

function initBackgroundProductStage() {
    const canvas = $('bgProductCanvas');
    if (!canvas || typeof THREE === 'undefined') return;

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, 1.35, 5.2);

    scene.add(new THREE.HemisphereLight(0xf4f8ff, 0x161d2c, 1.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.65); keyLight.position.set(3.5, 6.0, 5.5); scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.75); fillLight.position.set(-4.5, 2.5, 4.0); scene.add(fillLight);
    const rimLight = new THREE.PointLight(0x00f0ff, 2.2, 18); rimLight.position.set(-3.2, 2.2, -3.0); scene.add(rimLight);
    const prismGlowLight = new THREE.PointLight(0xff2222, 1.6, 5); prismGlowLight.position.set(0, 1.75, -0.35); scene.add(prismGlowLight);

    const nc = document.createElement('canvas'); nc.width = 128; nc.height = 128;
    const nCtx = nc.getContext('2d'), imgData = nCtx.createImageData(128, 128);
    for (let i = 0; i < imgData.data.length; i += 4) {
        const v = 115 + Math.floor(Math.random() * 30);
        imgData.data[i] = imgData.data[i + 1] = imgData.data[i + 2] = v; imgData.data[i + 3] = 255;
    }
    nCtx.putImageData(imgData, 0, 0);
    const bump = new THREE.CanvasTexture(nc);
    bump.wrapS = bump.wrapT = THREE.RepeatWrapping; bump.repeat.set(6, 6);

    const blueShellMat = new THREE.MeshStandardMaterial({ color: 0x4b8ef2, roughness: 0.42, metalness: 0.06, bumpMap: bump, bumpScale: 0.004, side: THREE.DoubleSide });
    const blackCheekMat = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.56, metalness: 0.08, bumpMap: bump, bumpScale: 0.005 });
    const blackBaseMat = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.65, metalness: 0.05 });
    const redPrismMat = new THREE.MeshStandardMaterial({ color: 0xff1e1e, emissive: 0xd90404, emissiveIntensity: 1.15, roughness: 0.14, metalness: 0.10 });
    const laserScanMat = new THREE.MeshBasicMaterial({ color: 0xff8080, transparent: true, opacity: 0.85 });

    const rootGroup = new THREE.Group(); scene.add(rootGroup);
    const scannerGroup = new THREE.Group(); scannerGroup.position.set(0, -0.58, 0); rootGroup.add(scannerGroup);

    const baseGeo = new THREE.ExtrudeGeometry(mkRRect(1.86, 2.48, 0.24), { depth: 0.06, curveSegments: 24, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 6 });
    baseGeo.rotateX(Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, blackBaseMat); baseMesh.position.set(0, 0.07, 0.02); scannerGroup.add(baseMesh);

    const taperBody = geo => {
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
            const taper = 1.0 - 0.14 * Math.max(0, p.getY(i)) / 1.35;
            p.setX(i, p.getX(i) * taper);
        }
        geo.computeVertexNormals();
        return geo;
    };

    const bodySide = new THREE.Shape();
    bodySide.moveTo(-1.14, 0.05); bodySide.bezierCurveTo(-1.02, 0.42, -0.94, 1.02, -0.82, 1.26);
    bodySide.lineTo(-0.30, 1.32); bodySide.bezierCurveTo(0.06, 1.12, 0.28, 0.65, 0.42, 0.05); bodySide.closePath();
    const blackBodyGeo = new THREE.ExtrudeGeometry(bodySide, { depth: 1.54, curveSegments: 32, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.04, bevelSegments: 10 });
    blackBodyGeo.translate(0, 0, -0.77); blackBodyGeo.rotateY(-Math.PI / 2);
    scannerGroup.add(new THREE.Mesh(taperBody(blackBodyGeo), blackCheekMat));

    const spineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 1.23, -0.88), new THREE.Vector3(0, 1.37, -0.62), new THREE.Vector3(0, 1.40, -0.26),
        new THREE.Vector3(0, 1.26, 0.18), new THREE.Vector3(0, 0.94, 0.62), new THREE.Vector3(0, 0.50, 0.99), new THREE.Vector3(0, 0.07, 1.23)
    ]);

    const N_S = 64, N_C = 28, bVerts = [], bUVs = [], bIdx = [];
    for (let i = 0; i <= N_S; i++) {
        const t = i / N_S, pt = spineCurve.getPoint(t), tan = spineCurve.getTangent(t).normalize();
        const halfW = 0.76 + 0.14 * Math.pow(t, 1.35), sideDrop = 0.13 + (t > 0.35 ? Math.pow((t - 0.35) / 0.65, 1.25) * 0.45 : 0);
        for (let j = 0; j <= N_C; j++) {
            const s = (j / N_C) * 2 - 1, absS = Math.abs(s);
            let x, out, drop;
            if (absS <= 0.78) { const u = s / 0.78; x = u * halfW; out = 0.022 * (1 - u * u); drop = 0; }
            else {
                const ang = ((absS - 0.78) / 0.22) * (Math.PI * 0.52);
                x = Math.sign(s) * (halfW + Math.sin(ang) * 0.10); out = -(1 - Math.cos(ang)) * 0.10; drop = ((absS - 0.78) / 0.22) * sideDrop;
            }
            bVerts.push(x, Math.max(0.06, pt.y + tan.z * out - drop * 0.62), pt.z - tan.y * out - drop * 0.15);
            bUVs.push(j / N_C, t);
        }
    }
    for (let i = 0; i < N_S; i++) for (let j = 0; j < N_C; j++) {
        const a = i * (N_C + 1) + j, b = a + 1, c = (i + 1) * (N_C + 1) + j;
        bIdx.push(a, c, b, b, c, c + 1);
    }
    const blueCanopyGeo = new THREE.BufferGeometry();
    blueCanopyGeo.setAttribute('position', new THREE.Float32BufferAttribute(bVerts, 3));
    blueCanopyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bUVs, 2));
    blueCanopyGeo.setIndex(bIdx); blueCanopyGeo.computeVertexNormals();
    scannerGroup.add(new THREE.Mesh(blueCanopyGeo, blueShellMat));

    const frontFill = new THREE.Shape();
    frontFill.moveTo(0.28, 0.06); frontFill.bezierCurveTo(0.18, 0.68, 0.05, 1.12, -0.26, 1.33);
    frontFill.lineTo(0.18, 1.24); frontFill.bezierCurveTo(0.68, 0.92, 1.02, 0.50, 1.21, 0.06); frontFill.closePath();
    const frontGeo = new THREE.ExtrudeGeometry(frontFill, { depth: 1.56, curveSegments: 28, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.03, bevelSegments: 8 });
    frontGeo.translate(0, 0, -0.78); frontGeo.rotateY(-Math.PI / 2);
    scannerGroup.add(new THREE.Mesh(taperBody(frontGeo), blueShellMat));

    const prismMount = new THREE.Group();
    const crownPt = spineCurve.getPoint(0.26), crownTan = spineCurve.getTangent(0.26).normalize();
    prismMount.position.set(0, crownPt.y + 0.015, crownPt.z);
    prismMount.rotation.x = Math.atan2(-crownTan.y, crownTan.z);
    scannerGroup.add(prismMount);

    const collarShape = mkRRect(0.86, 0.88, 0.24); collarShape.holes.push(mkRRect(0.66, 0.68, 0.14));
    const addFlatMesh = (shape, opts, mat, y) => {
        const g = new THREE.ExtrudeGeometry(shape, opts); g.rotateX(Math.PI / 2);
        const m = new THREE.Mesh(g, mat); m.position.y = y; prismMount.add(m);
    };
    addFlatMesh(collarShape, { depth: 0.035, curveSegments: 24, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 6 }, blueShellMat, 0.03);
    addFlatMesh(mkRRect(0.67, 0.69, 0.12), { depth: 0.04, curveSegments: 20, bevelEnabled: false }, blackBaseMat, 0.006);
    addFlatMesh(mkRRect(0.56, 0.58, 0.06), { depth: 0.025, curveSegments: 16, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 3 }, redPrismMat, 0.016);

    const innerWedge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.012, 0.34), new THREE.MeshBasicMaterial({ color: 0x3b0404, transparent: true, opacity: 0.55 }));
    innerWedge.position.set(0.05, 0.022, -0.02); innerWedge.rotation.y = 0.25; prismMount.add(innerWedge);
    const laserBar = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.014, 0.025), laserScanMat);
    laserBar.position.set(0, 0.028, 0); prismMount.add(laserBar);

    const lc = document.createElement('canvas'); lc.width = 512; lc.height = 160;
    const lCtx = lc.getContext('2d');
    lCtx.fillStyle = '#0b0e14'; lCtx.font = '800 68px Orbitron, Inter, sans-serif'; lCtx.textAlign = 'center'; lCtx.textBaseline = 'middle';
    lCtx.fillText('MANTRA', 256, 84);
    const logoPt = spineCurve.getPoint(0.84), logoTan = spineCurve.getTangent(0.84).normalize();
    const logoPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.92, 0.29),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(lc), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })
    );
    logoPlane.position.set(0, logoPt.y + logoTan.z * 0.045, logoPt.z - logoTan.y * 0.045);
    logoPlane.rotation.x = -Math.atan2(logoTan.z, -logoTan.y);
    scannerGroup.add(logoPlane);

    const mkRing = (r, tube, color, op, y) => {
        const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 14, 100), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op }));
        m.rotation.x = Math.PI * 0.46; m.position.y = y; rootGroup.add(m); return m;
    };
    const outerHoloRing = mkRing(2.15, 0.012, 0x00f0ff, 0.28, -0.35);
    const innerHoloRing = mkRing(1.75, 0.010, 0x3b82f6, 0.25, -0.42);

    const pCount = 120, pArr = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) { pArr[i * 3] = (Math.random() - 0.5) * 14; pArr[i * 3 + 1] = (Math.random() - 0.5) * 9; pArr[i * 3 + 2] = (Math.random() - 0.5) * 7 - 1.5; }
    const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    const pMat = new THREE.PointsMaterial({ color: 0x00f0ff, size: 0.048, transparent: true, opacity: 0.58 });
    const pSys = new THREE.Points(pGeo, pMat); scene.add(pSys);

    let px = 0, py = 0, scanPulse = 0;
    window.addEventListener('pointermove', e => { px = (e.clientX / window.innerWidth) * 2 - 1; py = (e.clientY / window.innerHeight) * 2 - 1; }, { passive: true });
    window.addEventListener('resize', () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight, false); });

    const presets = [
        { camX: 0, camY: 1.35, camZ: 4.9, prodX: 0, prodY: 0.05, rotY: 0.62, rotX: 0.03 },
        { camX: -0.9, camY: 1.15, camZ: 6.4, prodX: 1.15, prodY: -0.05, rotY: -0.52, rotX: 0.06 },
        { camX: 0.85, camY: 1.65, camZ: 5.5, prodX: -0.95, prodY: 0.10, rotY: 0.45, rotX: 0.14 },
        { camX: 0, camY: 1.75, camZ: 6.9, prodX: 0, prodY: -0.15, rotY: -0.35, rotX: 0.08 },
        { camX: -0.7, camY: 1.25, camZ: 7.2, prodX: 0.95, prodY: 0.15, rotY: 0.72, rotX: 0.05 }
    ];
    let activePreset = presets[0];

    bgProductController = {
        setTheme(theme) {
            const p = { core: [0x00f0ff, 0x3b82f6], matrix: [0x00ff9d, 0x06b6d4], overclock: [0xff2a6d, 0xf97316] }[theme] || [0x00f0ff, 0x3b82f6];
            rimLight.color.setHex(p[0]); outerHoloRing.material.color.setHex(p[0]); innerHoloRing.material.color.setHex(p[1]); pMat.color.setHex(p[0]);
        },
        setHardwareState(title) {
            scanPulse = 1.0;
            if (title && title.includes('GRANTED')) {
                redPrismMat.emissive.setHex(0x00ff9d); redPrismMat.color.setHex(0x00ff9d); prismGlowLight.color.setHex(0x00ff9d);
                setTimeout(() => { redPrismMat.emissive.setHex(0xd90404); redPrismMat.color.setHex(0xff1e1e); prismGlowLight.color.setHex(0xff2222); }, 1300);
            }
        },
        focusSection(i) { activePreset = presets[i] || presets[0]; scanPulse = 0.7; }
    };

    const clock = new THREE.Clock();
    (function animateProduct() {
        requestAnimationFrame(animateProduct);
        if (document.hidden) { clock.getDelta(); return; }
        const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime, k = 1 - Math.exp(-4.0 * dt);
        const portraitScale = camera.aspect < 0.85 ? Math.min(1.85, 0.95 / Math.max(0.42, camera.aspect)) : 1.0;
        const targetProdX = camera.aspect < 0.85 ? activePreset.prodX * 0.35 : activePreset.prodX;

        camera.position.x += (activePreset.camX + px * 0.22 - camera.position.x) * k;
        camera.position.y += (activePreset.camY - py * 0.14 - camera.position.y) * k;
        camera.position.z += (activePreset.camZ * portraitScale - camera.position.z) * k;
        camera.lookAt(0, 0.05, 0);

        rootGroup.position.x += ((targetProdX + Math.cos(t * 0.78) * 0.06) - rootGroup.position.x) * k;
        rootGroup.position.y += ((activePreset.prodY + Math.sin(t * 1.25) * 0.14) - rootGroup.position.y) * k;
        rootGroup.rotation.y += (activePreset.rotY + Math.sin(t * 0.48) * 0.15 + px * 0.28 - rootGroup.rotation.y) * k;
        rootGroup.rotation.x += (activePreset.rotX + Math.cos(t * 0.55) * 0.04 + py * 0.12 - rootGroup.rotation.x) * k;
        rootGroup.rotation.z = Math.sin(t * 0.65) * 0.025;

        laserBar.position.z = Math.sin(t * (isContinuousVerify ? 5.2 : 2.5)) * 0.22;
        scanPulse = Math.max(0, scanPulse - dt * 0.6);
        redPrismMat.emissiveIntensity = 1.05 + Math.sin(t * 3.0) * 0.22 + scanPulse * 1.1;
        outerHoloRing.rotation.z = t * (isContinuousVerify ? 0.55 : 0.22);
        innerHoloRing.rotation.z = -t * (isContinuousVerify ? 0.65 : 0.30);

        const arr = pGeo.attributes.position.array;
        for (let i = 0; i < pCount; i++) { arr[i * 3 + 1] += dt * (0.26 + (i % 4) * 0.08); if (arr[i * 3 + 1] > 4.5) arr[i * 3 + 1] = -4.5; }
        pGeo.attributes.position.needsUpdate = true; pSys.rotation.y = t * 0.03 + px * 0.08;
        renderer.render(scene, camera);
    })();
}

function init3DRobotScene() {
    const canvas = $('robotCanvas');
    if (!canvas || typeof THREE === 'undefined') return;

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(140, 140, false);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camera.position.set(0, 0.05, 5.55);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a2414, 1.25));
    const kl = new THREE.DirectionalLight(0xffffff, 1.55); kl.position.set(-3.2, 4.6, 5.2); scene.add(kl);
    const fl = new THREE.DirectionalLight(0xfff1e0, 0.75); fl.position.set(3.4, -1.2, 4.0); scene.add(fl);
    const rl = new THREE.PointLight(0xff7a00, 2.4, 16); rl.position.set(3.0, 1.8, -1.8); scene.add(rl);

    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24, metalness: 0.08 });
    const orangeMat = new THREE.MeshStandardMaterial({ color: 0xff6f00, roughness: 0.28, metalness: 0.16 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x111520, roughness: 0.15, metalness: 0.22 });
    const glowMat = new THREE.MeshStandardMaterial({ color: 0xff9e2c, emissive: 0xff6a00, emissiveIntensity: 1.35, roughness: 0.18, metalness: 0.05 });

    const root = new THREE.Group(), bot = new THREE.Group();
    scene.add(root); root.add(bot);

    const sc = document.createElement('canvas'); sc.width = sc.height = 256;
    const sCtx = sc.getContext('2d'), sGrad = sCtx.createRadialGradient(128, 128, 8, 128, 128, 124);
    sGrad.addColorStop(0, 'rgba(255,122,0,.44)'); sGrad.addColorStop(0.55, 'rgba(255,122,0,.16)'); sGrad.addColorStop(1, 'rgba(255,122,0,0)');
    sCtx.fillStyle = sGrad; sCtx.fillRect(0, 0, 256, 256);
    const groundShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 0.62), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    groundShadow.rotation.x = -Math.PI / 2; groundShadow.position.set(0, -1.42, 0); root.add(groundShadow);

    const torsoSpline = new THREE.SplineCurve([
        [0, -1.12], [0.22, -1.09], [0.44, -0.92], [0.61, -0.62], [0.69, -0.22], [0.67, 0.05], [0.54, 0.22], [0.28, 0.28], [0, 0.29]
    ].map(([x, y]) => new THREE.Vector2(x, y)));
    const torsoMesh = new THREE.Mesh(new THREE.LatheGeometry(torsoSpline.getPoints(64), 72), whiteMat);
    torsoMesh.scale.set(1.02, 1.0, 0.88); bot.add(torsoMesh);

    const beltPts = [];
    for (let i = 0; i <= 72; i++) {
        const ang = -Math.PI * 0.48 + (i / 72) * Math.PI * 0.96, dip = Math.abs(ang) < 0.34;
        const r = dip ? 0.678 : 0.698;
        beltPts.push(new THREE.Vector3(Math.sin(ang) * r * 1.02, dip ? -0.44 : -0.35, Math.cos(ang) * r * 0.88));
    }
    bot.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beltPts), 72, 0.028, 16, false), glowMat));

    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.06, 32), orangeMat);
    chest.rotation.x = Math.PI / 2; chest.position.set(0, -0.15, 0.60); bot.add(chest);
    const chestLight = new THREE.Mesh(new THREE.CircleGeometry(0.08, 32), glowMat);
    chestLight.position.set(0, -0.15, 0.635); bot.add(chestLight);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.31, 0.22, 48), orangeMat);
    neck.position.set(0, 0.34, 0); bot.add(neck);

    const head = new THREE.Group(); head.position.set(0, 0.88, 0.02); bot.add(head);
    const headMesh = mkExtrude(mkRRect(1.48, 0.96, 0.34), { depth: 0.68, curveSegments: 32, bevelEnabled: true, bevelThickness: 0.22, bevelSize: 0.20, bevelSegments: 16 }, whiteMat);
    headMesh.geometry.center(); head.add(headMesh);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.36, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.45), orangeMat);
    cap.scale.set(1.28, 0.48, 0.88); cap.position.set(0, 0.56, -0.02); head.add(cap);

    const earGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.24, 48); earGeo.rotateZ(Math.PI / 2);
    [-0.96, 0.96].forEach(x => { const e = new THREE.Mesh(earGeo, orangeMat); e.scale.set(1, 1.35, 1.1); e.position.set(x, 0, 0); head.add(e); });

    const visor = mkExtrude(mkRRect(1.24, 0.72, 0.22), { depth: 0.08, curveSegments: 24, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 10 }, visorMat);
    visor.geometry.center(); visor.position.set(0, 0, 0.52); head.add(visor);

    const face = new THREE.Group(); face.position.set(0, 0, 0.59); head.add(face);
    const eyeShape = new THREE.Shape();
    eyeShape.absarc(0, -0.03, 0.145, 0.12, Math.PI - 0.12, false); eyeShape.quadraticCurveTo(0, 0.04, 0.142, -0.015);
    const eyeOpts = { depth: 0.025, curveSegments: 24, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 6 };
    [-0.31, 0.31].forEach(x => { const e = mkExtrude(eyeShape, eyeOpts, glowMat); e.geometry.center(); e.position.set(x, 0.08, 0); face.add(e); });

    const mouthShape = new THREE.Shape();
    mouthShape.moveTo(-0.12, 0.02); mouthShape.lineTo(0.12, 0.02); mouthShape.absarc(0, 0.02, 0.12, 0, Math.PI, true);
    const mouth = mkExtrude(mouthShape, eyeOpts, glowMat); mouth.geometry.center(); mouth.position.set(0, -0.15, 0); face.add(mouth);

    const mkArm = () => {
        const g = new THREE.Group();
        const sp = new THREE.SplineCurve([[0, -0.64], [0.11, -0.60], [0.148, -0.44], [0.156, -0.18], [0.14, 0.02], [0.08, 0.10], [0, 0.11]].map(([x, y]) => new THREE.Vector2(x, y)));
        const m = new THREE.Mesh(new THREE.LatheGeometry(sp.getPoints(44), 48), whiteMat); m.scale.set(1, 1, 0.86); g.add(m);
        const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.024, 12, 32), orangeMat); cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.34; g.add(cuff);
        return g;
    };
    const leftArm = new THREE.Group(); leftArm.position.set(-0.74, 0.10, 0.02); leftArm.add(mkArm()); bot.add(leftArm);
    const rightArm = new THREE.Group(); rightArm.position.set(0.74, 0.10, 0.02); rightArm.add(mkArm()); bot.add(rightArm);

    let lookX = 0, lookY = 0;
    window.addEventListener('pointermove', e => {
        const r = canvas.getBoundingClientRect();
        lookX = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 380)) * 0.28;
        lookY = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / 380)) * 0.18;
    }, { passive: true });

    const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); };
    const clock = new THREE.Clock();
    (function animate() {
        requestAnimationFrame(animate);
        if (document.hidden) { clock.getDelta(); return; }
        const dt = Math.min(clock.getDelta(), 0.05), el = clock.elapsedTime, hoverY = Math.sin(el * 2.2) * 0.068;
        bot.position.y = hoverY;
        groundShadow.scale.set(1.0 - hoverY * 1.25, 1.0 - hoverY * 1.25, 1);
        groundShadow.material.opacity = 0.95 - hoverY * 2.2;

        const cy = el % 8.0; let env = 0, flut = 0;
        if (cy >= 5.6 && cy <= 7.2) {
            env = sstep(5.6, 5.92, cy) * (1.0 - sstep(6.88, 7.2, cy));
            if (cy > 5.85 && cy < 6.95) flut = Math.sin(((cy - 5.85) / 0.90) * Math.PI * 4) * 0.28 * env;
        }
        rightArm.rotation.z = (-0.22 + Math.sin(el * 2.2) * 0.025) + env * 2.54 + flut;
        rightArm.rotation.x = -0.22 * env;
        leftArm.rotation.z = 0.22 - Math.sin(el * 2.2) * 0.025 + env * 0.14;
        face.scale.set(1.0 + env * 0.05, 1.0 + Math.sin(el * 2.6) * 0.04 + env * 0.08, 1.0);
        mouth.scale.set(1.0 + env * 0.14, 1.0 + env * 0.18, 1.0);

        const damp = 1 - Math.exp(-9.5 * dt);
        head.rotation.y += (lookX - head.rotation.y) * damp;
        head.rotation.x += (lookY - head.rotation.x) * damp;
        head.rotation.z = -0.09 * env + Math.sin(el * 1.5) * 0.022;
        renderer.render(scene, camera);
    })();
}

