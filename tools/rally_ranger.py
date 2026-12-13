"""The rally car: "Ford Racing Ranger Dakar" by amogusstrikesback2 (Sketchfab, CC BY 4.0), prepared for rally_vehicle.py:
its steering wheel (rim, spokes and hub) taken out, the maker's badges painted out, since the game puts the shared rally wheel (wheel.glb) on its
column, and its road wheels' rims and tyres given materials of their own so rally_vehicle.py can split them into
four spinning, steering wheels (the spare's tyre and the brake calipers keep the body's).
  python3 tools/rally_ranger.py ford_racing_ranger_dakar.glb     (writes public/models/desert/car.glb and car.lod.glb)"""
import json, struct, sys, subprocess
import numpy as np
SRC = sys.argv[1]; OUT = 'public/models/desert/'
b = bytearray(open(SRC, 'rb').read()); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
def mat(nd):
    T = np.eye(4); t = nd.get('translation', [0, 0, 0]); r = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1]); x, y, z, w = r
    if 'matrix' in nd: return np.array(nd['matrix']).reshape(4, 4).T
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    T[:3, :3] = R * np.array(s); T[:3, 3] = t; return T
W = {}
def walk(i, P):
    M = P @ mat(j['nodes'][i]); W[i] = M
    for c in j['nodes'][i].get('children', []): walk(c, M)
for r in j['scenes'][0]['nodes']: walk(r, np.eye(4))
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}
# road wheels: their rims and tyres on materials of their own
nm = {m['name']: i for i, m in enumerate(j['materials'])}
for src, new in [('Material.002', 'wheelrim'), ('Material.005', 'wheeltyre')]:
    j['materials'].append(dict(j['materials'][nm[src]], name=new)); nm[new] = len(j['materials']) - 1
for i, n in enumerate(j['nodes']):
    if 'mesh' in n and n['name'].startswith('Wheel'):
        for p in j['meshes'][n['mesh']]['primitives']: p['material'] = nm['wheelrim' if 'details' in n['name'] else 'wheeltyre']
# the steering wheel: in the cab's details, the disc round its hub (centre 0.46, 1.53, 0.2 m; tilted back), not its column
for i, n in enumerate(j['nodes']):
    if 'mesh' not in n or not n['name'].startswith('chassis_pivot_details'): continue
    p = j['meshes'][n['mesh']]['primitives'][0]; a = j['accessors'][p['attributes']['POSITION']]; bv = j['bufferViews'][a['bufferView']]
    P = np.frombuffer(bytes(b[B0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0):]), np.float32, a['count'] * 3).reshape(-1, 3)
    P = (np.c_[P, np.ones(len(P))] @ W[i].T)[:, :3]
    ia = j['accessors'][p['indices']]; iv = j['bufferViews'][ia['bufferView']]; dt = CT[ia['componentType']]; off = B0 + iv.get('byteOffset', 0) + ia.get('byteOffset', 0)
    I = np.frombuffer(bytes(b[off:off + ia['count'] * np.dtype(dt).itemsize]), dt).reshape(-1, 3).copy(); C = P[I].mean(1)
    c0 = np.array([0.465, 1.53, 0.2]); near = np.linalg.norm(C - c0, axis=1) < 0.24; ctr = C[near].mean(0)
    nrm = np.linalg.svd(C[near] - ctr)[2][2]; d = np.abs((C - ctr) @ nrm); rr = np.linalg.norm((C - ctr) - np.outer((C - ctr) @ nrm, nrm), axis=1)
    kill = (d < 0.045) & (rr < 0.2); I[kill] = I[kill][:, :1]; b[off:off + I.nbytes] = I.tobytes()
    print('steering wheel: %d triangles out' % kill.sum())
# a stray headlight glow a metre out in front of the bumper (it stretched the car's size, and so its centring)
for i, n in enumerate(j['nodes']):
    if 'mesh' not in n or not n['name'].startswith('lights_'): continue
    p = j['meshes'][n['mesh']]['primitives'][0]; a = j['accessors'][p['attributes']['POSITION']]; bv = j['bufferViews'][a['bufferView']]
    P = np.frombuffer(bytes(b[B0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0):]), np.float32, a['count'] * 3).reshape(-1, 3)
    P = (np.c_[P, np.ones(len(P))] @ W[i].T)[:, :3]
    ia = j['accessors'][p['indices']]; iv = j['bufferViews'][ia['bufferView']]; dt = CT[ia['componentType']]; off = B0 + iv.get('byteOffset', 0) + ia.get('byteOffset', 0)
    I = np.frombuffer(bytes(b[off:off + ia['count'] * np.dtype(dt).itemsize]), dt).reshape(-1, 3).copy(); far = P[I][:, :, 2].max(1) > 2.65
    if not far.any(): continue
    I[far] = I[far][:, :1]; b[off:off + I.nbytes] = I.tobytes(); print('%s: %d stray glow triangles out' % (n['name'], far.sum()))
    Pl = np.frombuffer(bytes(b[B0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0):]), np.float32, a['count'] * 3).reshape(-1, 3).copy()
    Pl[P[:, 2] > 2.65] = Pl[I[~far][0, 0]] # its corners too (the size is measured from every point), onto the light itself
    po = B0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0); b[po:po + Pl.nbytes] = Pl.tobytes()
js = json.dumps(j).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
rest = bytes(b[20 + L:]); out = bytearray(b[:12]) + struct.pack('<I4s', len(js), b'JSON') + js + rest
struct.pack_into('<I', out, 8, len(out)); open('/tmp/ranger_prep.glb', 'wb').write(out)
# the maker's badges painted out: the oval on the tailgate panel (a plain silver plate now), the small ones on the doors
PAINT = '5:fill:800,614,921,663:#c2c2c4;5:bright:500,176,560,204:120:#0062dd;5:bright:500,706,560,736:120:#0062dd'
for dst, tris in [('car.glb', 0), ('car.lod.glb', 15000)]:
    subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', '/tmp/ranger_prep.glb', OUT + dst, '--scale', '1', '--tris', str(tris), '--maxtex', '1024' if not tris else '512',
                    '--wheels', '^wheel(rim|tyre)$:4:1.2', '--paint', PAINT, '--credit', '"Ford Racing Ranger Dakar" by amogusstrikesback2 (Sketchfab), CC BY 4.0'], check=True)
