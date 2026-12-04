# Building textures for the procedural grandstands, pit buildings and town buildings (Drive this circuit, the circuit
# scenery, and the pit row outside the garage), taken from the Spa model (models/track/spa.glb: "Circuit de
# Spa-Francorchamps 1992 layout" by Dave Love, CC BY 4.0) so everything matches the Spa scenery around the garage.
# usage: python3 tools/kit_textures.py   (writes public/models/track/kit/<name>.jpg)
import json, struct, io, os
from PIL import Image
SRC = 'public/models/track/spa.glb'; OUT = 'public/models/track/kit'
PICK = {  # name: image index in spa.glb (see the material names there)
    'pitfront': 50,   # bldgobjgar1: pit garage front, red frames over doors, tiled base
    'pitupper': 46,   # bldgobjgar2apx: glazed upper floor with red frames
    'shutter': 49,    # bldgpf001: corrugated door
    'slate': 47,      # objtiles1: slate roof
    'metal': 48,      # mtla2: dark corrugated metal
    'cladding': 31,   # mtla005: light corrugated cladding
    'truss': 41,      # gurderc001: steel X-braced frame
    'truss2': 42,     # bldgpc003: steel X-braced frame, darker
    'seats': 45,      # bldgpw002: rows of seating
    'concrete': 54,   # objconcrete1
    'tiles': 39,      # objwall3001: tiled wall
    'winwhite': 52,   # bldgpk001: white facade, windows
    'wintall': 53,    # bldgtp: tall windows
    'winband': 55,    # bldne: concrete with a window band
    'stonewin': 44,   # bldgbt: stone with arched windows
    'stone': 38,      # brkhsa: stone house
    'brick': 35,      # bldnd002: brick
    'roofred': 30,    # bldgrfb: red roof tiles
    'tent': 33,       # tentc002: white canvas
}
b = open(SRC, 'rb').read(); L = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + L]); B = b[20 + L + 8:]
os.makedirs(OUT, exist_ok=True)
for name, i in PICK.items():
    bv = j['bufferViews'][j['images'][i]['bufferView']]; o = bv.get('byteOffset', 0)
    im = Image.open(io.BytesIO(B[o:o + bv['byteLength']])).convert('RGB')
    w, h = im.size
    if max(w, h) < 256: im = im.resize((w * 2, h * 2), Image.LANCZOS) if max(w, h) <= 64 else im  # tiny ones a little larger for mipmaps
    im.save(f'{OUT}/{name}.jpg', quality=88)
    print(name, im.size, os.path.getsize(f'{OUT}/{name}.jpg') // 1024, 'KB')
