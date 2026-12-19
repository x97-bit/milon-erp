import {accent} from './stock-light';
export function studio(T, root) {
  // Base color, metalness, roughness, environment response
  const finishes = {
    Frosted:                 [0xc9b5a3, .31, .48, .71],
    Titanium:                [0xc5aa91, .88, .29, 1.12],
    Chamfer:                 [0xefd6ba, .96, .16, 1.28],
    "Natural titanium satin":[0xcab29c, .56, .37, .92],
    "Polished titanium":     [0xe0c4a6, .97, .13, 1.34],
    "Titanium shadow":       [0x796354, .84, .36, .82],
    "Brushed titanium":      [0xbca38d, .91, .32, 1.08],
    "Optical graphite":      [0x242226, .78, .23, .88],
    "Sapphire crystal":      [0x101421, .36, .095, .88],
    "Optical indigo":        [0x10152c, .48, .15, .78],
    "Aperture black":        [0x030407, .08, .29, .18],
    "Cyan antireflection":   [0x236487, .58, .17, 1.12],
    "Crystal glint":         [0xc6e3ff, .32, .08, 1.65],
    "Violet antireflection": [0x403566, .54, .18, .96],
    "Flash diffuser":        [0xffe4be, .08, .39, .85],
    Inlay:                   [0x665246, .96, .14, 1.18]
  };

  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const p = new T.Vector3();

  root.traverse(mesh => {
    if (!mesh.isMesh) return;

    function finish(source) {
      const m = source.clone();
      const f = finishes[m.name];
      if (!f) return m;

      accent(m);
      m.color.setHex(f[0]);
      m.metalness = f[1];
      m.roughness = f[2];
      m.envMapIntensity = f[3];

      if (m.name === "Frosted") {
        const g = mesh.geometry = mesh.geometry.clone();
        const a = g.attributes.position;
        const colors = new Float32Array(a.count * 3);
        const local = new T.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);

        for (let i = 0; i < a.count; i++) {
          p.fromBufferAttribute(a, i).applyMatrix4(local);
          const x = p.x / .7, y = p.y / 1.5;
          const light = .88 + .065*x + .085*y;
          const rose = .035*(1-x);
          colors.set([light + rose, light, light - .35*rose], i*3);
        }

        g.setAttribute("color", new T.BufferAttribute(colors, 3));
        m.vertexColors = true;
      }
      return m;
    }

    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(finish)
      : finish(mesh.material);
  });
}
