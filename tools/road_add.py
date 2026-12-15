"""Add a material's flat surface to a circuit's road map, in place (the road map is what the cars drive on and what
the race line is matched to).
   python3 tools/road_add.py public/models/circuits/<name>.road.bin 'MATERIAL_REGEX' model.glb [model.2.glb ...] [box=x0,z0,x1,z1]
   box: only inside that rectangle (model metres); Nürburgring: its second asphalt is also on public roads around it,
   so only the 170 m where the circuit itself uses it is added.
Interlagos: its start grid's asphalt (rmbla.004_97, the grid slots painted on) wasn't marked as road when the model was
converted, so ~130 m of the main straight was missing from the map and the race line (and the grid) went down the pit
lane beside it (Dec 14). Cells under an up-facing triangle of the material become road at its height; the distances to
the road's edge are then worked out again for the whole map, the same way tools/circuit_model.py does."""
import json, re, struct, sys
import numpy as np
from scipy import ndimage
rbp, rx = sys.argv[1], re.compile(sys.argv[2])
BOX = next((list(map(float, x[4:].split(','))) for x in sys.argv[3:] if x.startswith('box=')), None)
files = [x for x in sys.argv[3:] if not x.startswith('box=')]
g = open(rbp, 'rb').read(); nx, nz, cm, hw = struct.unpack('<4i', g[:16]); x0, z0, y0, _ = struct.unpack('<4f', g[16:32]); C = cm / 100
sd = np.frombuffer(g, '<i2', nx * nz, 32).reshape(nz, nx) / 10; H = np.frombuffer(g, '<i2', nx * nz, 32 + 2 * nx * nz).reshape(nz, nx) / 100 + y0
W = g[32 + 4 * nx * nz:]
road = sd <= 0; Hn = H.copy(); add = np.zeros_like(road)
CT = {5125: np.uint32, 5123: np.uint16, 5126: np.float32, 5122: np.int16, 5120: np.int8, 5121: np.uint8}
for fn in files:
    b = open(fn, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); BIN = b[20 + L + 8:]
    def acc(i):
        a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]; x = np.frombuffer(BIN, CT[a['componentType']], a['count'] * n, o); return x.reshape(-1, n) if n > 1 else x
    for me in j['meshes']:
        for p in me['primitives']:
            if not rx.search(j['materials'][p['material']]['name']): continue
            q = (p.get('extras') or {}).get('q'); P = acc(p['attributes']['POSITION']).astype(float)
            if q: P = P * q[3] + np.array(q[:3])
            T = P[acc(p['indices']).reshape(-1, 3)]
            cr = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); T = T[np.abs(cr[:, 1]) / (np.linalg.norm(cr, axis=1) + 1e-12) > 0.8]
            if BOX: c_ = T.mean(1); T = T[(c_[:, 0] > BOX[0]) & (c_[:, 0] < BOX[2]) & (c_[:, 2] > BOX[1]) & (c_[:, 2] < BOX[3])]
            for t in T:
                xs, zs = (t[:, 0] - x0) / C - 0.5, (t[:, 2] - z0) / C - 0.5
                i0, i1 = max(0, int(np.floor(xs.min()))), min(nx - 1, int(np.ceil(xs.max()))); k0, k1 = max(0, int(np.floor(zs.min()))), min(nz - 1, int(np.ceil(zs.max())))
                if i1 < i0 or k1 < k0: continue
                gx, gz = np.meshgrid(np.arange(i0, i1 + 1), np.arange(k0, k1 + 1))
                ax, az, bx, bz, cx, cz = xs[0], zs[0], xs[1], zs[1], xs[2], zs[2]; d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
                if abs(d) < 1e-9: continue
                l1 = ((bz - cz) * (gx - cx) + (cx - bx) * (gz - cz)) / d; l2 = ((cz - az) * (gx - cx) + (ax - cx) * (gz - cz)) / d; l3 = 1 - l1 - l2
                m = (l1 >= -0.05) & (l2 >= -0.05) & (l3 >= -0.05) & ~road[k0:k1 + 1, i0:i1 + 1]
                if not m.any(): continue
                y = l1 * t[0, 1] + l2 * t[1, 1] + l3 * t[2, 1]
                Hn[k0:k1 + 1, i0:i1 + 1][m] = y[m]; add[k0:k1 + 1, i0:i1 + 1] |= m
road2 = road | add
outside = ndimage.distance_transform_edt(~road2) * C; inside = ndimage.distance_transform_edt(road2) * C
sd2 = np.where(road2, -inside, outside)
# check: worked out the same way on the old map, the old distances come back (so only the new road changes them)
o_ = ndimage.distance_transform_edt(~road) * C; i_ = ndimage.distance_transform_edt(road) * C
print('old map reproduced to within %.2f m' % np.abs(np.clip(np.where(road, -i_, o_), -3276.7, 3276.7) - sd).max(), '| cells added:', int(add.sum()))  # (distances are stored up to 3.3 km)
out = struct.pack('<4i', nx, nz, cm, hw) + struct.pack('<4f', x0, z0, y0, 0)
out += np.clip(np.round(sd2 * 10), -32767, 32767).astype('<i2').tobytes() + np.clip(np.round((Hn - y0) * 100), -32767, 32767).astype('<i2').tobytes() + W
open(rbp, 'wb').write(out)
