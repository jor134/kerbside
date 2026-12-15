"""Make sponsor signs truly flat, in place: every texture used by a material whose name matches REGEX becomes one flat
colour (its most common visible colour), see-through parts kept.
   python3 tools/glb_flatsigns.py 'REGEX' file.glb [file2.glb ...] [--sheet out.png]
Le Mans (Dec 15 2026): circuit_model.py --plain kept the texture's own light and shade faintly (85-108%), so the logos
still showed, faded. circuit_model.py's plain() is flat now too, so this is only needed for files already converted."""
import io, json, re, struct, sys
import numpy as np
from PIL import Image
args = [a for a in sys.argv[1:]]; sheet = None
if '--sheet' in args: k = args.index('--sheet'); sheet = args[k + 1]; del args[k:k + 2]
rx = re.compile(args[0]); thumbs = []
for path in args[1:]:
    b = open(path, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B0 = 20 + L + 8
    BIN = bytearray(b[B0:B0 + struct.unpack('<I', b[20 + L:24 + L])[0]])
    srcs = {}
    for m in j['materials']:
        t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if t and rx.search(m.get('name', '')): srcs.setdefault(j['textures'][t['index']]['source'], []).append(m['name'])
    for s, names in srcs.items():
        im = j['images'][s]; bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0)
        I = Image.open(io.BytesIO(bytes(BIN[o:o + bv['byteLength']]))).convert('RGBA'); a = np.asarray(I).astype(np.float32); vis = a[..., 3] > 128
        px = a[vis][:, :3] if vis.any() else a[..., :3].reshape(-1, 3)
        q = (px // 32).astype(int); kq = q[:, 0] * 64 + q[:, 1] * 8 + q[:, 2]; keys, cnt = np.unique(kq, return_counts=True)
        base = px[kq == keys[cnt.argmax()]].mean(0)
        out = a.copy(); out[..., :3] = base
        F = Image.fromarray(out.astype(np.uint8), 'RGBA'); buf = io.BytesIO()
        if im.get('mimeType') == 'image/jpeg': F.convert('RGB').save(buf, 'JPEG', quality=90)
        else: F.save(buf, 'PNG')
        data = buf.getvalue()
        while len(BIN) % 4: BIN.append(0)
        j['bufferViews'].append({'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data)}); BIN.extend(data); im['bufferView'] = len(j['bufferViews']) - 1
        if sheet: thumbs.append((I.convert('RGB').resize((160, 80)), F.convert('RGB').resize((160, 80))))
        print(path.split('/')[-1], 'image', s, I.size, '->', [int(c) for c in base], names)
    # the old pictures' bytes are left unused; drop them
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
    o = bytearray(struct.pack('<4sII', b'glTF', 2, 0)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(BIN), b'BIN\0') + BIN
    struct.pack_into('<I', o, 8, len(o)); open(path, 'wb').write(o)
if sheet and thumbs:
    S = Image.new('RGB', (4 * 330, ((len(thumbs) + 3) // 4) * 90), 'white')
    for i, (x, y) in enumerate(thumbs): S.paste(x, ((i % 4) * 330, (i // 4) * 90)); S.paste(y, ((i % 4) * 330 + 165, (i // 4) * 90))
    S.save(sheet)
