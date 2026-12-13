# Desert rally models

All from Sketchfab, licensed CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/).
Changes for PitSide: turned and scaled to real size, every part's transform baked in, sponsor logos painted out and
PITSIDE decals painted on, textures resized and recompressed, the bigger ones simplified, and a lighter copy (.lod.glb)
for other players' and bots' vehicles (tools/rally_vehicle.py). Each .glb keeps its credit in asset.extras.

- truck.glb, truck.lod.glb: "MAZ-6440RR Dakar" by Kevin Love (https://sketchfab.com/Tyler_Kevin); the invisible driver left out
- car.glb, car.lod.glb: "Ford Racing Ranger Dakar" by amogusstrikesback2 (https://sketchfab.com/amogusstrikesback2,
  https://sketchfab.com/3d-models/ford-racing-ranger-dakar-1d4b8abe01cb4a7db98294be68cfc1ef); its steering wheel taken out
  (the shared rally wheel goes on its column), a stray headlight glow left out, the maker's badges painted out (tools/rally_ranger.py)
- buggy.glb, buggy.lod.glb: "smg buggy dakar" by amogusstrikesback2 (https://sketchfab.com/amogusstrikesback2); the headlight beams left out, number plates repainted
- bike.glb: "Dakar 2 Kawasaki KLR 650" by Nitrodax777 (https://sketchfab.com/Nitrodax777)
- dunes.bin, sand.jpg, sandn.jpg: "Sand Dunes" by Helindu (https://sketchfab.com/Helindu); the height field resampled to a
  257 x 257 grid and stretched over 4 km, its sand colour and ripple textures kept (tools/rally_dunes.py)
- oasis.glb, palm.glb, camel.bin, camel.jpg: "Oasis" by arloopa (https://sketchfab.com/arloopa,
  https://sketchfab.com/3d-models/oasis-8aac96ec5c374d63bde18e117bef6722); scaled to metres (x1.4), split into the pond and
  rocks (oasis.glb) and one palm (palm.glb, set out many times), both simplified; the camel's idle animation baked into
  frames (tools/rally_camel.py)
- fort0-5.glb, fort7.glb, fort8.glb: "Desert Fortress Walls" by Nicolai Kilstrup (https://sketchfab.com/nkilstrup,
  https://sketchfab.com/3d-models/desert-fortress-walls-72deaff2bf1b49f295b43bfd7e4ef570); one file per wall piece, textures
  resized, arranged into a gateway on the stage in rally.js
- wheel.glb: the steering wheel out of "MAZ-6440RR Dakar" by Kevin Love (above), laid flat, its texture cropped
  (tools/rally_wheel.py); used in every rally vehicle's cab, with the app's live screen on its hub. The truck's and the
  buggy's own wheels are taken out of truck.glb and buggy.glb so only the turning one shows.
- mtn.glb, mtn.bin, mtn.json, mtnrock.jpg: "Small Mountain Oasis Map" by TRYFIELD (Sketchfab, CC BY 4.0), scaled to about
  1.2 km across, two passes cut through its rim into its big basin, its rock and palms simplified (tools/rally_mountain.py);
  the cliffs round its sides and the passes' walls are drawn in the app with its rock texture
