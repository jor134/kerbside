"""Bake the oasis camel (a skinned model with an idle animation, in "Oasis" by arloopa) into camel.bin for rally.js:
the idle sampled at 8 fps, scaled to 2.3 m at the hump, feet on y = 0, head towards +z; its first frame whole, then per
frame only the vertices that move. Also writes camel.jpg, its texture (1024 px).
  python3 tools/rally_camel.py oasis.glb [public/models/desert]
"""
import json, struct, io, os, sys
import numpy as np
from PIL import Image
f = sys.argv[1]; OUT = sys.argv[2] if len(sys.argv) > 2 else 'public/models/desert'
b=open(f,'rb').read(); L=struct.unpack('<I',b[12:16])[0]; j=json.loads(b[20:20+L]); B=b[20+L+8:]
DT={5120:np.int8,5121:np.uint8,5122:np.int16,5123:np.uint16,5125:np.uint32,5126:np.float32}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def acc(i):
    a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]; dt=np.dtype(DT[a['componentType']]); n=NC[a['type']]
    o=bv.get('byteOffset',0)+a.get('byteOffset',0); st=bv.get('byteStride',dt.itemsize*n)
    raw=np.frombuffer(B,np.uint8,st*(a['count']-1)+dt.itemsize*n,o)
    out=np.lib.stride_tricks.as_strided(raw,(a['count'],dt.itemsize*n),(st,1)).copy().view(dt).reshape(a['count'],n)
    if a.get('normalized') and dt.kind in 'iu': out=out.astype(np.float32)/np.iinfo(dt).max
    return out
N=j['nodes']
def q2m(q):
    x,y,z,w=q; return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
def trs(nd,ov):
    if 'matrix' in nd and not ov: return np.array(nd['matrix']).reshape(4,4).T
    t=ov.get('translation',nd.get('translation',[0,0,0])); r=ov.get('rotation',nd.get('rotation',[0,0,0,1])); s=ov.get('scale',nd.get('scale',[1,1,1]))
    M=np.eye(4); M[:3,:3]=q2m(r)*np.array(s); M[:3,3]=t; return M
par={}
for i,n in enumerate(N):
    for c in n.get('children',[]): par[c]=i
an=j['animations'][0]; ch=[]
for c in an['channels']:
    s=an['samplers'][c['sampler']]; ch.append((c['target']['node'],c['target']['path'],acc(s['input'])[:,0],acc(s['output'])))
T=max(c[2][-1] for c in ch)
def pose(t):
    ov={}
    for nd,path,ti,vo in ch:
        k=np.searchsorted(ti,t); 
        if k<=0: v=vo[0]
        elif k>=len(ti): v=vo[-1]
        else:
            u=(t-ti[k-1])/(ti[k]-ti[k-1]); a,b2=vo[k-1],vo[k]
            if path=='rotation':
                if np.dot(a,b2)<0: b2=-b2
                v=a*(1-u)+b2*u; v=v/np.linalg.norm(v)
            else: v=a*(1-u)+b2*u
        ov.setdefault(nd,{})[path]=v
    cache={}
    def W(i):
        if i in cache: return cache[i]
        m=trs(N[i],ov.get(i,{}))
        if i in par: m=W(par[i])@m
        cache[i]=m; return m
    return W
skin=j['skins'][0]; J=skin['joints']; IBM=acc(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
mi=[i for i,n in enumerate(N) if 'skin' in n][0]; prim=j['meshes'][N[mi]['mesh']]['primitives'][0]
P=acc(prim['attributes']['POSITION']).astype(np.float64); Nn=acc(prim['attributes']['NORMAL']).astype(np.float64)
JI=acc(prim['attributes']['JOINTS_0']).astype(int); WT=acc(prim['attributes']['WEIGHTS_0']).astype(np.float64); WT/=WT.sum(1,keepdims=True)
I=acc(prim['indices']).reshape(-1); UV=acc(prim['attributes']['TEXCOORD_0'])
print('verts',len(P),'tris',len(I)//3,'anim',T,'s')
def skinned(t):
    W=pose(t); S=np.array([W(J[k])@IBM[k] for k in range(len(J))])
    M=np.einsum('vk,vkij->vij',WT,S[JI])
    p=np.einsum('vij,vj->vi',M[:,:3,:3],P)+M[:,:3,3]
    n=np.einsum('vij,vj->vi',M[:,:3,:3],Nn); n/=np.linalg.norm(n,axis=1,keepdims=True)
    return p,n
fps=8; nf=int(round(T*fps)); frames=[skinned(k/fps) for k in range(nf)]
Pf=np.array([f[0] for f in frames]); Nf=np.array([f[1] for f in frames])
lo=Pf.reshape(-1,3).min(0); hi=Pf.reshape(-1,3).max(0)
# axes: find long horizontal axis
print('size',(hi-lo))
mv=np.abs(Pf-Pf[0]).max((0,2)); h=hi[1]-lo[1]
print('frames',nf,'moving verts (>0.5% height)',(mv>h*0.005).sum(),'of',len(P),'loop gap',np.abs(Pf[0]-skinned(T)[0]).max()/h)

k=2.3/(hi[1]-lo[1]); ctr=np.array([(lo[0]+hi[0])/2,lo[1],(lo[2]+hi[2])/2])
Pf=(Pf-ctr)*k
top=Pf[0][np.argmax(Pf[0][:,1])]
# the head is at -z in the source: half a turn round y puts it at +z (a turn, so the winding holds)
Pf[:,:,[0,2]]*=-1; Nf[:,:,[0,2]]*=-1
lo2=Pf.reshape(-1,3).min(0); hi2=Pf.reshape(-1,3).max(0); print('size m',(hi2-lo2).round(2),'head z',Pf[0][np.argmax(Pf[0][:,1])][2].round(2))
h=hi2[1]-lo2[1]; mv=np.where(np.abs(Pf-Pf[0]).max((0,2))>h*0.004)[0]
q=lambda P:np.round((P-lo2)/(hi2-lo2)*65535).astype(np.uint16)
qn=lambda N:np.round(N*127).astype(np.int8)
nv,nt,nm,nf=len(Pf[0]),len(I)//3,len(mv),len(Pf)
hdr=struct.pack('<4i6f',nv,nt,nm,nf,*lo2,*hi2)
body=[q(Pf[0]).tobytes(),qn(Nf[0]).tobytes()+b'\0'*((-nv*3)%4),UV.astype(np.float32).tobytes(),I.astype(np.uint16).tobytes()+b'\0'*((-nt*3*2)%4),mv.astype(np.uint16).tobytes()+b'\0'*((-nm*2)%4)]
for f in range(nf): body.append(q(Pf[f][mv]).tobytes()+b'\0'*((-nm*6)%4)); body.append(qn(Nf[f][mv]).tobytes()+b'\0'*((-nm*3)%4))
out=hdr+b''.join(body); open(os.path.join(OUT, 'camel.bin'),'wb').write(out); print('bytes',len(out),'moving',nm,'frames',nf)
# texture
m=[x for x in j['materials'] if x.get('name')=='material'][0]; ti=m['pbrMetallicRoughness']['baseColorTexture']['index']; im=j['textures'][ti]['source']
bv=j['bufferViews'][j['images'][im]['bufferView']]; o=bv.get('byteOffset',0)
img=Image.open(io.BytesIO(B[o:o+bv['byteLength']])).convert('RGB'); print('tex',img.size); img.thumbnail((1024,1024)); img.save(os.path.join(OUT, 'camel.jpg'),quality=85)
