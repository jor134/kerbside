// Lines a real timing lap (tools/<circuit>_lap_<year>.txt, "x,y;..." metres from OpenF1) up with a model road grid the way the app does, prints the fit and writes the lap in model metres to /tmp/yas_model_pts.json.
// usage: node tools/fit_real_lap.js public/models/circuits/<name>.road.bin
const fs=require('fs'); const s=fs.readFileSync('/home/claude/kerbside/public/index.html','utf8');
const grab=n=>{const i=s.indexOf('function '+n+'(');let d=0,j=s.indexOf('{',i);for(;;j++){if(s[j]=='{')d++;else if(s[j]=='}'&&--d==0)break;}return s.slice(i,j+1)};
eval(grab('readRoadGrid')+';async '+grab('fitCircuitModel')+';globalThis.readRoadGrid=readRoadGrid;globalThis.fitCircuitModel=fitCircuitModel;');
(async()=>{
const b=fs.readFileSync(process.argv[2]); const G=readRoadGrid(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
let p=fs.readFileSync(process.env.LAP || '/home/claude/kerbside/tools/yasmarina_lap_2025.txt','utf8').trim().split(';').map(q=>q.split(',').map(Number));
// densify to ~4 m
const pts=[]; for(let i=0;i<p.length;i++){const a=p[i],c=p[(i+1)%p.length];const n=Math.max(1,Math.round(Math.hypot(c[0]-a[0],c[1]-a[1])/4));for(let k=0;k<n;k++)pts.push({x:a[0]+(c[0]-a[0])*k/n,z:-(a[1]+(c[1]-a[1])*k/n),y:0});}
const scales=process.argv[3]?process.argv[3].split(',').map(Number):undefined;
const F=await fitCircuitModel({N:pts.length,pts},G,null,scales);
const c=Math.cos(F.th),sn=Math.sin(F.th);
const mp=p=>{const dx=(p.x-F.tx)/F.s,dz=(p.z-F.tz)/F.s;return [F.refl*(c*dx+sn*dz),-sn*dx+c*dz];};
const offs=pts.map(p=>{const m=mp(p);return G.sdAt(m[0],m[1])/10;});
const bad=[];offs.forEach((o,i)=>{if(o>12&&i%4==0){const m=mp(pts[i]);bad.push([i*4,Math.round(m[0]),Math.round(m[1]),Math.round(o)].join(','));}});
console.log('bad',bad.join(' '));
console.log('s',F.s.toFixed(3),'refl',F.refl,'th',F.th.toFixed(2),'tx',F.tx.toFixed(1),'tz',F.tz.toFixed(1),'on',F.on.toFixed(2),'off',F.off.toFixed(1));
fs.writeFileSync('/tmp/yas_model_pts.json',JSON.stringify(pts.map(mp)));
})();
