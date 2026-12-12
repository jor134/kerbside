#!/usr/bin/env python3
# Small fixes to a finished circuit model (the .glb parts the app loads) without rebuilding it from the upload.
#   --cutout REGEX       those materials drawn as cut-outs (solid, with see-through holes) instead of see-through overlays:
#                        fences, trees and stands drawn as overlays didn't hide what's behind them, so they looked like glass
#   --retex 'REGEX=SRC:TILE'  those materials take material SRC's texture (from any part), tiled every TILE metres straight
#                        down onto them (their own texture coordinates are thrown away): for ground whose texture was stretched
#                        once over the whole landscape in the source model, which reads as unfinished modelling
#   --dropflat REGEX     those materials' big triangles (over 20 m2) with their texture squeezed to a point are left out
#                        (collapsed in place): stray slivers in the source that show as spikes and sheets once drawn solid
#   python3 tools/glb_patch.py public/models/circuits/interlagos --cutout '...' --retex '^rmbla\.004_20$=rmbla.004_19:9'
import sys, os, re, json, struct, argparse, numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('base'); ap.add_argument('--cutout', default=''); ap.add_argument('--retex', default=''); ap.add_argument('--dropflat', default='')
a = ap.parse_args()
paths = [a.base + '.glb'] + [a.base + '.%d.glb' % k for k in range(2, 20) if os.path.exists(a.base + '.%d.glb' % k)]
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}

def load(p):
    d = open(p, 'rb').read(); jl = struct.unpack_from('<I', d, 12)[0]; j = json.loads(d[20:20 + jl]); b0 = 20 + jl + 8
    bl = struct.unpack_from('<I', d, 20 + jl)[0]; return j, bytearray(d[b0:b0 + bl])
def save(p, j, b):
    while len(b) % 4: b.append(0)
    j['buffers'][0]['byteLength'] = len(b)
    js = json.dumps(j, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    open(p, 'wb').write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(b)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(b), 0x004E4942) + bytes(b))
def arr(j, b, k):
    x = j['accessors'][k]; bv = j['bufferViews'][x['bufferView']]; n = NC[x['type']]; t = CT[x['componentType']]
    return np.frombuffer(bytes(b), t, x['count'] * n, bv.get('byteOffset', 0) + x.get('byteOffset', 0)).reshape(-1, n)
def put(j, b, data, ctype, typ, count):
    while len(b) % 4: b.append(0)
    o = len(b); b.extend(data); j['bufferViews'].append({'buffer': 0, 'byteOffset': o, 'byteLength': len(data)})
    j['accessors'].append({'bufferView': len(j['bufferViews']) - 1, 'componentType': ctype, 'count': count, 'type': typ}); return len(j['accessors']) - 1

files = {p: load(p) for p in paths}
src_img = {}
for spec in [s for s in a.retex.split(';') if s]:
    rx, rest = spec.split('='); src, tile = rest.split(':')
    for p, (j, b) in files.items(): # the source texture's bytes
        for m in j['materials']:
            if m['name'] == src and 'baseColorTexture' in m['pbrMetallicRoughness']:
                im = j['images'][j['textures'][m['pbrMetallicRoughness']['baseColorTexture']['index']]['source']]; bv = j['bufferViews'][im['bufferView']]
                src_img[src] = (bytes(b[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]), im['mimeType'])
    if src not in src_img: sys.exit('no texture on ' + src)
for p, (j, b) in files.items():
    changed = False
    for m in j['materials']:
        if a.cutout and re.search(a.cutout, m['name']) and (m.get('extras') or {}).get('draw') == 'overlay':
            m['extras']['draw'] = 'cutout'; m['alphaMode'] = 'MASK'; m['alphaCutoff'] = 0.5; changed = True; print('%s: %s now a cut-out' % (os.path.basename(p), m['name']))
    if a.dropflat:
        for me in j['meshes']:
            for pr in me['primitives']:
                nm = j['materials'][pr['material']]['name']
                if not re.search(a.dropflat, nm): continue
                P = arr(j, b, pr['attributes']['POSITION']).astype(np.float64); ex = pr.get('extras') or {}
                if ex.get('q'): q = ex['q']; P = P * q[3] + np.array(q[:3])
                U = arr(j, b, pr['attributes']['TEXCOORD_0']).astype(np.float64)
                if ex.get('uvq'): u0, v0, su, sv = ex['uvq']; U = np.c_[u0 + U[:, 0] * su, v0 + U[:, 1] * sv]
                elif ex.get('uvNorm'): U = U / 65535
                x = j['accessors'][pr['indices']]; bv = j['bufferViews'][x['bufferView']]; t = CT[x['componentType']]; off = bv.get('byteOffset', 0) + x.get('byteOffset', 0)
                I = np.frombuffer(bytes(b[off:off + x['count'] * np.dtype(t).itemsize]), t).reshape(-1, 3).copy()
                wa = np.linalg.norm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]), axis=1) / 2
                A_, B_ = U[I[:, 1]] - U[I[:, 0]], U[I[:, 2]] - U[I[:, 0]]; ua = np.abs(A_[:, 0] * B_[:, 1] - A_[:, 1] * B_[:, 0]) / 2
                kill = (wa > 20) & (ua / np.maximum(wa, 1e-9) < 1e-6)
                if kill.any():
                    I[kill] = I[kill][:, :1]; b[off:off + I.nbytes] = I.astype(t).tobytes(); changed = True
                    print('%s: %d stretched triangles of %s gone' % (os.path.basename(p), int(kill.sum()), nm))
    for spec in [s for s in a.retex.split(';') if s]:
        rx, rest = spec.split('='); src, tile = rest.split(':'); tile = float(tile)
        mis = [i for i, m in enumerate(j['materials']) if re.search(rx, m['name'])]
        if not mis: continue
        data, mime = src_img[src]
        while len(b) % 4: b.append(0)
        o = len(b); b.extend(data); j['bufferViews'].append({'buffer': 0, 'byteOffset': o, 'byteLength': len(data)})
        j['images'].append({'bufferView': len(j['bufferViews']) - 1, 'mimeType': mime}); j['textures'].append({'source': len(j['images']) - 1})
        for mi in mis:
            m = j['materials'][mi]; m['pbrMetallicRoughness']['baseColorTexture'] = {'index': len(j['textures']) - 1}
            m['pbrMetallicRoughness']['baseColorFactor'] = [1, 1, 1, 1]
            n = 0
            for me in j['meshes']:
                for pr in me['primitives']:
                    if pr['material'] != mi: continue
                    P = arr(j, b, pr['attributes']['POSITION']).astype(np.float64); ex = pr.get('extras') or {}
                    if ex.get('q'): q = ex['q']; P = P * q[3] + np.array(q[:3])
                    uv = np.c_[P[:, 0] / tile, P[:, 2] / tile].astype(np.float32)
                    pr['attributes']['TEXCOORD_0'] = put(j, b, uv.tobytes(), 5126, 'VEC2', len(uv))
                    ex.pop('uvq', None); ex.pop('uvHalf', None); ex['uvNorm'] = False; pr['extras'] = ex; n += len(uv)
            print('%s: %s textured as %s every %g m (%d points)' % (os.path.basename(p), m['name'], src, tile, n))
        changed = True
    if changed: save(p, j, b)
