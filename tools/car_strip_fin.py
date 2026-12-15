"""Take the wheel-arch fins off the F1 car model, in place (both car.glb and car_mini.glb).
   python3 tools/car_strip_fin.py public/models/f1/car.glb
Each front wheel's inner brake-duct piece (one joined-up 'carbon' piece on the inner side of the wheel that rises over
the top of the tyre) is a disc against the wheel with a fin that leaves it at the top and wraps over the tyre. The fin
(every triangle of that piece whose centre is more than 0.275 m from the wheel's centre, seen side on) is removed; the
disc stays. Dec 15: asked for, and with the wheels rolling the fin was spinning with them."""
import json, struct, sys
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
path = sys.argv[1]
b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
BIN = bytearray(b[B0:B0 + struct.unpack('<I', b[20 + L:24 + L])[0]])
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0); n = {'SCALAR': 1, 'VEC3': 3}[a['type']]
    x = np.frombuffer(bytes(BIN), CT[a['componentType']], a['count'] * n, o); return x.reshape(-1, n) if n > 1 else x
mesh = lambda nm: [m for m in j['meshes'] if m['name'] == nm][0]['primitives'][0]
Pt = acc(mesh('tyre')['attributes']['POSITION'])
cp = mesh('carbon'); P = acc(cp['attributes']['POSITION']); I = acc(cp['indices']).reshape(-1, 3).astype(np.int64)
key = np.round(P / 0.001).astype(np.int64); _, w = np.unique(key, axis=0, return_inverse=True); w = w.ravel(); W = w[I]; n = w.max() + 1
e = np.concatenate([W[:, [0, 1]], W[:, [1, 2]]]); _, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)), directed=False); tl = lab[W[:, 0]]
T = P[I]; drop = np.zeros(len(I), bool)
for sx in (1, -1):
    s = (Pt[:, 2] > 0) & (Pt[:, 0] * sx > 0); ty = Pt[s]
    cy, cz = (ty[:, 1].min() + ty[:, 1].max()) / 2, (ty[:, 2].min() + ty[:, 2].max()) / 2; top = ty[:, 1].max(); xin = np.abs(ty[:, 0]).min()
    found = None
    for c in np.unique(tl):
        q = T[tl == c].reshape(-1, 3)
        if (q[:, 0] * sx).min() > xin - 0.12 and (q[:, 0] * sx).max() < xin + 0.2 and q[:, 2].min() > cz - 0.4 and q[:, 2].max() < cz + 0.4 and q[:, 1].max() > top - 0.02:
            if found is None or (tl == c).sum() > (tl == found).sum(): found = c
    if found is None: print('no fin found on side', sx); continue
    c3 = T.mean(1); fin = (tl == found) & (np.hypot(c3[:, 1] - cy, c3[:, 2] - cz) > 0.275)
    drop |= fin; print('side', sx, 'piece', found, (tl == found).sum(), 'triangles; fin', int(fin.sum()))
keep = I[~drop]; ia = j['accessors'][cp['indices']]
while len(BIN) % 4: BIN.append(0)
dt = CT[ia['componentType']]; data = keep.astype(dt).ravel().tobytes()
j['bufferViews'].append({'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data), 'target': 34963}); BIN.extend(data)
j['accessors'].append({'bufferView': len(j['bufferViews']) - 1, 'componentType': ia['componentType'], 'count': int(keep.size), 'type': 'SCALAR'}); cp['indices'] = len(j['accessors']) - 1
# drop the old index list (nothing else uses it) so the file doesn't carry it
old = ia['bufferView']; used = {a['bufferView'] for k, a in enumerate(j['accessors']) if k != j['accessors'].index(ia)}
if old not in used:
    v = j['bufferViews'][old]; o, ln = v['byteOffset'], v['byteLength']; del BIN[o:o + ln]
    for vv in j['bufferViews']:
        if vv.get('byteOffset', 0) > o: vv['byteOffset'] -= ln
    v['byteLength'] = 0; v['byteOffset'] = 0
    while len(BIN) % 4: BIN.append(0)
j['buffers'][0]['byteLength'] = len(BIN)
js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
o = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(BIN), b'BIN\0') + BIN
struct.pack_into('<I', o, 8, len(o)); open(path, 'wb').write(o); print(path, len(o), 'bytes')
