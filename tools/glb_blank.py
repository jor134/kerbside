#!/usr/bin/env python3
# Takes pieces out of a finished circuit model (the .glb parts the app loads) without rebuilding it from the upload:
# every triangle of the named materials centred within r metres (across) of a point, and above ymin, is collapsed to
# nothing in place (its three corners made the same vertex), so file sizes and everything else stay as they are.
#   python3 tools/glb_blank.py public/models/circuits/silverstone 'x,z,r,regex[,ymin];...'
import sys, os, re, json, struct, numpy as np

base, spec = sys.argv[1], sys.argv[2]
cuts = []
for s in [x for x in spec.split(';') if x]:
    f = s.split(','); cuts.append((float(f[0]), float(f[1]), float(f[2]), re.compile(f[3]), float(f[4]) if len(f) > 4 else -1e9))
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16}
for path in [base + '.glb'] + [base + '.%d.glb' % k for k in range(2, 20) if os.path.exists(base + '.%d.glb' % k)]:
    d = bytearray(open(path, 'rb').read()); jl = struct.unpack_from('<I', d, 12)[0]; j = json.loads(d[20:20 + jl]); bin0 = 20 + jl + 8
    def view(i):
        x = j['accessors'][i]; bv = j['bufferViews'][x['bufferView']]; n = {'SCALAR': 1, 'VEC3': 3}[x['type']]
        return bin0 + bv.get('byteOffset', 0) + x.get('byteOffset', 0), CT[x['componentType']], x['count'] * n, n
    hit = 0
    for n in j['nodes']:
        for p in j['meshes'][n['mesh']]['primitives']:
            nm = j['materials'][p['material']]['name']
            mine = [c for c in cuts if c[3].search(nm)]
            if not mine: continue
            o, t, cnt, k = view(p['attributes']['POSITION']); P = np.frombuffer(bytes(d[o:o + cnt * np.dtype(t).itemsize]), t).reshape(-1, 3).astype(float)
            q = (p.get('extras') or {}).get('q')
            if q: P = P * q[3] + np.array(q[:3])
            oi, ti, ci, _ = view(p['indices']); I = np.frombuffer(bytes(d[oi:oi + ci * np.dtype(ti).itemsize]), ti).reshape(-1, 3).copy()
            c = P[I].mean(1); kill = np.zeros(len(I), bool)
            for cx, cz, r, _, ymin in mine: kill |= (np.hypot(c[:, 0] - cx, c[:, 2] - cz) < r) & (c[:, 1] > ymin)
            if kill.any():
                I[kill] = I[kill][:, :1]; d[oi:oi + ci * np.dtype(ti).itemsize] = I.astype(ti).tobytes(); hit += int(kill.sum())
                print('%s: %d triangles of %s gone' % (os.path.basename(path), int(kill.sum()), nm))
    if hit: open(path, 'wb').write(d)
