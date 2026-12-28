/* ==========================================================================
   harshithm.com
   "Voxel canyon": the page header, a block-built Grand Canyon. A day lasts 90
   seconds: sunset, night with a moon and torches, then sunrise. Add ?t=30 to
   the address to start 30 seconds in.
   WebGL2, no libraries, no network.

   How it works
   - BAKE draws the canyon once as a height map: a winding river, terraced
     cliffs and three buttes. SHADOW finds, for every point, the lowest height
     that still sees the sun. That one number gives both the cast shadows and
     the light shafts.
   - SCENE walks each pixel's ray through a grid of columns until it hits a
     block, then lights it and adds haze.
   - POST adds glow and color, then fades the bottom of the picture to
     transparent. The stars start where the canyon ends.

   The still image (scene-poster-*.webp) is the first paint. It stays if WebGL2
   is missing, if the GPU is too slow, or if the visitor asked for less motion.
   ========================================================================== */

(function () {
"use strict";

const art = document.querySelector(".scene-art");
const canvas = document.querySelector(".scene-canvas");
if (!art || !canvas) return;
if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true });
if (!gl) return;
if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return;
const parallel = gl.getExtension("KHR_parallel_shader_compile");

const VERT = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;

const HEAD = `#version 300 es
precision highp float;precision highp sampler2D;
#define MAPO vec2(-24.,-4.)
#define MAPS 48.
#define WATER .05
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
 return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
const mat2 R=mat2(.8,.6,-.6,.8);
float fbm(vec2 p,int o){float a=.5,s=0.;for(int i=0;i<o;i++){s+=a*ns(p);p=R*p*2.03+7.1;a*=.5;}return s;}
float ridge(vec2 p,int o){float a=.5,s=0.,w=1.;for(int i=0;i<o;i++){float n=1.-abs(2.*ns(p)-1.);n*=n;s+=a*n*w;w=clamp(n*1.6,0.,1.);p=R*p*2.07+3.7;a*=.5;}return s;}
`;

const BAKE = HEAD + `out vec4 o;
float riverX(float z){return 1.5*sin(z*.21-.35)+.75*sin(z*.43+1.1)-.15;}
float tier(float t){
 float y=mix(-.12,.42,smoothstep(0.,.05,t));
 y+=.22*clamp((t-.05)/.21,0.,1.);
 y+=.72*smoothstep(.26,.30,t);
 y+=.22*clamp((t-.30)/.14,0.,1.);
 y+=.24*smoothstep(.44,.46,t);
 y+=.20*clamp((t-.46)/.14,0.,1.);
 y+=.26*smoothstep(.60,.62,t);
 y+=.26*clamp((t-.62)/.13,0.,1.);
 y+=.62*smoothstep(.75,.785,t);
 y+=.12*clamp((t-.785)/.10,0.,1.);
 y+=.24*smoothstep(.885,.90,t);
 return y;}
float H(vec2 p){
 float d=abs(p.x-riverX(p.y));
 float away=smoothstep(.7,3.6,d);
 vec2 w=p+vec2(fbm(p*.5,3),fbm(p*.5+9.,3))*1.1;
 float big=fbm(w*.23+vec2(3.1,1.7),4)-.47;
 float gul=ridge(w*.42+2.,4);
 float fl=ridge(w*1.7,3);
 float D=d-.62+big*7.5*away-gul*2.0*smoothstep(.35,2.4,d)-fl*.34*smoothstep(.1,1.,d);
 D+=(fbm(p*5.,3)-.45)*.16;
 float cr=ridge(w*4.3+5.,3);D-=cr*cr*.42*smoothstep(.3,1.4,d);
 D-=.10*step(.55,ns(p*7.))*smoothstep(.3,1.,d);
 float t=D/7.6+.10*smoothstep(.5,3.,d);
 float te=0.;vec2 wb=p+(vec2(fbm(p*1.3,4),fbm(p*1.3+5.,4))-.47)*1.5;
 te=max(te,1.02-length((wb-vec2(3.4,19.))*vec2(.55,.38))*.62);
 te=max(te,1.06-length((wb-vec2(-4.6,25.))*vec2(.42,.36))*.52);
 te=max(te,1.00-length((wb-vec2(2.2,33.))*vec2(.40,.45))*.50);
 t=max(t,te);
 float y=tier(t);
 y+=(fbm(p*.16+4.,3)-.45)*1.3*smoothstep(.55,1.1,t);
 y+=(fbm(p*3.,4)-.5)*.09*smoothstep(.02,.2,t);
 return y;}
void main(){o=vec4(H(MAPO+gl_FragCoord.xy/1024.*MAPS),0.,0.,1.);}`;

const SHADOW = HEAD + `uniform sampler2D T;uniform vec3 L;out vec4 o;
void main(){vec2 p=MAPO+gl_FragCoord.xy/512.*MAPS;float m=-9.,t=.06;
 for(int i=0;i<150;i++){vec2 q=p+L.xz*t;m=max(m,textureLod(T,(q-MAPO)/MAPS,0.).r-L.y*t);t+=.035+t*.028;}
 o=vec4(m,0,0,1);}`;

const SCENE = HEAD + `uniform sampler2D T,S;uniform vec2 res;uniform float time,elev;uniform vec3 L,SD;out vec4 o;
const float FAR=52.;
vec2 uvm(vec2 p){return (p-MAPO)/MAPS;}
float shH(vec2 p){return textureLod(S,uvm(p),0.).r;}
float hg(float c,float g){float k=1.+g*g-2.*g*c;return (1.-g*g)/(k*sqrt(k));}
// Light for this moment. elev is the sun's height: day above 0, night below.
vec3 SUN,AMB,HAZE,HOT;float day,glow,beam;
const vec3 MOON=normalize(vec3(.21,.215,1.));
void setLight(){
 day=smoothstep(-.085,.035,elev);glow=smoothstep(-.10,.03,elev);
 float up=smoothstep(-.035,.03,elev),low=1.-smoothstep(.0,.12,elev);
 beam=up+1.-smoothstep(-.085,-.045,elev);   // zero while sun and moon swap
 SUN=mix(vec3(1.,.44,.18)*2.2,vec3(1.,.25,.085)*2.0,low)*up+vec3(.40,.60,1.05)*.80*(1.-smoothstep(-.085,-.045,elev));
 AMB=mix(vec3(.034,.055,.125),mix(vec3(.135,.100,.195),vec3(.105,.070,.165),low),day);
 HAZE=mix(vec3(.018,.030,.068),vec3(.17,.062,.085),day);
 HOT=mix(vec3(.050,.042,.080),mix(vec3(.95,.33,.10),vec3(1.05,.25,.075),low),glow);}
vec3 hazeCol(vec3 rd){float s=max(dot(normalize(rd.xz),normalize(SD.xz)),0.);return mix(HAZE,HOT,pow(s,7.));}
vec3 sky(vec3 rd,bool disc){
 float y=max(rd.y,0.),s=max(dot(rd,SD),0.);vec3 c;
 c=mix(vec3(.90,.30,.10),vec3(.36,.088,.115),smoothstep(0.,.19,y));
 c=mix(c,vec3(.062,.030,.085),smoothstep(.10,.46,y));
 c=mix(c,vec3(.20,.070,.105),(1.-pow(s,3.))*.45*(1.-smoothstep(.0,.35,y)));
 vec3 nt=mix(vec3(.034,.046,.105),vec3(.006,.010,.032),smoothstep(0.,.34,y));
 nt+=vec3(.42,.13,.05)*glow*exp(-y*15.);
 c=mix(nt,c,day);
 c+=(vec3(1.4,.50,.13)*pow(s,16.)*.42+vec3(2.2,1.0,.34)*pow(s,150.)*.8)*glow;
 vec2 q=rd.xz/(rd.y+.10);q.x+=time*.034;
 float a=fbm(vec2(q.x*.42,q.y*1.15)+fbm(q*.5+time*.006,3)*1.4,6);
 float cl=smoothstep(.47,.80,a)*smoothstep(.015,.10,y);
 float ed=smoothstep(.47,.60,a)-smoothstep(.58,.85,a);
 vec3 cc=mix(vec3(.15,.050,.085),vec3(1.55,.42,.13),clamp(ed*.8+pow(s,8.)*.8,0.,1.));
 cc=mix(vec3(.030,.038,.080)*(1.+ed),cc,day);
 float st=(1.-smoothstep(-.07,.045,elev))*(1.-cl*.85)*smoothstep(.015,.13,y);
 if(st>0.){
  vec2 u=vec2(atan(rd.x,rd.z),rd.y);
  float ax=(u.x+.06)*.86-(u.y-.18)*.55,al=(u.x+.06)*.55+(u.y-.18)*.86;
  float mw=exp(-ax*ax*30.);
  c+=st*mw*vec3(.13,.14,.27)*pow(fbm(vec2(ax*7.,al*3.)+3.,4),1.5);
  if(disc){for(int k=0;k<2;k++){vec2 g=u*(105.+float(k)*85.),i=floor(g),f=abs(fract(g)-.5);float e=h2(i+float(k)*31.);
   if(e>.955-.07*mw){float b=pow(h2(i+2.),5.)*2.6+.16;float z=.10+.10*h2(i+4.);      // square stars
    c+=st*b*(1.-smoothstep(z,z+.09,max(f.x,f.y)))*mix(vec3(1.,.78,.6),vec3(.72,.85,1.2),h2(i+7.))*(.65+.35*sin(time*(1.+2.*e)+e*90.));}}
   // a shooting star now and then
   float m=floor(time/7.),mt=fract(time/7.)*7.;vec2 h=vec2(-.35+.6*h1(m),.27+.03*h1(m+3.)),v=normalize(vec2(1.,-.38));
   vec2 w=u-h-v*mt*.55;float ln=dot(w,-v),of=abs(dot(w,vec2(-v.y,v.x)));
   c+=st*vec3(1.6,1.8,2.4)*step(0.,ln)*exp(-ln*22.)*smoothstep(.0022,.0006,of)*smoothstep(.9,.5,mt);}
 }
 c=mix(c,cc,cl*.80);
 float mo=1.-smoothstep(-.09,-.03,elev),md=dot(rd,MOON);
 c+=mo*vec3(.10,.14,.24)*pow(max(md,0.),60.)*1.1;
 if(disc){vec2 k=abs(vec2(rd.x/rd.z-MOON.x/MOON.z,rd.y/rd.z-MOON.y/MOON.z));   // square moon
  float mk=1.-smoothstep(.0205,.0215,max(k.x,k.y));vec2 t=floor((vec2(rd.x/rd.z-MOON.x/MOON.z,rd.y/rd.z-MOON.y/MOON.z)+.021)/.00525);
  c=mix(c,vec3(1.5,1.7,2.1)*(.72+.28*step(.35,h2(t+5.))),mk*mo*(1.-cl*.6));
  c+=glow*vec3(30.,20.,10.)*smoothstep(.99945,.99965,dot(rd,SD))*(1.-cl*.6);}
 return c;}
vec3 strata(vec3 p,vec3 n){
 float y=p.y+(fbm(p.xz*.6,3)-.5)*.16;
 vec3 c=vec3(.17,.105,.095);
 c=mix(c,vec3(.33,.25,.17),smoothstep(.36,.44,y));
 c=mix(c,vec3(.56,.20,.105),smoothstep(.62,.70,y));
 c=mix(c,vec3(.50,.155,.09),smoothstep(1.35,1.45,y));
 c=mix(c,vec3(.60,.225,.12),smoothstep(1.85,1.95,y));
 c=mix(c,vec3(.45,.12,.075),smoothstep(2.15,2.3,y));
 c=mix(c,vec3(.60,.36,.20),smoothstep(2.52,2.62,y));
 c=mix(c,vec3(.46,.27,.165),smoothstep(3.1,3.25,y));
 float b=n1(y*17.)*.55+n1(y*43.+3.)*.3+n1(y*97.)*.15;
 float cliff=smoothstep(.85,.45,n.y);
 c*=mix(1.,.34+1.2*b,cliff);
 float st=ns(vec2(p.x*9.+p.z*9.,y*1.1));c*=mix(1.,.62+.62*st,cliff);
 float ck=ns(vec2((p.x+p.z)*23.,y*2.6)),ck2=ns(vec2((p.x-p.z)*41.+7.,y*6.));c*=1.-cliff*(.55*smoothstep(.70,.86,ck)+.35*smoothstep(.72,.88,ck2));
 float flat_=smoothstep(.72,.93,n.y);
 vec3 dust=mix(c*1.05,vec3(.30,.215,.135),.55)*(.75+.5*fbm(p.xz*7.,3));
 c=mix(c,dust,flat_);
 c*=1.-.55*flat_*smoothstep(.68,.80,ns(p.xz*38.));
 return c;}
float occ(vec3 p){float a=textureLod(T,uvm(p.xz),3.).r,b=textureLod(T,uvm(p.xz),5.5).r;
 return clamp(.72+(p.y-a)*.9,.18,1.)*clamp(.80+(p.y-b)*.30,.30,1.1);}
void main(){
 setLight();
 vec2 uv=(gl_FragCoord.xy-.5*res)/res.y;float asp=res.x/res.y;
 float foc=asp<1.2?.84:1.16;
 vec3 ro=vec3(-.55,2.12,-.6);          // the camera never moves
 float yaw=.03;
 vec3 rd=normalize(vec3(uv.x,uv.y-.135,foc));rd.xz=mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw))*rd.xz;
 float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec3 col;float depth=FAR;
 const float C=.17;
 vec2 cell=floor(ro.xz/C),stp=sign(rd.xz),inv=1./max(abs(rd.xz),1e-5);
 vec2 tm=((cell+step(0.,rd.xz))*C-ro.xz)/(rd.xz+1e-6*stp);vec2 dt=C*inv;float t=0.;vec3 n=vec3(0,1,0);bool hit=false;float top=0.;
 for(int i=0;i<460;i++){
  top=floor(textureLod(T,uvm((cell+.5)*C),2.).r/C+.5)*C;bool wat=top<=C*.9;if(wat)top=C*.45;
  float tn=min(tm.x,tm.y);float yi=ro.y+rd.y*t;
  if(yi<top){hit=true;break;}
  float yo=ro.y+rd.y*tn;
  if(yo<top){t=(top-ro.y)/rd.y;n=vec3(0,1,0);hit=true;break;}
  if(t>FAR||(yo>5.&&rd.y>0.))break;
  t=tn;if(tm.x<tm.y){tm.x+=dt.x;cell.x+=stp.x;n=vec3(-stp.x,0,0);}else{tm.y+=dt.y;cell.y+=stp.y;n=vec3(0,0,-stp.y);}
 }
 if(hit){vec3 p=ro+rd*t;depth=t;vec3 id=vec3(cell,floor((p.y-1e-3)/C));vec3 pc=vec3((cell+.5)*C,0.);
  float r=h2(id.xy+id.z*17.);vec3 q=vec3(pc.x,(id.z+.5)*C,pc.y);
  vec3 alb=strata(q,vec3(1,0,0))*(.82+.36*r);
  bool wat=top<C*.5;
  if(n.y>.5&&!wat&&q.y>.5){float g=ns(q.xz*.9);alb=mix(alb,vec3(.30,.27,.11),.55*smoothstep(.45,.6,g));}
  float sh=smoothstep(-.03,.06,p.y+.03-shH(q.xz+n.xz*C));
  vec3 l=SUN*max(dot(n,L),0.)*sh+AMB*(n.y>.5?1.:(abs(n.x)>.5?.75:1.05))*occ(vec3(q.x,p.y,q.z)*1.)+vec3(.9,.36,.2)*(abs(n.z)>.5?.26:.07)*day;
  vec2 f=n.y>.5?fract(p.xz/C):vec2(fract((abs(n.x)>.5?p.z:p.x)/C),fract(p.y/C));
  vec2 ee=min(f,1.-f);float ed=smoothstep(0.,.10,min(ee.x,ee.y));
  col=alb*l*mix(1.,mix(.72,1.,ed),exp(-t*.13));
  // torches: a few blocks on the ledges light up after sunset
  float tq=h2(cell+3.7);
  if(!wat&&tq>.991&&t>3.6&&t<26.&&p.y>top-C*1.01&&top>.45&&top<2.7){
   float on=smoothstep(.02,-.05,elev+.03*(h2(cell+9.)-.5));
   col+=vec3(5.2,2.0,.50)*on*(.80+.20*sin(time*(5.+4.*h2(cell+1.))+tq*900.))*exp(-t*.03);}
  if(wat){                                   // slow waves that travel downriver
   vec3 rr=reflect(rd,vec3(0,1,0));
   float w=.6*ns(cell*vec2(.16,.42)+vec2(0,time*.75))+.4*ns(cell*vec2(.37,.83)+vec2(time*.12,time*1.2));
   float g=pow(max(dot(normalize(rr.xz),normalize(SD.xz)),0.),24.);
   float gm=pow(max(dot(normalize(rr.xz),normalize(MOON.xz)),0.),60.);
   col=sky(rr,false)*(.26+.18*w)+HOT*g*glow*(.06+.42*w*w)+vec3(.30,.40,.62)*gm*(1.-glow)*(.06+.35*w*w);}
 }else col=sky(rd,true);
 {float te=min(depth,FAR);const int N=26;float dt=te/float(N),T0=1.;vec3 acc=vec3(0.);float ph=.35+.65*hg(dot(rd,SD),.62)*.32;
  vec3 hz=hazeCol(rd);
  for(int i=0;i<N;i++){float tt=(float(i)+ign)*dt;vec3 q=ro+rd*tt;
   float den=.010+.046*exp(-max(q.y-.1,0.)*1.5);
   den*=.65+.7*ns(q.xz*.5+vec2(time*.05,0.));den*=smoothstep(1.5,9.,tt);
   float s=beam*smoothstep(-.05,.25,q.y-shH(q.xz));
   vec3 em=hz*(.38+1.05*s*ph)+AMB*.07;float a=exp(-den*dt);acc+=T0*(1.-a)*em;T0*=a;}
  if(depth>=FAR)T0=mix(1.,T0,exp(-max(rd.y,0.)*22.));
  if(depth>=FAR)acc*=exp(-max(rd.y,0.)*22.);
  col=col*T0+acc;}
 o=vec4(max(col,0.),depth);}`;

const POST = HEAD + `uniform sampler2D C;uniform vec2 res,ores;uniform float time,birdsOn;out vec4 o;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
vec3 bl(vec2 uv,float l){vec2 e=exp2(l)/res*.75;return .25*(textureLod(C,uv+e,l).rgb+textureLod(C,uv-e,l).rgb+textureLod(C,uv+vec2(e.x,-e.y),l).rgb+textureLod(C,uv+vec2(-e.x,e.y),l).rgb);}
// Five pixel birds in a loose V. Each is 7 squares wide and has three poses.
float birds(vec2 a,float asp){
 float u=time/52.+.36,p=fract(u),dir=mod(floor(u),2.)<.5?-1.:1.,px=max(2.,floor(ores.y*.0034+.5))/ores.y,br=1.;
 for(int i=0;i<5;i++){float fi=float(i),sd=mod(fi,2.)*2.-1.,row=ceil(fi*.5);
  vec2 b=vec2(dir*((asp*.5+.16)*(2.*p-1.)-row*(.042+.008*h1(fi))),.372+.018*sin(p*6.3)+sd*row*.0165+.0022*sin(time*.9+fi*1.9));
  b=floor(b*ores.y+.5)/ores.y;
  vec2 q=(a-b)/px;float col=floor(abs(q.x)+.5),r=floor(q.y+.5);
  float beat=time*.16-row*.045,k=fract(beat)<.42?mod(floor(fract(beat)*36.),4.):1.;   // a few beats, then a glide
  float y=k<.5?min(col,2.):(k>1.5&&k<2.5?-max(col-1.,0.):(col>.5&&col<2.5?1.:0.));
  if(col<3.5&&r==y||col<.5&&r==-1.)br=0.;}
 return br;}
void main(){vec2 uv=gl_FragCoord.xy/ores;vec3 c;
 float y=1.-uv.y,side=smoothstep(.35,1.,abs(gl_FragCoord.x-.5*ores.x)/ores.y);
 c=textureLod(C,uv,0.).rgb;
 // Low down, the blocks go soft first. Only their light is left to fade.
 float s=smoothstep(.46,.76,y);
 if(s>0.){c=mix(c,.3*bl(uv,3.)+.3*bl(uv,4.)+.4*bl(uv,5.),s);
  // A low mist in the color of the canyon above, so dark blocks leave no edge.
  vec3 m=.5*bl(vec2(mix(.5,uv.x,.7),.56),7.)+.5*bl(vec2(.5,.56),7.);
  c=mix(c,m*vec3(.50,.35,.33),.8*smoothstep(.44,.72,y));}
 c+=.9*(bl(uv,2.)*.05+bl(uv,3.)*.045+bl(uv,4.)*.04+bl(uv,5.)*.035+bl(uv,6.)*.03);
 c*=mix(1.,birds((gl_FragCoord.xy-.5*ores)/ores.y,ores.x/ores.y),.88*birdsOn);
 c=aces(c*.62);c=pow(c,vec3(1./2.2));
 c=mix(c,c*c*(3.-2.*c),.22);
 vec2 v=uv-.5;c*=1.-.55*dot(v,v);
 c+=(h2(gl_FragCoord.xy+fract(time)*61.)-.5)*.022;
 // Sink into the page over a long way, a little sooner behind the text.
 float k=clamp((y-.30)/mix(.60,.70,side),0.,1.);float f=pow(1.-k*k*(3.-2.*k),1.5);
 c*=mix(vec3(1.),vec3(.80,.62,.56),smoothstep(.36,.80,y));
 // The noise is added after the fade too, so the long dark ramp has no bands.
 o=vec4(clamp(c*f+(h2(gl_FragCoord.yx+7.)-.5)*.008*step(.001,f),0.,f),f);}`;

/* ---- setup ------------------------------------------------------------- */

const unit = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); };
const DAY = 90;                            // seconds from one sunset to the next
const START = 0;

/* The sun runs a closed loop, so the end of a day meets the start of the next.
   It opens high enough to be seen, and reaches the horizon about 17s later.
   The key light is the sun, then the moon. They swap while both are dark. */
function sky(t) {
  const a = 2.2 + (t / DAY) * Math.PI * 2;
  const elev = 0.04 + 0.14 * Math.sin(a);
  return {
    elev,
    sun: unit([-0.10 + 0.05 * Math.cos(a), elev, 1]),
    light: elev > -0.04 ? unit([-0.80, 0.15 + 1.6 * Math.max(elev, 0), 0.52]) : unit([0.62, 0.52, 0.42]),
  };
}

function program(fragment) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fragment]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(p, sh);
  }
  gl.linkProgram(p);
  const cache = {};
  return { p, u: (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n))) };
}

function target(w, h, mips) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, gl.RGBA16F, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  return { t, f, w, h };
}

function draw(framebuffer, w, h) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.viewport(0, 0, w, h);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function bind(slot, texture, location) {
  gl.activeTexture(gl.TEXTURE0 + slot);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform1i(location, slot);
}

gl.bindVertexArray(gl.createVertexArray());
const programs = [BAKE, SHADOW, SCENE, POST].map(program);
const [bake, shadow, scene, post] = programs;
let heights, shadows, buffer;

function ready() {
  return !parallel || programs.every((x) => gl.getProgramParameter(x.p, parallel.COMPLETION_STATUS_KHR));
}

function start() {
  if (gl.isContextLost()) return;
  if (!ready()) return void setTimeout(start, 30);
  if (!programs.every((x) => gl.getProgramParameter(x.p, gl.LINK_STATUS))) return;

  heights = target(1024, 1024, true);
  gl.useProgram(bake.p);
  draw(heights.f, 1024, 1024);
  gl.bindTexture(gl.TEXTURE_2D, heights.t);
  gl.generateMipmap(gl.TEXTURE_2D);

  shadows = target(512, 512, false);
  request();
}

/* ---- frame loop -------------------------------------------------------- */

const MIN_SCALE = 0.35;
let scale = Math.min(1, 1.3 / (window.devicePixelRatio || 1));
let raf = 0, last = 0, clock = Number(new URLSearchParams(location.search).get("t")) || START, tick = 0, onScreen = true, stopped = false;
let slow = 0, counted = 0, warm = 0;

function request() {
  if (!raf && onScreen && !stopped) raf = requestAnimationFrame(frame);
}

/* Drop the resolution when frames are late. If even the lowest is late, keep
   the last frame as a still instead of making the page stutter. */
function pace(ms) {
  if (ms > 250 || ++warm < 12) return;
  slow += ms;
  if (++counted < 24) return;
  const avg = slow / counted;
  slow = counted = 0;
  if (avg < 24) return;
  if (scale > MIN_SCALE) { scale = Math.max(MIN_SCALE, scale * 0.75); warm = 6; }
  else if (avg > 45) stopped = true;
}

function frame(now) {
  raf = 0;
  const ms = now - last;
  if (ms < 14) return request();          // 60 frames a second is enough
  last = now;
  clock += Math.min(ms, 100) / 1000;
  render();
  if (!art.classList.contains("is-live")) art.classList.add("is-live");
  pace(ms);
  request();
}

function render() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
  if (!W || !H) return;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const w = Math.max(2, Math.round(W * scale)), h = Math.max(2, Math.round(H * scale));
  if (!buffer || buffer.w !== w || buffer.h !== h) {
    if (buffer) { gl.deleteTexture(buffer.t); gl.deleteFramebuffer(buffer.f); }
    buffer = target(w, h, true);
  }

  const now = sky(clock);
  if (tick++ % 3 === 0) {                  // the shadows follow the sun
    gl.useProgram(shadow.p);
    bind(0, heights.t, shadow.u("T"));
    gl.uniform3fv(shadow.u("L"), now.light);
    draw(shadows.f, 512, 512);
  }

  gl.useProgram(scene.p);
  bind(0, heights.t, scene.u("T"));
  bind(1, shadows.t, scene.u("S"));
  gl.uniform2f(scene.u("res"), w, h);
  gl.uniform1f(scene.u("time"), clock);
  gl.uniform1f(scene.u("elev"), now.elev);
  gl.uniform3fv(scene.u("L"), now.light);
  gl.uniform3fv(scene.u("SD"), now.sun);
  draw(buffer.f, w, h);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, buffer.t);
  gl.generateMipmap(gl.TEXTURE_2D);

  gl.useProgram(post.p);
  bind(0, buffer.t, post.u("C"));
  gl.uniform2f(post.u("res"), w, h);
  gl.uniform2f(post.u("ores"), W, H);
  gl.uniform1f(post.u("time"), clock);
  gl.uniform1f(post.u("birdsOn"), Math.min(1, Math.max(0, (now.elev + 0.05) / 0.06)));
  draw(null, W, H);
}

new IntersectionObserver((e) => {
  onScreen = e[e.length - 1].isIntersecting;
  if (onScreen && heights) { last = performance.now(); request(); }
}).observe(art);

/* A stopped scene still has to be redrawn when its size changes. */
addEventListener("resize", () => { if (stopped && heights) requestAnimationFrame(render); });
canvas.addEventListener("webglcontextlost", () => { stopped = true; art.classList.remove("is-live"); });

start();
})();
