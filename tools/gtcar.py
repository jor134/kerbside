"""The GT cars (GT3/GT300) for Pitside's GT class (dev only for now), from their Sketchfab originals (CC BY 4.0), made with
rally_vehicle.py like the hypercars: each one's own steering wheel, its screens and lights taken out (the game puts its
race wheel in its place), decal sheets, badges, windscreen banners and branded belts and nets left out, the blur copies
of the rims left out, the liveries repainted in one colour with their dark trim kept (sponsors all over them), the tyres'
lettering painted out, the road wheels split out to spin and steer, a full copy for your own car (150,000 triangles,
seams held shut so there are no holes) and a light one for the rest of the field.
  python3 tools/gtcar.py bmw|porsche|supra SRC.glb      (writes public/models/gt/<name>.glb and <name>.lod.glb)
(Dec 15 2026: first tried with a Ferrari 296 and another BMW upload, both non-commercial licences; replaced by these.)"""
import sys, subprocess, os
CARS = {
    'bmw': dict(src='"2026 BMW M4 GT3 EVO" by VTDAT23 (Sketchfab), CC BY 4.0', len=4.94,
        mats=r'^(INT_Steer|INT_Steer_Carbon_Forged|BTN_STTER|LED_STEER_0|LED_RPM|DISPLAY|NUMBERPLATE_2018_EMISSIVE_PRO|INT_DECALS|EXT_Decals|FUEL_LCD|RACE_LOGIC|LUMI|INT_Details_2|EXT_Banner|INT_Banner|BELT_Schroth|INT_NET|TRANSPARENTE)$',
        wheels=r'^(EXT_Tyre|EXT_RIM)$',
        paint='16:bright:0,0,1024,1024:40:#1c3c8c;2:bright:0,0,1024,1024:90:#262626;18:fill:489,364,1024,450:#969696'),
    'porsche': dict(src='"2024 Porsche 992 GT3 R" by Dave Love (Sketchfab), CC BY 4.0', len=4.62,
        mats=r'^(EXT_RIM_BLUR(_\d)?|INT_Steer|INT_Steer_Carbon|STEER_PLASTIC|DISPLAY|DISPLAY_SAS|LED_RACELOGIC|INT_Racelogic|INT_DECALS|EXT_Banner|INT_BANNER|BELT_Schroth_2|INT_NET|WorldGridMaterial|EXT_Details(_\d)?|PHISICS_DASH(_\d)?)$',
        wheels=r'^(EXT_RIM(_\d)?|MI_Tyre_Flex_Dry_R(_\d)?)$',
        paint='12:bright:0,0,1024,1024:40:#e4e4e2;2:bright:0,0,1024,1024:90:#262626'),
    'supra': dict(src='"ToyotaGR Supra GT300 | www.vecarz.com" by vecarz (Sketchfab), CC BY 4.0', len=4.53,
        mats=r'^(INT_DETAILS_PLASTIC_NM\.001|INT_LED\.001|INT_LCD\.001)$',
        wheels=r'^(rims_chromes|19_-_Default)$',
        # body livery to red (dark trim kept); the wing's and lower bodywork's Toyota/Gazoo lettering to dark grey
        paint='4:bright:0,0,1024,1024:40:#c0161e;0:reds:0,0,1024,1024:#3c3c3c;0:bright:0,0,1024,1024:110:#3c3c3c;'
              '2:reds:0,0,1024,1024:#3c3c3c;2:bright:0,0,1024,1024:110:#3c3c3c'),
}
name, SRC = sys.argv[1], sys.argv[2]; C = CARS[name]; OUT = 'public/models/gt/'; os.makedirs(OUT, exist_ok=True)
for dst, tris, tex, extra in [(name + '.glb', 150000, 1024, ['--minpart', '500']), (name + '.lod.glb', 25000, 512, ['--weld', '--minpart', '150'])]: # yours: seams held shut; the field's: seams joined
    subprocess.run([sys.executable, '-I', 'tools/rally_vehicle.py', SRC, OUT + dst, '--len', str(C['len']), '--tris', str(tris), '--maxtex', str(tex),
                    '--drop', C['mats'], '--wheels', C['wheels'] + ':4:0.8', '--paint', C['paint'], '--credit', C['src']] + extra, check=True)
