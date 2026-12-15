"""Paint over sponsor logos inside shared textures (atlases), in place, without touching the rest of the picture.
   python3 tools/glb_paintrects.py spec.json file.glb [file2.glb ...] [--sheet out.png]
spec.json: {"MATERIAL_NAME": [[x0, y0, x1, y1, "mode"], ...], ...}, corners as 0-1 of the texture (top left 0,0).
  all    the patch becomes its own most common colour: a sign board keeps its colour, its lettering and logo go
  bright the light pixels in the patch (lettering on a dark tyre wall) take the patch's most common dark colour
  light  the patch takes the most common of its light colours (a logo on white paper or a white board)
  clear  the patch becomes see-through (a cut-out sign whose letters are its shape)
Nürburgring (Dec 15 2026): its 1967 model's period sponsor boards (Bosch, Dunlop, Total, Continental, Shell, Esso, ...).
Positions: tools/nurburgring_signs.json."""
import io, json, struct, sys
import numpy as np
from PIL import Image
args = sys.argv[1:]; sheet = None
if '--sheet' in args: k = args.index('--sheet'); sheet = args[k + 1]; del args[k:k + 2]
spec = json.load(open(args[0])); thumbs = []
def common(px):
    q = (px // 24).astype(int); kq = q[:, 0] * 4096 + q[:, 1] * 64 + q[:, 2]; keys, cnt = np.unique(kq, return_counts=True)
    return px[kq == keys[cnt.argmax()]].mean(0)
for path in args[1:]:
    b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
    BIN = bytearray(b[B0:B0 + struct.unpack('<I', b[20 + L:24 + L])[0]]); done = {}
    for m in j['materials']:
        rects = spec.get(m.get('name')); t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if not rects or not t: continue
        s = j['textures'][t['index']]['source']
        if s in done: continue
        im = j['images'][s]; bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0)
        I = Image.open(io.BytesIO(bytes(BIN[o:o + bv['byteLength']]))); hadA = I.mode == 'RGBA'; a = np.asarray(I.convert('RGBA')).astype(np.float32)
        H, W = a.shape[:2]; before = a.copy()
        for x0, y0, x1, y1, mode in rects:
            X0, X1, Y0, Y1 = int(x0 * W), int(np.ceil(x1 * W)), int(y0 * H), int(np.ceil(y1 * H)); P = a[Y0:Y1, X0:X1]
            if mode == 'clear': P[..., 3] = 0; continue
            px = P[..., :3].reshape(-1, 3); lum = px.mean(1)
            if mode == 'bright':
                dark = common(px[lum < np.percentile(lum, 60)]); sel = P[..., :3].mean(2) > np.percentile(lum, 60) + 35
                P[sel, :3] = dark
            elif mode == 'light': P[..., :3] = common(px[lum >= np.percentile(lum, 70)])
            else: P[..., :3] = common(px)
        out = Image.fromarray(a.astype(np.uint8), 'RGBA')
        if not hadA: out = out.convert('RGB')
        buf = io.BytesIO(); out.save(buf, 'JPEG', quality=90) if im.get('mimeType') == 'image/jpeg' else out.save(buf, 'PNG'); data = buf.getvalue()
        while len(BIN) % 4: BIN.append(0)
        j['bufferViews'].append({'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data)}); BIN.extend(data); im['bufferView'] = len(j['bufferViews']) - 1
        done[s] = 1; print(path.split('/')[-1], m['name'], len(rects), 'patches')
        if sheet:
            f = lambda z: Image.fromarray(np.clip(z[..., :3] * (z[..., 3:] / 255 * 0.8 + 0.2), 0, 255).astype(np.uint8)).resize((300, 300))
            thumbs.append((f(before), f(a)))
    used = {a_['bufferView'] for a_ in j['accessors'] if 'bufferView' in a_} | {i_['bufferView'] for i_ in j['images']}
    NB = bytearray(); remap = {}
    for k in sorted(used):
        v = j['bufferViews'][k]; o = v.get('byteOffset', 0)
        while len(NB) % 4: NB.append(0)
        d = BIN[o:o + v['byteLength']]; v['byteOffset'] = len(NB); NB.extend(d); remap[k] = len(remap)
    j['bufferViews'] = [j['bufferViews'][k] for k in sorted(used)]
    for a_ in j['accessors']:
        if 'bufferView' in a_: a_['bufferView'] = remap[a_['bufferView']]
    for i_ in j['images']: i_['bufferView'] = remap[i_['bufferView']]
    BIN = NB
    while len(BIN) % 4: BIN.append(0)
    j['buffers'][0]['byteLength'] = len(BIN)
    js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
    ob = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(BIN), b'BIN\0') + BIN
    struct.pack_into('<I', ob, 8, len(ob)); open(path, 'wb').write(ob)
if sheet and thumbs:
    S = Image.new('RGB', (2 * 620, len(thumbs) // 2 * 310 + 310), 'white')
    for i, (x, y) in enumerate(thumbs): S.paste(x, ((i % 2) * 620, (i // 2) * 310)); S.paste(y, ((i % 2) * 620 + 305, (i // 2) * 310))
    S.save(sheet)
