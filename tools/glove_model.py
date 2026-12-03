# Your own gloves in VR, from the gloves of "Race Car Driver - Low Poly" (tomkart, Sketchfab, CC BY 4.0).
#  - The same glove texture as the avatars (logos painted out, turned to greys so your team colour tints it).
#  - Each glove is laid out in the hand's own frame, with the knuckles (the middle of the knuckle joints) at the
#    origin: +x across the knuckles towards the thumb, +y out of the back of the hand, +z from the wrist to the
#    knuckles. The app lines this frame up with your hand's joints.
#  - "gloveL/R": the whole glove, a closed fist, for when you hold a controller.
#  - "bodyL/R": just the gauntlet (everything more than CUFF behind the knuckles), for hand tracking, where the app
#    draws a hand and fingers that follow yours inside it.
# usage: python3 tools/glove_model.py race_car_driver_-_low_poly.glb public/models/driver/gloves.glb
import json, struct, sys, io, os
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import glove_tex

src, dst = sys.argv[1], sys.argv[2]; HEIGHT = 1.8; CUFF = -0.075
b = open(src, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a['componentType']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    st = bv.get('byteStride'); off = bv.get('byteOffset', 0) + a.get('byteOffset', 0); isz = np.dtype(dt).itemsize
    if st and st != n * isz:
        raw = np.frombuffer(B, np.uint8, st * a['count'], off).reshape(a['count'], st)[:, :n * isz]; return np.frombuffer(raw.tobytes(), dt).reshape(-1, n)
    return np.frombuffer(B, dt, a['count'] * n, off).reshape(-1, n)
def node_mat(n):
    if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
    M = np.eye(4)
    if 'scale' in n: M = np.diag(list(n['scale']) + [1]) @ M
    if 'rotation' in n:
        x, y, z, w = n['rotation']; R = np.eye(4)
        R[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
        M = R @ M
    if 'translation' in n: T = np.eye(4); T[:3, 3] = n['translation']; M = T @ M
    return M
parts = []
def walk(ni, M, name):
    n = j['nodes'][ni]; W = M @ node_mat(n); nm = n.get('name') or ''
    if not nm.startswith('Object'): name = nm
    if 'mesh' in n:
        for p in j['meshes'][n['mesh']]['primitives']:
            m = j['materials'][p['material']]['name']
            P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
            N = acc(p['attributes']['NORMAL']).astype(float) @ W[:3, :3].T; N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
            parts.append(dict(name=name, mat=m, P=P, N=N, UV=acc(p['attributes']['TEXCOORD_0']).astype(float), I=acc(p['indices']).reshape(-1, 3).astype(np.int64),
                              tex=j['materials'][p['material']]['pbrMetallicRoughness']['baseColorTexture']['index']))
    for c in n.get('children', []): walk(c, W, name)
for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4), '')
allP = np.vstack([p['P'] for p in parts]); lo, hi = allP.min(0), allP.max(0); S = HEIGHT / (hi[1] - lo[1])
def to_app(P): Q = (P - np.array([(lo[0] + hi[0]) / 2, lo[1], 0])) * S; return np.c_[-Q[:, 0], Q[:, 1], -Q[:, 2]]
for p in parts: p['P'] = to_app(p['P']); p['N'] = np.c_[-p['N'][:, 0], p['N'][:, 1], -p['N'][:, 2]]
def ends(P):
    c = P.mean(0); _, _, V = np.linalg.svd(P - c); ax = V[0]
    if ax[1] < 0: ax = -ax
    t = (P - c) @ ax; k = max(3, len(P) // 7); o = np.argsort(t); return P[o[-k:]].mean(0), P[o[:k]].mean(0)
def part(name): return np.vstack([p['P'] for p in parts if p['name'] == name])
FORE = {'R': 'DRIVER:polymsh_extracted4_9', 'L': 'DRIVER:polymsh_extracted_6'}
out = {}
for p in [p for p in parts if p['mat'] == 'RT_Gloves']:
    k = 'R' if p['P'][:, 0].mean() > 0 else 'L'; sx = 1 if k == 'R' else -1
    _, wr1 = ends(part(FORE[k])); wr2, tip = ends(p['P']); wr = (wr1 + wr2) / 2
    a = tip - wr; a /= np.linalg.norm(a)
    n = np.array([sx, 0, 0], float); n -= (n @ a) * a; n /= np.linalg.norm(n)
    bx = np.cross(n, a)
    if k == 'L': bx = -bx # thumb side is +x for both gloves
    P = p['P']; t = (P - wr) @ a; s = (P - wr) @ n
    low = t > np.percentile(t, 70); back = low & (s > np.percentile(s[low], 80))
    K = P[back].mean(0) - n * 0.012 # the knuckle joints sit a finger's half-thickness under the back of the glove
    R = np.stack([bx, n, a]) # rows: canonical x, y, z
    Q = (P - K) @ R.T; NQ = p['N'] @ R.T
    if k == 'L': # a mirrored frame turns the triangles inside out: flip their winding back
        I = p['I'][:, ::-1].copy()
    else: I = p['I']
    near = np.abs(Q[:, 2]) < 0.02; width = float(Q[near, 0].max() - Q[near, 0].min())
    wristQ = (wr - K) @ R.T
    tri = Q[I]
    body = tri[:, :, 2].max(1) < CUFF # the gauntlet only: the curled fingers and palm of a fist can't follow an open hand
    out[k] = dict(P=Q, N=NQ, UV=p['UV'], I=I, body=body, width=width, wrist=wristQ, tex=p['tex'])
    print(k, 'knuckle width', round(width, 3), 'wrist', np.round(wristQ, 3), 'tris', len(I), 'body tris', int(body.sum()))
if __name__ == '__main__' and os.environ.get('GLOVE_DEBUG'):
    import pickle; pickle.dump(out, open('/tmp/gl/canon.pkl', 'wb')); sys.exit()

# the texture: logos painted out, then brightness only (as the avatars), so the team colour tints it
def image(ti):
    s = j['textures'][ti]['source']; bv = j['bufferViews'][j['images'][s]['bufferView']]; o = bv.get('byteOffset', 0)
    return Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB')
def light(im):
    a = np.asarray(im, np.float32) / 255; v = a.max(2); v = np.clip(v / max(np.percentile(v, 98), 0.05), 0, 1)
    return Image.fromarray((np.stack([v, v, v], 2) * 255).astype(np.uint8))
tex = light(glove_tex.clean(image(out['R']['tex']))).resize((512, 256), Image.LANCZOS)

bin_ = bytearray(); views = []; accs = []
def put(data, target=None):
    while len(bin_) % 4: bin_.append(0)
    v = {'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data)}
    if target: v['target'] = target
    views.append(v); bin_.extend(data); return len(views) - 1
def acc_put(arr, ctype, typ, minmax=False, target=34962):
    a = {'bufferView': put(arr.tobytes(), target), 'componentType': ctype, 'count': len(arr), 'type': typ}
    if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
    accs.append(a); return len(accs) - 1
bio = io.BytesIO(); tex.save(bio, 'JPEG', quality=88); img_view = put(bio.getvalue())
meshes = []; nodes = []; extras = {}
for k in 'LR':
    g = out[k]
    for nm, sel in (('glove', np.ones(len(g['I']), bool)), ('body', g['body'])):
        I = g['I'][sel]; used = np.unique(I); remap = -np.ones(len(g['P']), np.int64); remap[used] = np.arange(len(used))
        attrs = {'POSITION': acc_put(g['P'][used].astype(np.float32), 5126, 'VEC3', minmax=True), 'NORMAL': acc_put(g['N'][used].astype(np.float32), 5126, 'VEC3'),
                 'TEXCOORD_0': acc_put(g['UV'][used].astype(np.float32), 5126, 'VEC2')}
        meshes.append({'name': nm + k, 'primitives': [{'attributes': attrs, 'indices': acc_put(remap[I].reshape(-1).astype(np.uint16), 5123, 'SCALAR', target=34963), 'material': 0}]})
        nodes.append({'name': nm + k, 'mesh': len(meshes) - 1})
    extras[k] = {'width': round(g['width'], 4), 'wrist': [round(float(x), 4) for x in g['wrist']]}
while len(bin_) % 4: bin_.append(0)
gj = {'asset': {'version': '2.0', 'generator': 'kerbside tools/glove_model.py', 'extras': extras}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes,
      'meshes': meshes, 'materials': [{'name': 'glove', 'doubleSided': True, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': 0.7}}],
      'textures': [{'source': 0}], 'images': [{'bufferView': img_view, 'mimeType': 'image/jpeg'}], 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
js = json.dumps(gj, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))
print('written', dst, len(bin_) // 1024, 'KB')
