#!/usr/bin/env python3
"""Split a circuit .glb made by circuit_model.py into parts that each fit under the Worker's 25 MiB file limit.

    python3 tools/glb_split.py public/models/circuits/melbourne.glb 2

writes melbourne.glb (part 1, replaced) and melbourne.2.glb, melbourne.3.glb ...
Each part keeps whole meshes with their own materials, textures and images. The game loads them all
when the circuit's entry in CIRCUIT_MODELS has parts: N.
"""
import json, struct, sys


def load(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    o = 20 + n
    m = struct.unpack('<I', b[o:o + 4])[0]
    return j, b[o + 8:o + 8 + m]


def save(path, j, binary):
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    binary += b'\0' * (-len(binary) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(binary), 0x004E4942)); f.write(binary)


def mesh_refs(j, mi):
    acc, mat = set(), set()
    for p in j['meshes'][mi]['primitives']:
        acc.update(p['attributes'].values())
        if 'indices' in p: acc.add(p['indices'])
        if 'material' in p: mat.add(p['material'])
    return acc, mat


def mat_images(j, ma):
    out = set()
    m = j['materials'][ma]
    for key in ('pbrMetallicRoughness',):
        t = m.get(key, {}).get('baseColorTexture')
        if t: out.add(t['index'])
    for k in ('normalTexture', 'emissiveTexture', 'occlusionTexture'):
        if k in m: out.add(m[k]['index'])
    return out


def main():
    src, parts = sys.argv[1], int(sys.argv[2])
    j, binary = load(src)
    view_size = lambda v: j['bufferViews'][v]['byteLength']
    # bytes each node brings: its accessors' views plus its materials' images (counted once per part below)
    nodes = [i for i in j['scenes'][j.get('scene', 0)]['nodes']]
    info = {}
    for ni in nodes:
        acc, mat = mesh_refs(j, j['nodes'][ni]['mesh'])
        tex = set().union(*[mat_images(j, m) for m in mat]) if mat else set()
        imgs = {j['textures'][t]['source'] for t in tex}
        info[ni] = (acc, mat, tex, imgs, sum(view_size(j['accessors'][a]['bufferView']) for a in acc))
    # greedy: biggest first into the lightest part, counting a shared image only once per part
    groups = [{'nodes': [], 'imgs': set(), 'size': 0} for _ in range(parts)]
    for ni in sorted(nodes, key=lambda n: -(info[n][4] + sum(view_size(j['images'][i]['bufferView']) for i in info[n][3]))):
        acc, mat, tex, imgs, geo = info[ni]
        def cost(g): return geo + sum(view_size(j['images'][i]['bufferView']) for i in imgs - g['imgs'])
        g = min(groups, key=lambda g: g['size'] + cost(g))
        g['size'] += cost(g); g['nodes'].append(ni); g['imgs'] |= imgs
    base = src[:-4] if src.endswith('.glb') else src
    for k, g in enumerate(groups):
        nj = {key: j[key] for key in ('asset',) if key in j}
        if 'samplers' in j: nj['samplers'] = j['samplers']
        out = bytearray()
        vmap, amap, imap, tmap, mmap = {}, {}, {}, {}, {}
        nj.update(bufferViews=[], accessors=[], images=[], textures=[], materials=[], meshes=[], nodes=[])

        def view(v):
            if v not in vmap:
                bv = dict(j['bufferViews'][v]); o = bv.get('byteOffset', 0)
                out.extend(b'\0' * (-len(out) % 4))
                data = binary[o:o + bv['byteLength']]
                bv['byteOffset'] = len(out); out.extend(data)
                vmap[v] = len(nj['bufferViews']); nj['bufferViews'].append(bv)
            return vmap[v]

        def accessor(a):
            if a not in amap:
                ac = dict(j['accessors'][a]); ac['bufferView'] = view(ac['bufferView'])
                amap[a] = len(nj['accessors']); nj['accessors'].append(ac)
            return amap[a]

        def image(i):
            if i not in imap:
                im = dict(j['images'][i]); im['bufferView'] = view(im['bufferView'])
                imap[i] = len(nj['images']); nj['images'].append(im)
            return imap[i]

        def texture(t):
            if t not in tmap:
                tx = dict(j['textures'][t]); tx['source'] = image(tx['source'])
                tmap[t] = len(nj['textures']); nj['textures'].append(tx)
            return tmap[t]

        def material(m):
            if m not in mmap:
                md = json.loads(json.dumps(j['materials'][m]))
                p = md.get('pbrMetallicRoughness', {})
                if 'baseColorTexture' in p: p['baseColorTexture']['index'] = texture(p['baseColorTexture']['index'])
                for key in ('normalTexture', 'emissiveTexture', 'occlusionTexture'):
                    if key in md: md[key]['index'] = texture(md[key]['index'])
                mmap[m] = len(nj['materials']); nj['materials'].append(md)
            return mmap[m]

        for ni in sorted(g['nodes']):
            nd = dict(j['nodes'][ni]); me = json.loads(json.dumps(j['meshes'][nd['mesh']]))
            for p in me['primitives']:
                p['attributes'] = {key: accessor(v) for key, v in p['attributes'].items()}
                if 'indices' in p: p['indices'] = accessor(p['indices'])
                if 'material' in p: p['material'] = material(p['material'])
            nd['mesh'] = len(nj['meshes']); nj['meshes'].append(me); nj['nodes'].append(nd)
        nj['scenes'] = [{'nodes': list(range(len(nj['nodes'])))}]; nj['scene'] = 0
        for key in ('images', 'textures', 'samplers'):
            if not nj.get(key): nj.pop(key, None)
        out.extend(b'\0' * (-len(out) % 4))
        nj['buffers'] = [{'byteLength': len(out)}]
        path = base + ('.glb' if k == 0 else f'.{k + 1}.glb')
        save(path, nj, bytes(out))
        print(f'{path}: {len(g["nodes"])} meshes, {len(nj["materials"])} materials, {len(out) / 1048576:.1f} MiB')


if __name__ == '__main__':
    main()
