"""Split the flat, ground-level triangles out of a material into a new plain opaque one, in place.
   python3 tools/glb_flatsplit.py file.glb 'MATERIAL_REGEX' NEW_NAME '#rrggbb' road.bin
Only triangles lying within 1.5 m of the road map's height and 30 m of the road move (pit lanes, paved run-offs; not
flat bits up in the trees or on roofs).
The new pieces keep every attribute and the extras of the piece they came from (texture coordinates included: the app's
loader needs them, and the first Suzuka split left them out, so the whole model failed to load).
Suzuka: its pit lane and some ground were merged into the trees' material ("Merged_materials"), whose texture is
one tree with see-through gaps, so the pit lane was cut away and the green fill showed through as a lime strip.
Pieces stored as 16-bit steps (extras.q = corner x, y, z and step size) are read through q (until Dec 14 they weren't, so
such a piece was measured in raw steps and none of its flat triangles moved)."""
import json, re, struct, sys
import numpy as np

path, rx, name, hexc = sys.argv[1], re.compile(sys.argv[2]), sys.argv[3], sys.argv[4]
up = 0.9
g = open(sys.argv[5], 'rb').read(); gnx, gnz, gcm, _ = struct.unpack('<4i', g[:16]); gx0, gz0, gy0, _ = struct.unpack('<4f', g[16:32]); GC = gcm / 100
GH = np.frombuffer(g, np.int16, gnx * gnz, 32 + 2 * gnx * gnz).reshape(gnz, gnx) / 100 + gy0; GSD = np.frombuffer(g, np.int16, gnx * gnz, 32).reshape(gnz, gnx) / 10
b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
owner = {nd['mesh']: nd for nd in j['nodes'] if 'mesh' in nd}
binlen = struct.unpack('<I', b[20 + L:24 + L])[0]; BIN = bytearray(b[B0:B0 + binlen])
CT = {5125: np.uint32, 5123: np.uint16, 5121: np.uint8, 5126: np.float32, 5122: np.int16, 5120: np.int8}
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]; dt = CT[a['componentType']]
    x = np.frombuffer(bytes(BIN), dt, a['count'] * n, o); return x.reshape(-1, n) if n > 1 else x
c = [int(hexc[k:k + 2], 16) / 255 for k in (1, 3, 5)]
j['materials'].append({'name': name, 'pbrMetallicRoughness': {'baseColorFactor': c + [1], 'metallicFactor': 0, 'roughnessFactor': 0.95}, 'extras': {'draw': 'opaque', 'road': False}})
mid = len(j['materials']) - 1; moved = 0
for mi, mesh in enumerate(j['meshes']):
    add = []; nd = owner.get(mi, {}); S = np.array(nd.get('scale', [1, 1, 1])); T = np.array(nd.get('translation', [0, 0, 0]))
    for p in mesh['primitives']:
        if not rx.search(j['materials'][p.get('material', 0)].get('name', '')): continue
        P = acc(p['attributes']['POSITION']).astype(np.float64); I = acc(p['indices']).reshape(-1, 3).astype(np.uint32)
        nrm = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); ln = np.linalg.norm(nrm, axis=1) + 1e-12
        q = (p.get('extras') or {}).get('q'); W = P * q[3] + np.array(q[:3]) if q else P * S + T; cen = W[I].mean(1); gi = ((cen[:, 0] - gx0) / GC).astype(int); gk = ((cen[:, 2] - gz0) / GC).astype(int)
        inside = (gi >= 0) & (gk >= 0) & (gi < gnx) & (gk < gnz); gi = np.clip(gi, 0, gnx - 1); gk = np.clip(gk, 0, gnz - 1)
        flat = (np.abs(nrm[:, 1] / ln) >= up) & inside & (np.abs(cen[:, 1] - GH[gk, gi]) < 1.5) & (GSD[gk, gi] < 30)
        if not flat.any(): continue
        moved += int(flat.sum())
        for sel, target in [(~flat, p), (flat, None)]:
            data = I[sel].astype(np.uint32).ravel().tobytes()
            while len(BIN) % 4: BIN.append(0)
            j['bufferViews'].append({'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data), 'target': 34963}); BIN += data
            j['accessors'].append({'bufferView': len(j['bufferViews']) - 1, 'componentType': 5125, 'count': int(sel.sum()) * 3, 'type': 'SCALAR'})
            if target is p: p['indices'] = len(j['accessors']) - 1
            else: add.append({'attributes': dict(p['attributes']), 'extras': dict(p.get('extras') or {}), 'indices': len(j['accessors']) - 1, 'material': mid})
    mesh['primitives'] += add
while len(BIN) % 4: BIN.append(0)
j['buffers'][0]['byteLength'] = len(BIN)
js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
o = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(BIN), b'BIN\0') + BIN
struct.pack_into('<I', o, 8, len(o)); open(path, 'wb').write(o); print(path, 'flat triangles moved:', moved)
