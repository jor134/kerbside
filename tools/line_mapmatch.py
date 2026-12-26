# model racing line by map-matching the real timing line onto the model road's skeleton
import numpy as np,struct,json,sys,os
from skimage.morphology import skeletonize
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
rb,ptsf,out=sys.argv[1:4]
g=open(rb,'rb').read(); nx,nz,cm,_=struct.unpack_from('<4i',g,0); x0,z0=struct.unpack_from('<2f',g,16); C=cm/100
sd=np.frombuffer(g,'<i2',nx*nz,32).reshape(nz,nx)/10
W=np.frombuffer(g,np.uint8,nx*nz,32+4*nx*nz).reshape(nz,nx) if _==1 else np.zeros((nz,nx),np.uint8)  # the model's walls: never traced through (Monaco's hairpin)
sk=skeletonize((sd<=0)&(W==0))
from scipy import ndimage as _nd
_l,_n=_nd.label(sk,structure=np.ones((3,3))); sk=_l==(1+int(np.argmax(np.bincount(_l.ravel())[1:])))  # the main road only: stray bits of surface can't be joined to anything
ks,is_=np.nonzero(sk); n=len(ks); idx=-np.ones(sk.shape,int); idx[ks,is_]=np.arange(n)
r=[];c=[];w=[]
for dk in (-1,0,1):
  for di in (-1,0,1):
    if dk==0 and di==0: continue
    k2,i2=ks+dk,is_+di; ok=(k2>=0)&(k2<nz)&(i2>=0)&(i2<nx); ok[ok]&=sk[k2[ok],i2[ok]]
    r+=list(np.arange(n)[ok]); c+=list(idx[k2[ok],i2[ok]]); w+=[np.hypot(dk,di)*C]*int(ok.sum())
Gs=coo_matrix((w,(r,c)),shape=(n,n)).tocsr()
xy=np.c_[x0+(is_+0.5)*C, z0+(ks+0.5)*C]; tree=cKDTree(xy)
P=np.array(json.load(open(ptsf)))
P=P[::10]  # every ~40 m
_,m=tree.query(P)
path=[]
for a,b in zip(m,np.r_[m[1:],m[:1]]):
    d,pred=dijkstra(Gs,indices=a,return_predecessors=True,limit=float(os.environ.get("LIMIT","400")))
    if not np.isfinite(d[b]): print('gap'); path.append(a); continue
    seg=[b]; 
    while seg[-1]!=a: seg.append(pred[seg[-1]])
    path+=seg[::-1][:-1]
pts=xy[path]
for _ in range(15): pts=0.25*np.roll(pts,1,0)+0.5*pts+0.25*np.roll(pts,-1,0)
seg=np.r_[0,np.cumsum(np.linalg.norm(np.diff(np.r_[pts,pts[:1]],axis=0),axis=1))]; L=seg[-1]
s=np.arange(0,L,4.0); cl=np.r_[pts,pts[:1]]
o=np.c_[np.interp(s,seg,cl[:,0]),np.interp(s,seg,cl[:,1])]
json.dump({'pts':[round(float(v),2) for v in o.ravel()],'length':round(float(L),1)},open(out,'w'))
print('line %.0f m, %d points'%(L,len(o)))
from PIL import Image, ImageDraw
im=Image.fromarray(((sd<=0)*150).astype(np.uint8)).convert('RGB'); dr=ImageDraw.Draw(im)
dr.line([((x-x0)/C,(z-z0)/C) for x,z in o],fill=(0,255,0),width=2); im.save(out+'.png')
