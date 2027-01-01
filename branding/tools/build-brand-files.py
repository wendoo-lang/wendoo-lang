"""Builds the Wendoo logo, mascot, eye and favicon files: SVGs, then PNG/ICO exports via headless Chrome.

Usage: python3 branding/tools/build-brand-files.py
Writes into the branding folder that holds this script. Needs Pillow and Google Chrome.
"""
import math,os,subprocess,tempfile,concurrent.futures as cf
from PIL import Image
OUT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); TMP=tempfile.mkdtemp(prefix='wendoo-brand-')
for d in('logo','mascot/moods','mascot/moods-on-grape','favicon','eye'): os.makedirs(f'{OUT}/{d}',exist_ok=True)
GRAPE,INK,PINK,MIST,W,K='#7B55F2','#1C0F42','#FFB9DE','#F4F1FB','#FFFFFF','#000000'
n=lambda v:f'{v:.2f}'.rstrip('0').rstrip('.')
def disc(x,y,r,cw=1): return f'M{n(x-r)} {n(y)}a{n(r)} {n(r)} 0 1 {cw} {n(2*r)} 0a{n(r)} {n(r)} 0 1 {cw} {n(-2*r)} 0z'
# ---- wordmark outlines: x-height 100, stroke 15, gap 10
S=15;a=S/2
def w_(x):
    q=36-a/2; ro,ri=q+a,q-a; cy=100-ro; d=''
    for o in(0,2*q):
        X=x+o; d+=f'M{n(X)} 0H{n(X+S)}V{n(cy)}A{n(ri)} {n(ri)} 0 0 0 {n(X+2*q)} {n(cy)}V0H{n(X+2*q+S)}V{n(cy)}A{n(ro)} {n(ro)} 0 0 1 {n(X)} {n(cy)}z'
    return d,4*q+S
def e_(x):
    t=math.radians(46);ri=50-S;qo=math.sqrt(2500-a*a);qi=math.sqrt(ri*ri-a*a);C,s=math.cos(t),math.sin(t);c=x+50
    return (f'M{n(c+qo)} {n(50+a)}A50 50 0 1 0 {n(c+50*C)} {n(50+50*s)}L{n(c+ri*C)} {n(50+ri*s)}A{ri} {ri} 0 0 1 {n(c-qi)} {n(50+a)}z'
            f'M{n(c-qi)} {n(50-a)}A{ri} {ri} 0 0 1 {n(c+qi)} {n(50-a)}z'),100
def n_(x):
    R=46;r=R-S
    return f'M{n(x)} 0H{n(x+S)}V{n(R-math.sqrt(R*R-(R-S)**2))}A{R} {R} 0 0 1 {n(x+2*R)} {R}V100H{n(x+2*R-S)}V{R}A{r} {r} 0 0 0 {n(x+S)} {R}V100H{n(x)}z',92
def d_(x): return disc(x+50,50,50)+disc(x+50,50,35,0)+f'M{n(x+100-S)} -46H{n(x+100)}V100H{n(x+100-S)}z',100
def word():
    x=0;out=[]
    for f in(w_,e_,n_,d_):
        d,wd=f(x); out.append(d); x+=wd+10
    k=(50-S)-15-5; dots=''
    for i in(0,108):
        out.append(disc(x+50+i,50,50)+disc(x+50+i,50,35,0)); dots+=disc(x+50+i+k*.94,50-k*.34,15)
    return out,dots,x+208
def svg(body,vb,title): return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{" ".join(n(v) for v in vb)}" role="img" aria-label="{title}"><title>{title}</title>{body}</svg>\n'
letters,dots,WW=word(); LVB=(0,-46,WW,146)
def logo(c,g): return svg(f'<g fill="{c}">'+''.join(f'<path {"fill-rule=%sevenodd%s "%(chr(34),chr(34)) if i==1 else ""}d="{d}"/>' for i,d in enumerate(letters))+f'</g><path fill="{g}" d="{dots}"/>',LVB,'Wendoo')
# ---- mascot
def gog(f):
    h=math.sqrt((50+f)**2-42**2);p=2100/(50+f);b=h*50/(50+f)
    return f'M{n(50+p)} {n(50-b)}A{f} {f} 0 0 0 {n(134-p)} {n(50-b)}A50 50 0 1 1 {n(134-p)} {n(50+b)}A{f} {f} 0 0 0 {n(50+p)} {n(50+b)}A50 50 0 1 1 {n(50+p)} {n(50-b)}z'
CUT=dict(master=dict(f=22,rx=78,top=-42,w=11,r=14,tip=(0,-24,31,-31),R=31,p=16,vb=(-8,-96,200,204)),small=dict(f=30,rx=80,top=-48,w=17,r=20,tip=(0,-18,30,-24),R=34,p=19,vb=(-4,-97,192,201)))
def mascot(gg,hd,ball,ink=INK,white=W,cut='master',l=(12,-3),r=None,tip=None,R=None,p=None,shut=None,title='Wendoo mascot',gap=None,vb=None):
    k=CUT[cut];t=tip or k['tip'];y=k['top'];R=R or k['R'];p=p or k['p'];r=r or l
    o=f'<path d="M92 {y+5}Q{n(92+t[0])} {n(y+t[1])} {n(92+t[2])} {n(y+t[3])}" fill="none" stroke="{hd}" stroke-width="{k["w"]}" stroke-linecap="round"/><circle cx="{n(92+t[2])}" cy="{n(y+t[3])}" r="{k["r"]}" fill="{ball}"/>'
    o+=f'<path fill="{hd}" d="M{92-k["rx"]} 50A{k["rx"]} {50-y} 0 0 1 {92+k["rx"]} 50z"/>'
    if gap: o+=f'<path fill="none" stroke="{gap}" stroke-width="9" d="{gog(k["f"])}"/>'
    o+=f'<path fill="{gg}" d="{gog(k["f"])}"/>'
    for cx,q in((52,l),(132,r)):
        if q=='happy' or q=='asleep':
            s=1 if q=='happy' else 0; yy=59 if s else 50; rr=22.3 if s else 26.4
            o+=f'<path d="M{cx-21} {yy}A{rr} {rr} 0 0 {s} {cx+21} {yy}" fill="none" stroke="{white}" stroke-width="10" stroke-linecap="round"/>'
        else:
            assert math.hypot(*q)+p<=R+.01,(title,q)
            o+=f'<circle cx="{cx}" cy="50" r="{R}" fill="{white}"/><circle cx="{n(cx+q[0])}" cy="{n(50+q[1])}" r="{p}" fill="{ink}"/>'
    return svg(o,vb or k['vb'],title)
def mono(c,bg):  # true transparency: shapes are cut out with a mask
    k=CUT['master'];t=k['tip'];y=k['top'];vb=k['vb'];R=f'x="{vb[0]}" y="{vb[1]}" width="{vb[2]}" height="{vb[3]}"'
    eyes=''.join(f'<circle cx="{x}" cy="50" r="31" fill="#000"/><circle cx="{x+12}" cy="47" r="16" fill="#fff"/>' for x in(52,132))
    m=f'<mask id="m" maskUnits="userSpaceOnUse" {R}><rect {R} fill="#fff"/><path fill="#fff" stroke="#000" stroke-width="9" d="{gog(22)}"/><path fill="#fff" d="{gog(22)}"/>{eyes}</mask>'
    b=f'<g mask="url(#m)" fill="{c}"><path d="M92 {y+5}Q92 {y+t[1]} {92+t[2]} {y+t[3]}" fill="none" stroke="{c}" stroke-width="11" stroke-linecap="round"/><circle cx="{92+t[2]}" cy="{y+t[3]}" r="14"/><path d="M14 50A78 92 0 0 1 170 50z"/><path d="{gog(22)}"/></g>'
    return svg(m+b,vb,'Wendoo mascot')
def fav(rx): return svg(f'<rect width="32" height="32" rx="{rx}" fill="{GRAPE}"/><circle cx="16" cy="16" r="11" fill="{W}"/><circle cx="19" cy="15" r="5.8" fill="{INK}"/>',(0,0,32,32),'Wendoo')
def eye(c): return svg(f'<path fill="{c}" fill-rule="evenodd" d="{disc(12,12,10.5)+disc(12,12,8)+disc(14.1,11.3,4)}"/>',(0,0,24,24),'Wendoo')
F={}
F['logo/wendoo-logo']=logo(INK,GRAPE); F['logo/wendoo-logo-on-dark']=logo(W,PINK);
F['logo/wendoo-logo-black']=logo(K,K); F['logo/wendoo-logo-white']=logo(W,W); F['logo/wendoo-logo-currentcolor']=logo('currentColor','currentColor')
L,G,D=(INK,GRAPE,INK),(INK,PINK,PINK),(PINK,GRAPE,PINK)
F['mascot/wendoo-mascot']=mascot(*L); F['mascot/wendoo-mascot-on-grape']=mascot(*G); F['mascot/wendoo-mascot-on-dark']=mascot(*D)
for s,c in(('',L),('-on-grape',G),('-on-dark',D)): F['mascot/wendoo-mascot-small'+s]=mascot(*c,cut='small',l=(11,-3))
F['mascot/wendoo-mascot-black']=mono(K,W); F['mascot/wendoo-mascot-white']=mono(W,K)
TV=(-8,-112,200,220)
for m,q in dict(waiting=dict(l=(0,0),tip=(0,-16,0,-33)),left=dict(l=(-12,-3),tip=(0,-24,-31,-31)),right=dict(l=(12,-3)),thinking=dict(l=(7,-14),p=14,tip=(28,-10,4,-38)),surprised=dict(l=(0,0),p=11,R=35,tip=(0,-24,0,-46)),working=dict(l=(-8,10),tip=(0,-26,-30,-25)),done=dict(l='happy',tip=(-2,-26,-24,-34)),asleep=dict(l='asleep',tip=(18,-36,48,-6))).items():
    for s,c in(('',L),('-on-grape',G)): F[f'mascot/moods{s}/{m}']=mascot(*c,**q,title='Wendoo mascot, '+m,vb=TV)
for s,c in(('black',K),('white',W),('currentcolor','currentColor')): F['eye/wendoo-eye-'+s]=eye(c)
F['favicon/favicon']=fav(7.5); F['favicon/app-icon-square']=fav(0)
for k,v in F.items(): open(f'{OUT}/{k}.svg','w').write(v)
# ---- exports
CH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
def shot(j):
    i,(k,width,dst)=j; vb=[float(v) for v in F[k].split('viewBox="')[1].split('"')[0].split()]; h=round(width*vb[3]/vb[2])
    html=f'{TMP}/{i}.html'; open(html,'w').write(f'<body style="margin:0;background:transparent">{F[k].replace("<svg ",f"<svg style=%sdisplay:block;width:{width}px;height:{h}px%s "%(chr(34),chr(34)),1)}</body>')
    subprocess.run([CH,'--headless=new','--disable-gpu','--hide-scrollbars','--default-background-color=00000000',f'--user-data-dir={TMP}/p{i%4}',f'--window-size={max(width,500)},{h}',f'--screenshot={dst}','file://'+html],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=50)
    im=Image.open(dst).convert('RGBA').crop((0,0,width,h)); im.save(dst,optimize=True)
J=[(k,1600,f'{OUT}/{k}.png') for k in('logo/wendoo-logo','logo/wendoo-logo-on-dark','logo/wendoo-logo-black','logo/wendoo-logo-white')]
J+=[(k,1024,f'{OUT}/{k}.png') for k in('mascot/wendoo-mascot','mascot/wendoo-mascot-on-grape','mascot/wendoo-mascot-on-dark','mascot/wendoo-mascot-black','mascot/wendoo-mascot-white')]
J+=[('favicon/favicon',1024,TMP+'/fav.png'),('favicon/app-icon-square',1024,TMP+'/sq.png')]
lanes=[[x for x in enumerate(J) if x[0]%4==i] for i in range(4)]
with cf.ThreadPoolExecutor(4) as ex: list(ex.map(lambda L_:[shot(x) for x in L_],lanes))
f=Image.open(TMP+'/fav.png');q=Image.open(TMP+'/sq.png').convert('RGB')
for s in(16,32,48,192,256,512): f.resize((s,s),Image.BOX if 1024%s==0 else Image.LANCZOS).save(f'{OUT}/favicon/favicon-{s}.png',optimize=True)
f.resize((48,48),Image.LANCZOS).save(f'{OUT}/favicon/favicon.ico',sizes=[(16,16),(32,32),(48,48)])
q.resize((180,180),Image.LANCZOS).save(f'{OUT}/favicon/apple-touch-icon.png',optimize=True); q.save(f'{OUT}/favicon/app-icon-1024.png',optimize=True)
