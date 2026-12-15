# Circuit models

All by Dave Love (https://sketchfab.com/Tyler_Dave) unless marked, licensed CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/).
Changes for Pitside: a few pieces left out (seats, placeholder and shadow pieces, some flags), sponsor boards repainted
as PITSIDE boards, textures resized and recompressed, geometry stored more compactly and split into parts
(tools/circuit_model.py, tools/glb_split.py). Each .glb keeps its source link in asset.extras.

- montreal.glb: "Circuit Gilles Villeneuve Montreal 2019 layout"
- spa.glb: "Circuit de Spa-Francorchamps 2022 layout"
- silverstone.glb: "Silverstone Circuit 2024 layout"
- monza.glb: "Autodromo Nazionale Monza Circuit 2020 layout"
- melbourne.glb: "Albert Park Circuit Melbourne 2018 layout" (sponsor boards repainted as PITSIDE boards)
- barcelona.glb: "Barcelona-Catalunya Grand Prix 2023 layout" (sponsor boards repainted as PITSIDE boards)
- imola.glb: "Imola Circuit 2024 layout" (sponsor boards repainted as PITSIDE boards)
- hungaroring.glb: "Hungaroring 2020 layout" (sponsor boards repainted as PITSIDE boards)
- zandvoort.glb: "Zandvoort" (sponsor boards repainted as PITSIDE boards)
- redbullring.glb: "Red Bull Ring 2025 layout" (sponsor boards repainted as PITSIDE boards)
- shanghai.glb: "Shanghai International Circuit 2018 layout" (sponsor boards repainted as PITSIDE boards)
- bahrain.glb: "Bahrain International Circuit" (sponsor boards repainted as PITSIDE boards)
- yasmarina.glb: "Yas Marina Circuit Abu Dhabi 2021 layout" (sponsor boards repainted as PITSIDE boards)
- austin.glb: "Austin Circuit of the Americas 2012 layout" (sponsor boards repainted as PITSIDE boards)
- singapore.glb: "Marina Bay Street Circuit" (credited there as Dave Bored, same Sketchfab account; Singapore Airlines boards repainted as PITSIDE boards; cars race its own road, an older layout than the timing data)
- suzuka.glb: "Suzuka Circuit 2001 layout" (Panasonic, Canon, Bridgestone and Mild Seven boards repainted as PITSIDE boards)
- monaco.glb: "Circuit de Monaco" by SidewalkNZ (https://sketchfab.com/SidewalkNZ), CC BY 4.0 (sponsor and event boards repainted as PITSIDE boards)
- interlagos.glb: "Interlagos Circuit 2023 layout" (sponsor and credits boards repainted as PITSIDE boards)
- lemans.glb, lemans.2.glb, lemans.3.glb, lemans.road.bin: "(READ DESCRIPTION) Circuit de la Sarthe Le Mans"
  (https://sketchfab.com/3d-models/read-description-circuit-de-la-sarthe-le-mans-99a77cc2d7d44c1ab35982e4ac3d8974), its full
  version from the author's own download link; the 2017 layout kept (the sim's collision copy, the no-chicane Mulsanne,
  crowds, marshals and parked vehicles left out), sponsor and logo boards made flat colours (tools/glb_flatsigns.py), roadside detail simplified,
  textures cut to 256-1024 px (tools/circuit_model.py --texcap)
- nurburgring.glb, nurburgring.2.glb to .4.glb, nurburgring.road.bin.gz, nurburgring.line.json: "Nürburgring Gesamtstrecke
  1967 layout" (https://sketchfab.com/3d-models/nurburgring-gesamtstrecke-1967-layout-1e7f84b822bb447ea189023853c8ad35);
  half of the hedge cards and wooden posts left out (tools/glb_thinpieces.py), textures cut to 2048 px; test track; its
  period sponsor boards painted over in their own colours (tools/glb_paintrects.py, tools/nurburgring_signs.json)
