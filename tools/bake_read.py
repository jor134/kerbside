# Reads a circuit's model files the way the app does (index.html readCircuitGLB): every piece's corners in metres, normals,
# texture coordinates, triangles, material and texture. Used by bake_light.py.
import json, struct, io, os
import numpy as np
from PIL import Image
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}
def read_glb(path):
    b = open(path, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); B = 20 + n + 8
    def rd(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]
        r = np.frombuffer(b, CT[a['componentType']], a['count'] * k, B + v.get('byteOffset', 0) + a.get('byteOffset', 0)); return r.reshape(-1, k) if k > 1 else r
    def half(u):
        return np.frombuffer(u.astype(np.uint16).tobytes(), np.float16).reshape(u.shape).astype(np.float32)
    imgs = []
    for im in j.get('images', []):
        v = j['bufferViews'][im['bufferView']]; o = B + v.get('byteOffset', 0); imgs.append(Image.open(io.BytesIO(b[o:o + v['byteLength']])))
    mats = []
    for m in j['materials']:
        p = m.get('pbrMetallicRoughness', {}); t = p.get('baseColorTexture')
        mats.append(dict(name=m.get('name', ''), draw=(m.get('extras') or {}).get('draw'), img=imgs[t['index']] if t else None, col=p.get('baseColorFactor', [1, 1, 1, 1])))
    prims = []
    for nd in j['nodes']:
        for p in j['meshes'][nd['mesh']]['primitives']:
            ex = p.get('extras') or {}; P = rd(p['attributes']['POSITION']).astype(np.float32)
            if ex.get('q'): P = P * ex['q'][3] + np.array(ex['q'][:3], np.float32)
            N = np.maximum(rd(p['attributes']['NORMAL']).astype(np.float32) / 127, -1); uv = None
            if 'TEXCOORD_0' in p['attributes']:
                uv = rd(p['attributes']['TEXCOORD_0'])
                if ex.get('uvq'): q = ex['uvq']; uv = uv.astype(np.float32) * q[2:] + q[:2]
                elif ex.get('uvHalf'): uv = half(uv)
                elif ex.get('uvNorm'): uv = uv.astype(np.float32) / 65535
            if uv is None: uv = np.zeros((len(P), 2), np.float32)
            prims.append(dict(P=P.astype(np.float32), N=N, uv=uv.astype(np.float32), idx=rd(p['indices']).astype(np.int32), mat=p['material']))
    return mats, prims
def read_road(path):
    b = open(path, 'rb').read()
    if b[:2] == b'\x1f\x8b': import gzip; b = gzip.decompress(b)
    nx, nz, c, w = struct.unpack('<4i', b[:16]); x0, z0, y0, _ = struct.unpack('<4f', b[16:32])
    sd = np.frombuffer(b, np.int16, nx * nz, 32).reshape(nz, nx); h = np.frombuffer(b, np.int16, nx * nz, 32 + 2 * nx * nz).reshape(nz, nx)
    return dict(nx=nx, nz=nz, cell=c / 100, x0=x0, z0=z0, y0=y0, sd=sd, h=y0 + h / 100.0)
