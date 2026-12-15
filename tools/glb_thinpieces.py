"""Keep only a share of the separate pieces of some materials in a source .glb (before tools/circuit_model.py), so a
circuit with thousands of identical little pieces is light enough for a headset.
   python3 tools/glb_thinpieces.py src.glb out.glb 'regex=share;regex=share'
A piece is a joined-up bit of one material (a hedge card, a fence post); every piece is kept or left out whole, picked
by its position (the same every run). Nürburgring (Dec 15 2026): 284,000 hedge cards and 13,000 wooden posts, half of
each kept. They can't be simplified instead: each card is already just two triangles."""
import json, re, struct, sys, zlib
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
src, dst = sys.argv[1], sys.argv[2]
rules = [(re.compile(r.rsplit('=', 1)[0]), float(r.rsplit('=', 1)[1])) for r in sys.argv[3].split(';') if r]
b = open(src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
BIN = bytearray(b[B0:B0 + struct.unpack('<I', b[20 + L:24 + L])[0]])
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    dt = CT[a['componentType']]; isz = np.dtype(dt).itemsize; st = bv.get('byteStride'); o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    if st and st != n * isz:
        raw = np.frombuffer(bytes(BIN), np.uint8, st * (a['count'] - 1) + n * isz, o)
        return np.lib.stride_tricks.as_strided(raw, (a['count'], n * isz), (st, 1)).copy().view(dt).reshape(-1, n)
    x = np.frombuffer(bytes(BIN), dt, a['count'] * n, o); return x.reshape(-1, n) if n > 1 else x
tot = {}
for m in j['meshes']:
    for p in m['primitives']:
        nm = j['materials'][p['material']].get('name', ''); share = next((s for r, s in rules if r.search(nm)), None)
        if share is None or 'indices' not in p: continue
        P = acc(p['attributes']['POSITION']); I = acc(p['indices']).reshape(-1, 3).astype(np.int64)
        key = np.round(P / 0.001).astype(np.int64); _, w = np.unique(key, axis=0, return_inverse=True); w = w.ravel(); W = w[I]; n = w.max() + 1
        e = np.concatenate([W[:, [0, 1]], W[:, [1, 2]]]); _, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)), directed=False)
        tl = lab[W[:, 0]]
        # each piece's pick: from its first corner's position, so the choice doesn't depend on the file's order
        first = np.zeros(lab.max() + 1, np.int64); first[tl[::-1]] = I[::-1, 0]
        h = np.array([zlib.crc32(np.round(P[v] * 100).astype(np.int64).tobytes()) for v in first]) / 2 ** 32
        keep = h[tl] < share
        ia = j['accessors'][p['indices']]; data = I[keep].astype(CT[ia['componentType']]).ravel().tobytes()
        while len(BIN) % 4: BIN.append(0)
        j['bufferViews'].append({'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data), 'target': 34963}); BIN.extend(data)
        j['accessors'].append({'bufferView': len(j['bufferViews']) - 1, 'componentType': ia['componentType'], 'count': int(keep.sum()) * 3, 'type': 'SCALAR'})
        p['indices'] = len(j['accessors']) - 1
        t = tot.setdefault(nm, [0, 0]); t[0] += len(I); t[1] += int(keep.sum())
for nm, (a_, k_) in tot.items(): print('%s: kept %d of %d triangles' % (nm, k_, a_))
while len(BIN) % 4: BIN.append(0)
j['buffers'][0]['byteLength'] = len(BIN)
js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
o = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(BIN), b'BIN\0') + BIN
struct.pack_into('<I', o, 8, len(o)); open(dst, 'wb').write(o)
