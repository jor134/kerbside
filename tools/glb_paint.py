"""Paint a circuit's kerbs and road markings, in place, out of one untextured material.
   python3 tools/glb_paint.py file.glb 'MATERIAL_REGEX' road.bin line.json [kerbmax=M] [kerbout=M]
   Singapore: defaults. Monaco: kerbmax=1.6 kerbout=1 (its pavements and run-offs come right up to the road)
Singapore: its kerbs, edge lines, lane lines and grid boxes are all in "Merged_materials", which has no texture and no
vertex colours in the original download (checked Dec 14: the Sketchfab file itself holds none), so they all came out
one flat grey. Each triangle of that material lying on the road (within 0.5 m of the road map's height, no further
than 4 m outside its edge, facing up) is sorted by its own width across (its height over its longest side):
  - under 0.2 m: painted line -> plain white
  - 0.2 m to kerbmax across, from 2.5 m inside the road's edge to kerbout past it: kerb -> red and white blocks, 1 m each,
    counted along the lap (wider pieces there are painted boxes)
  - wider, well inside the road: grid boxes, stop lines -> plain white
  - wider, at the edge (pavement, run-off): left as they were
Everything else (barriers, furniture, signs) is left exactly as it was. Nothing is removed: the triangles move into
two new pieces that keep the original corners (the kerb piece gets its own texture coordinates)."""
import json, re, struct, sys, zlib
import numpy as np
from scipy.spatial import cKDTree

opt = dict(a.split('=') for a in sys.argv[5:]); KMAX = float(opt.get('kerbmax', 99)); KOUT = float(opt.get('kerbout', 4))  # widest kerb (m); furthest past the road's edge (m)
path, rx = sys.argv[1], re.compile(sys.argv[2])
g = open(sys.argv[3], 'rb').read(); gnx, gnz, gcm, _ = struct.unpack('<4i', g[:16]); gx0, gz0, gy0, _ = struct.unpack('<4f', g[16:32]); GC = gcm / 100
GH = np.frombuffer(g, np.int16, gnx * gnz, 32 + 2 * gnx * gnz).reshape(gnz, gnx) / 100 + gy0; GSD = np.frombuffer(g, np.int16, gnx * gnz, 32).reshape(gnz, gnx) / 10
def samp(A, x, z):
    fx = np.clip((x - gx0) / GC - 0.5, 0, gnx - 1.001); fz = np.clip((z - gz0) / GC - 0.5, 0, gnz - 1.001); i = fx.astype(int); k = fz.astype(int); a = fx - i; b = fz - k
    return A[k, i] * (1 - a) * (1 - b) + A[k, i + 1] * a * (1 - b) + A[k + 1, i] * (1 - a) * b + A[k + 1, i + 1] * a * b
ln = np.array(json.load(open(sys.argv[4]))['pts'], float).reshape(-1, 2); ln = np.vstack([ln, ln[:1]])
seg = np.linalg.norm(np.diff(ln, axis=0), axis=1); fine = []; fs = []; s0 = 0
for k in range(len(seg)):
    n = max(1, int(seg[k] / 0.25))
    for t in range(n): fine.append(ln[k] + (ln[k + 1] - ln[k]) * t / n); fs.append(s0 + seg[k] * t / n)
    s0 += seg[k]
tree = cKDTree(np.array(fine)); fs = np.array(fs)

b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
binlen = struct.unpack('<I', b[20 + L:24 + L])[0]; BIN = bytearray(b[B0:B0 + binlen])
CT = {5125: np.uint32, 5123: np.uint16, 5121: np.uint8, 5126: np.float32, 5122: np.int16, 5120: np.int8}
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]; dt = CT[a['componentType']]
    x = np.frombuffer(bytes(BIN), dt, a['count'] * n, o); return x.reshape(-1, n) if n > 1 else x
def put(data, target=None):
    while len(BIN) % 4: BIN.append(0)
    bv = {'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data)}
    if target: bv['target'] = target
    j['bufferViews'].append(bv); BIN.extend(data); return len(j['bufferViews']) - 1
def sub_attrs(p, vs):
    """POSITION and NORMAL of just the corners vs, as new accessors"""
    at = {}
    for nm in ('POSITION', 'NORMAL'):
        src = j['accessors'][p['attributes'][nm]]; arr_ = np.ascontiguousarray(acc(p['attributes'][nm])[vs])
        na = {k: v for k, v in src.items() if k not in ('bufferView', 'byteOffset', 'count', 'min', 'max')}
        na.update(bufferView=put(arr_.tobytes(), 34962), count=len(vs))
        if nm == 'POSITION': na.update(min=arr_.min(0).tolist(), max=arr_.max(0).tolist())
        j['accessors'].append(na); at[nm] = len(j['accessors']) - 1
    return at
def png(rgb):
    h, w, _ = rgb.shape; raw = b''.join(b'\0' + rgb[y].tobytes() for y in range(h))
    ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw, 9)) + ch(b'IEND', b'')

# kerb texture: one red block and one white block across u (0..1 = 2 m of kerb)
K = np.zeros((8, 64, 3), np.uint8); K[:, :32] = (200, 24, 28); K[:, 32:] = (236, 236, 232)
j.setdefault('images', []).append({'bufferView': put(png(K)), 'mimeType': 'image/png'})
j.setdefault('textures', []).append({'source': len(j['images']) - 1, **({'sampler': 0} if j.get('samplers') else {})})
j['materials'].append({'name': 'Kerbs', 'pbrMetallicRoughness': {'baseColorTexture': {'index': len(j['textures']) - 1}, 'metallicFactor': 0, 'roughnessFactor': 0.9}, 'extras': {'draw': 'opaque', 'road': False}})
kmat = len(j['materials']) - 1
j['materials'].append({'name': 'Road paint', 'pbrMetallicRoughness': {'baseColorFactor': [0.93, 0.93, 0.91, 1], 'metallicFactor': 0, 'roughnessFactor': 0.9}, 'extras': {'draw': 'opaque', 'road': False}})
wmat = len(j['materials']) - 1
nk = nw = 0
for mesh in j['meshes']:
    add = []
    for p in mesh['primitives']:
        if p.get('material') in (kmat, wmat) or not rx.search(j['materials'][p.get('material', 0)].get('name', '')): continue
        q = (p.get('extras') or {}).get('q'); P = acc(p['attributes']['POSITION']).astype(np.float64)
        if q: P = P * q[3] + np.array(q[:3])
        I = acc(p['indices']).reshape(-1, 3).astype(np.uint32); T = P[I]
        c = T.mean(1); dh = c[:, 1] - samp(GH, c[:, 0], c[:, 2]); sd = samp(GSD, c[:, 0], c[:, 2])
        nr = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); up = np.abs(nr[:, 1]) / (np.linalg.norm(nr, axis=1) + 1e-12)
        xz = T[:, :, [0, 2]]; e = np.stack([np.linalg.norm(xz[:, (k + 1) % 3] - xz[:, k], axis=1) for k in range(3)], 1)
        alt = np.abs(nr[:, 1]) / (e.max(1) + 1e-9)
        on = (np.abs(dh) < 0.5) & (sd < 4) & (up > 0.6)
        kerb = on & (alt >= 0.2) & (alt < KMAX) & (sd > -2.5) & (sd < KOUT); white = on & ~kerb & ((alt < 0.2) | (sd <= -2.5)); on = kerb | white  # wide pieces at the edge (pavement, run-off) stay as they were  # kerbs: 0.2-1.6 m across, at the edge
        if not on.any(): continue
        nk += int(kerb.sum()); nw += int(white.sum())
        rest = ~on; ict = j['accessors'][p['indices']]['componentType']; idt = CT[ict]  # same index size as before (16-bit mostly)
        p['indices'] = len(j['accessors'])
        j['accessors'].append({'bufferView': put(I[rest].astype(idt).ravel().tobytes(), 34963), 'componentType': ict, 'count': int(rest.sum()) * 3, 'type': 'SCALAR'})
        ex = {'q': q} if q else {}
        if white.any():
            # its own copy of just the corners it uses, like the kerbs (sharing the whole piece's corners kept them all in the
            # file once a later step, such as Monaco's facades, copied the rest out)
            vw, Iw_ = np.unique(I[white], return_inverse=True); Iw_ = Iw_.reshape(-1).astype(np.uint16 if len(vw) < 65536 else np.uint32)
            at = sub_attrs(p, vw)
            j['accessors'].append({'bufferView': put(Iw_.tobytes(), 34963), 'componentType': 5123 if Iw_.dtype == np.uint16 else 5125, 'count': len(Iw_), 'type': 'SCALAR'})
            add.append({'attributes': at, 'extras': ex, 'indices': len(j['accessors']) - 1, 'material': wmat})
        if kerb.any():
            # its own copy of just the corners it uses (a coordinate for every corner of the whole piece added ~5 MB)
            vk, Ik = np.unique(I[kerb], return_inverse=True); Ik = Ik.reshape(-1).astype(np.uint16 if len(vk) < 65536 else np.uint32)
            _, nn = tree.query(P[vk][:, [0, 2]]); uv = np.stack([fs[nn] / 2.0, np.full(len(vk), 0.5)], 1).astype(np.float32)
            at = sub_attrs(p, vk)
            j['accessors'].append({'bufferView': put(uv.tobytes(), 34962), 'componentType': 5126, 'count': len(vk), 'type': 'VEC2'}); at['TEXCOORD_0'] = len(j['accessors']) - 1
            j['accessors'].append({'bufferView': put(Ik.tobytes(), 34963), 'componentType': 5123 if Ik.dtype == np.uint16 else 5125, 'count': len(Ik), 'type': 'SCALAR'})
            add.append({'attributes': at, 'extras': ex, 'indices': len(j['accessors']) - 1, 'material': kmat})
    mesh['primitives'] += add

# drop the data nothing points at any more (the old index lists), so the file doesn't carry them
ua = sorted({a for me in j['meshes'] for pr in me['primitives'] for a in list(pr['attributes'].values()) + [pr['indices']]})
amap = {o: n for n, o in enumerate(ua)}; j['accessors'] = [j['accessors'][o] for o in ua]
for me in j['meshes']:
    for pr in me['primitives']: pr['attributes'] = {k: amap[v] for k, v in pr['attributes'].items()}; pr['indices'] = amap[pr['indices']]
used = {a['bufferView'] for a in j['accessors'] if 'bufferView' in a} | {im['bufferView'] for im in j.get('images', []) if 'bufferView' in im}
NB = bytearray(); remap = {}
for k in sorted(used):
    bv = j['bufferViews'][k]; o = bv.get('byteOffset', 0)
    while len(NB) % 4: NB.append(0)
    d = BIN[o:o + bv['byteLength']]; bv['byteOffset'] = len(NB); NB.extend(d); remap[k] = len(remap)
j['bufferViews'] = [j['bufferViews'][k] for k in sorted(used)]
for a in j['accessors']:
    if 'bufferView' in a: a['bufferView'] = remap[a['bufferView']]
for im in j.get('images', []):
    if 'bufferView' in im: im['bufferView'] = remap[im['bufferView']]
BIN = NB
while len(BIN) % 4: BIN.append(0)
j['buffers'][0]['byteLength'] = len(BIN)
js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
o = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(BIN), b'BIN\0') + BIN
struct.pack_into('<I', o, 8, len(o)); open(path, 'wb').write(o); print(path, 'kerb triangles:', nk, 'white paint:', nw, 'bytes:', len(o))
