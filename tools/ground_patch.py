#!/usr/bin/env python3
# Re-does the off-road heights of a finished circuit's .road.bin from the circuit's own model, without rebuilding it:
# cells off the road take the height of the model's ground there (grass, gravel, run-off, banks) instead of the
# nearest road's height, so a car that runs wide sits on the ground rather than sinking under a bank.
# Same rule as circuit_model.py --ground 1.
#   python3 tools/ground_patch.py public/models/circuits/spa      (reads spa.glb, spa.2.glb ..., rewrites spa.road.bin)
import sys, os, json, struct, numpy as np

base = sys.argv[1]
grid = bytearray(open(base + '.road.bin', 'rb').read())
nx, nz, cm, hw = struct.unpack_from('<4i', grid, 0); x0, z0, y0, _ = struct.unpack_from('<4f', grid, 16); C = cm / 100
sd = np.frombuffer(grid, '<i2', nx * nz, 32).reshape(nz, nx) / 10
hoff = 32 + 2 * nx * nz
Hn = np.frombuffer(grid, '<i2', nx * nz, hoff).reshape(nz, nx) / 100 + y0
near = (sd > 0) & (sd <= 60)
best = np.full((nz, nx), np.inf); G = np.full((nz, nx), np.nan); ng = 0

CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8}
def tris(path):
    d = open(path, 'rb').read(); jl = struct.unpack_from('<I', d, 12)[0]; j = json.loads(d[20:20 + jl]); B = d[20 + jl + 8:]
    def acc(i):
        x = j['accessors'][i]; bv = j['bufferViews'][x['bufferView']]; n = {'SCALAR': 1, 'VEC3': 3}[x['type']]
        return np.frombuffer(B, CT[x['componentType']], x['count'] * n, bv.get('byteOffset', 0) + x.get('byteOffset', 0)).reshape(-1, n)
    for n in j['nodes']:
        assert not any(k in n for k in ('matrix', 'rotation', 'scale', 'translation')), 'node transforms not expected'
        if 'mesh' not in n: continue
        for p in j['meshes'][n['mesh']]['primitives']:
            P = acc(p['attributes']['POSITION']).astype(float); I = acc(p['indices']).reshape(-1).astype(np.int64)
            q = (j['meshes'][n['mesh']].get('extras') or {}).get('q') or (p.get('extras') or {}).get('q')
            if q: P = P * q[3] + np.array(q[:3]) # 16-bit steps from the piece's corner (circuit_model.py)
            elif j['accessors'][p['attributes']['POSITION']]['componentType'] != 5126: raise SystemExit('quantised positions without their scale')
            yield P[I.reshape(-1, 3)]

parts = [base + '.glb'] + [base + '.%d.glb' % k for k in range(2, 20) if os.path.exists(base + '.%d.glb' % k)]
for path in parts:
    for T in tris(path):
        cr = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); ln = np.linalg.norm(cr, axis=1) + 1e-12
        T = T[np.abs(cr[:, 1]) / ln > 0.8]
        if not len(T): continue
        xs_all, zs_all = (T[:, :, 0] - x0) / C - 0.5, (T[:, :, 2] - z0) / C - 0.5
        for t, xs, zs in zip(T, xs_all, zs_all):
            i0, i1 = max(0, int(np.floor(xs.min()))), min(nx - 1, int(np.ceil(xs.max()))); k0, k1 = max(0, int(np.floor(zs.min()))), min(nz - 1, int(np.ceil(zs.max())))
            if i1 < i0 or k1 < k0 or not near[k0:k1 + 1, i0:i1 + 1].any(): continue
            gx, gz = np.meshgrid(np.arange(i0, i1 + 1), np.arange(k0, k1 + 1))
            ax, az, bx, bz, cx, cz = xs[0], zs[0], xs[1], zs[1], xs[2], zs[2]
            d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
            if abs(d) < 1e-9: continue
            l1 = ((bz - cz) * (gx - cx) + (cx - bx) * (gz - cz)) / d; l2 = ((cz - az) * (gx - cx) + (ax - cx) * (gz - cz)) / d; l3 = 1 - l1 - l2
            m = (l1 >= -0.05) & (l2 >= -0.05) & (l3 >= -0.05) & near[k0:k1 + 1, i0:i1 + 1]
            if not m.any(): continue
            y = l1 * t[0, 1] + l2 * t[1, 1] + l3 * t[2, 1]; dy = np.abs(y - Hn[k0:k1 + 1, i0:i1 + 1])
            m &= (dy < 12) & (dy < best[k0:k1 + 1, i0:i1 + 1])
            if m.any(): best[k0:k1 + 1, i0:i1 + 1][m] = dy[m]; G[k0:k1 + 1, i0:i1 + 1][m] = y[m]; ng += 1

have = np.isfinite(G); H2 = np.where(have, G, Hn)
diff = np.abs(H2 - Hn)[have]
grid[hoff:hoff + 2 * nx * nz] = np.clip(np.round((H2 - y0) * 100), -32767, 32767).astype('<i2').tobytes()
open(base + '.road.bin', 'wb').write(grid)
print('%s: ground for %d cells from %d triangles; moved more than 1 m: %d cells, more than 3 m: %d, largest %.1f m'
      % (os.path.basename(base), int(have.sum()), ng, int((diff > 1).sum()), int((diff > 3).sum()), diff.max() if len(diff) else 0))
