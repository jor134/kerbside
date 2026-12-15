#!/usr/bin/env python3
# Small fixes to a finished circuit model (the .glb parts the app loads) without rebuilding it from the upload.
#   --cutout REGEX       those materials drawn as cut-outs (solid, with see-through holes) instead of see-through overlays:
#                        fences, trees and stands drawn as overlays didn't hide what's behind them, so they looked like glass
#   --retex 'REGEX=SRC:TILE'  those materials take material SRC's texture (from any part), tiled every TILE metres straight
#                        down onto them (their own texture coordinates are thrown away): for ground whose texture was stretched
#                        once over the whole landscape in the source model, which reads as unfinished modelling
#   --dropflat REGEX     those materials' big triangles (over 20 m2) with their texture squeezed to a point are left out
#                        (collapsed in place): stray slivers in the source that show as spikes and sheets once drawn solid
#   --dropthin           every material's triangles over 40 m tall and under 0.3 m wide are left out: stray strips in the
#                        source that rise into the sky as long lines (light poles and towers are wider or shorter)
#   --bleed REGEX        those materials' see-through texture pixels take the colour of the nearest solid one: they were black,
#                        and as the texture is shrunk for distance the black bled into fence wire as black dots between it
#   --thin 'REGEX=H:W'   like --dropthin for those materials only, with their own limits: triangles over H m tall and under
#                        W m wide (Interlagos' banner and post strips stood 20-70 m into the sky but were under 40 m or wider)
#   --keyblack REGEX     those materials' near-black texture pixels become see-through and the material a cut-out: fence mesh,
#                        gate frames and railings whose see-through parts were saved as solid black (Interlagos)
#   --greywhite G        plain white materials (no texture) become grey G, and mostly-white textures are toned down to it:
#                        white roofs and steelwork glared in the sun (the other circuits' grey is 0.68). --whitefrom L: what
#                        counts as mostly white (the texture's average brightness, 0..255; 200 unless set)
#   --facade 'REGEX=IMAGE:W:H'  those (untextured) materials get IMAGE repeated over their walls, one copy every W metres
#                        along each wall and H metres up it, laid along the wall's own direction; flat parts (roofs, ground)
#                        all take the colour at the image's bottom middle (Monaco's: a grey stone band, also under each floor). Texture coordinates go in as 16-bit steps
#                        (extras.uvq), so a big model grows by only 4 bytes a point
#   python3 tools/glb_patch.py public/models/circuits/interlagos --cutout '...' --retex '^rmbla\.004_20$=rmbla.004_19:9'
import sys, os, re, io, json, struct, argparse, numpy as np
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument('base'); ap.add_argument('--cutout', default=''); ap.add_argument('--retex', default=''); ap.add_argument('--dropflat', default='')
ap.add_argument('--facade', default=''); ap.add_argument('--dropthin', action='store_true'); ap.add_argument('--bleed', default=''); ap.add_argument('--keyblack', default=''); ap.add_argument('--thin', default=''); ap.add_argument('--greywhite', type=float, default=0); ap.add_argument('--whitefrom', type=float, default=200)
a = ap.parse_args()
paths = [a.base + '.glb'] + [a.base + '.%d.glb' % k for k in range(2, 20) if os.path.exists(a.base + '.%d.glb' % k)]
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5122: np.int16, 5121: np.uint8, 5120: np.int8}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}

def load(p):
    d = open(p, 'rb').read(); jl = struct.unpack_from('<I', d, 12)[0]; j = json.loads(d[20:20 + jl]); b0 = 20 + jl + 8
    bl = struct.unpack_from('<I', d, 20 + jl)[0]; return j, bytearray(d[b0:b0 + bl])
def compact(j, b): # leaves out textures, images and data nothing uses any more (replaced textures stay behind otherwise)
    used_t = sorted({m['pbrMetallicRoughness'][k]['index'] for m in j['materials'] for k in ('baseColorTexture', 'metallicRoughnessTexture') if k in m.get('pbrMetallicRoughness', {})}
                    | {m[k]['index'] for m in j['materials'] for k in ('normalTexture', 'emissiveTexture', 'occlusionTexture') if k in m})
    tmap = {o: n for n, o in enumerate(used_t)}; texs = [j['textures'][o] for o in used_t]
    used_i = sorted({t['source'] for t in texs}); imap = {o: n for n, o in enumerate(used_i)}
    for t in texs: t['source'] = imap[t['source']]
    for m in j['materials']:
        for k in ('baseColorTexture', 'metallicRoughnessTexture'):
            if k in m.get('pbrMetallicRoughness', {}): m['pbrMetallicRoughness'][k]['index'] = tmap[m['pbrMetallicRoughness'][k]['index']]
        for k in ('normalTexture', 'emissiveTexture', 'occlusionTexture'):
            if k in m: m[k]['index'] = tmap[m[k]['index']]
    j['textures'] = texs; j['images'] = [j['images'][o] for o in used_i]
    used_v = sorted({x['bufferView'] for x in j['accessors'] if 'bufferView' in x} | {im['bufferView'] for im in j['images']})
    nb = bytearray(); vmap = {}; views = []
    for o in used_v:
        v = j['bufferViews'][o]; s0 = v.get('byteOffset', 0); data = b[s0:s0 + v['byteLength']]
        while len(nb) % 4: nb.append(0)
        v2 = dict(v); v2['byteOffset'] = len(nb); nb.extend(data); vmap[o] = len(views); views.append(v2)
    for x in j['accessors']:
        if 'bufferView' in x: x['bufferView'] = vmap[x['bufferView']]
    for im in j['images']: im['bufferView'] = vmap[im['bufferView']]
    j['bufferViews'] = views; return nb
def save(p, j, b):
    b = compact(j, b)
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
    if a.dropthin or a.thin:
        for me in j['meshes']:
            for pr in me['primitives']:
                nm = j['materials'][pr['material']]['name']
                P = arr(j, b, pr['attributes']['POSITION']).astype(np.float64); ex = pr.get('extras') or {}
                if ex.get('q'): q = ex['q']; P = P * q[3] + np.array(q[:3])
                x = j['accessors'][pr['indices']]; bv = j['bufferViews'][x['bufferView']]; t = CT[x['componentType']]; off = bv.get('byteOffset', 0) + x.get('byteOffset', 0)
                I = np.frombuffer(bytes(b[off:off + x['count'] * np.dtype(t).itemsize]), t).reshape(-1, 3).copy(); T = P[I]
                tall = T[:, :, 1].max(1) - T[:, :, 1].min(1)
                L = np.max(np.linalg.norm(T - np.roll(T, 1, axis=1), axis=2), axis=1); area = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2
                kill = (tall > 40) & (area / np.maximum(L, 1e-9) < 0.3)
                if not a.dropthin: kill[:] = False
                for spec in filter(None, a.thin.split(',')):
                    rx, lim = spec.rsplit('=', 1); H, W = map(float, lim.split(':'))
                    if re.search(rx, nm): kill |= (tall > H) & (area / np.maximum(L, 1e-9) < W)
                if kill.any():
                    I[kill] = I[kill][:, :1]; b[off:off + I.nbytes] = I.astype(t).tobytes(); changed = True
                    print('%s: %d thin strips into the sky of %s gone' % (os.path.basename(p), int(kill.sum()), nm))
    def retexture(m, fn):
        tx = m['pbrMetallicRoughness'].get('baseColorTexture')
        if not tx: return False
        im = j['images'][j['textures'][tx['index']]['source']]; bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0)
        I = Image.open(io.BytesIO(bytes(b[o:o + bv['byteLength']]))).convert('RGBA'); out = fn(np.asarray(I).copy())
        if out is None: return False
        buf = io.BytesIO(); Image.fromarray(out, 'RGBA').save(buf, 'PNG', optimize=False); data = buf.getvalue()
        while len(b) % 4: b.append(0)
        o2 = len(b); b.extend(data); j['bufferViews'].append({'buffer': 0, 'byteOffset': o2, 'byteLength': len(data)})
        j['images'].append({'bufferView': len(j['bufferViews']) - 1, 'mimeType': 'image/png'}); j['textures'].append({'source': len(j['images']) - 1})
        m['pbrMetallicRoughness']['baseColorTexture'] = {'index': len(j['textures']) - 1}; return True
    def bleed(A):
        solid = A[..., 3] >= 128
        if solid.all() or not solid.any(): return None
        rgb = A[..., :3].astype(np.float32) * solid[..., None]; w = solid.astype(np.float32)
        acc, wa, have = rgb.copy(), w.copy(), solid.copy()
        for _ in range(24): # grow the solid colours outwards a pixel at a time into the see-through ones
            s_ = sum(np.roll(np.roll(acc, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1))
            n_ = sum(np.roll(np.roll(wa, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1))
            new = (~have) & (n_ > 0); acc[new] = s_[new] / n_[new][:, None]; wa[new] = 1; have |= new
            if have.all(): break
        if not have.all(): acc[~have] = rgb[solid].mean(0)
        A[..., :3] = np.where(solid[..., None], A[..., :3], np.clip(acc, 0, 255).astype(np.uint8)); return A
    def keyblack(A):
        lum = A[..., :3].astype(np.int32).sum(2) / 3
        see = lum < 14
        if not see.any(): return None
        A[..., 3] = np.where(see, 0, A[..., 3]); return bleed(A)
    for m in j['materials']:
        if a.keyblack and re.search(a.keyblack, m['name']):
            if retexture(m, keyblack):
                m.setdefault('extras', {})['draw'] = 'cutout'; m['alphaMode'] = 'MASK'; m['alphaCutoff'] = 0.5; changed = True
                print('%s: %s black parts now see-through (cut-out)' % (os.path.basename(p), m['name']))
        if a.bleed and re.search(a.bleed, m['name']) and (m.get('extras') or {}).get('draw') in ('cutout', 'overlay'):
            if retexture(m, bleed): changed = True; print('%s: %s see-through pixels coloured from the wire' % (os.path.basename(p), m['name']))
        if a.greywhite:
            pbr = m['pbrMetallicRoughness']; f = pbr.get('baseColorFactor', [1, 1, 1, 1]); g = a.greywhite
            if not pbr.get('baseColorTexture') and min(f[:3]) > 0.8:
                pbr['baseColorFactor'] = [g, g * 0.985, g * 0.94, f[3]]; changed = True; print('%s: %s plain white -> grey' % (os.path.basename(p), m['name']))
            elif pbr.get('baseColorTexture'):
                def tone(A):
                    lum = A[..., :3].astype(np.float32).mean(2); op = A[..., 3] >= 128
                    if not op.any() or lum[op].mean() < a.whitefrom: return None
                    k = g * 255 / lum[op].mean(); A[..., :3] = np.clip(A[..., :3].astype(np.float32) * k, 0, 255).astype(np.uint8); return A
                if retexture(m, tone): changed = True; print('%s: %s white texture toned to grey' % (os.path.basename(p), m['name']))
    if a.facade:
        rx, rest = a.facade.split('='); img, W, H = rest.split(':'); W, H = float(W), float(H); idata = open(img, 'rb').read()
        mis = [i for i, m in enumerate(j['materials']) if re.search(rx, m['name']) and 'baseColorTexture' not in m['pbrMetallicRoughness']]
        if mis:
            while len(b) % 4: b.append(0)
            o = len(b); b.extend(idata); j['bufferViews'].append({'buffer': 0, 'byteOffset': o, 'byteLength': len(idata)})
            j['images'].append({'bufferView': len(j['bufferViews']) - 1, 'mimeType': 'image/png' if img.endswith('.png') else 'image/jpeg'}); j['textures'].append({'source': len(j['images']) - 1})
        for mi in mis:
            m = j['materials'][mi]; m['pbrMetallicRoughness']['baseColorTexture'] = {'index': len(j['textures']) - 1}; m['pbrMetallicRoughness']['baseColorFactor'] = [1, 1, 1, 1]
            n = 0
            for me in j['meshes']:
                for pr in me['primitives']:
                    if pr['material'] != mi: continue
                    P = arr(j, b, pr['attributes']['POSITION']).astype(np.float64); ex = pr.get('extras') or {}
                    if ex.get('q'): q = ex['q']; P = P * q[3] + np.array(q[:3])
                    Nx = arr(j, b, pr['attributes']['NORMAL']).astype(np.float64); nacc = j['accessors'][pr['attributes']['NORMAL']]
                    if nacc['componentType'] in (5120, 5122): Nx = Nx / (127 if nacc['componentType'] == 5120 else 32767)
                    Nx = Nx / np.maximum(np.linalg.norm(Nx, axis=1, keepdims=True), 1e-9)
                    wall = np.abs(Nx[:, 1]) < 0.6
                    tx, tz = -Nx[:, 2], Nx[:, 0]; tl = np.maximum(np.hypot(tx, tz), 1e-9); tx, tz = tx / tl, tz / tl
                    u = np.where(wall, (P[:, 0] * tx + P[:, 2] * tz) / W, 0.5); v = np.where(wall, -P[:, 1] / H, 0.95) # glTF's v runs down the image: its bottom (the stone band) at each floor's foot
                    u0, v0 = float(u.min()), float(v.min()); su = max(float(u.max()) - u0, 1e-6) / 65535; sv = max(float(v.max()) - v0, 1e-6) / 65535
                    U = np.c_[np.round((u - u0) / su), np.round((v - v0) / sv)].astype(np.uint16)
                    pr['attributes']['TEXCOORD_0'] = put(j, b, U.tobytes(), 5123, 'VEC2', len(U))
                    ex.pop('uvHalf', None); ex['uvNorm'] = False; ex['uvq'] = [u0, v0, su, sv]; pr['extras'] = ex; n += len(U)
            print('%s: %s walls faced with %s every %g x %g m (%d points)' % (os.path.basename(p), m['name'], os.path.basename(img), W, H, n)); changed = True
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
