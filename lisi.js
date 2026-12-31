// Lisi — ตัวเรนเดอร์โฮโลแกรม (WebGL2 ล้วน ไม่พึ่งไลบรารีภายนอก)
// ควบคุมจากโค้ดส่วนอื่นได้ผ่าน window.lisi:
//   lisi.setState('idle' | 'listening' | 'thinking' | 'speaking')
//   lisi.setMouth(0..1)   ขยับปากตามความดังเสียงจริง (null = กลับไปใช้จังหวะจำลอง)
//   lisi.wave(วินาที)     โบกมือทักทาย
//   lisi.setMood('happy' | 'cheer' | 'love' | 'care' | 'sorry' | 'serious' | null)   สีหน้า (null = ปกติ)
//   lisi.setLevel(0..1)   ความดังเสียงไมค์ ทำให้วงแหวนตอบสนอง
(() => {
'use strict';
const $ = s => document.querySelector(s);
const canvas = $('#stage');
const fail = m => { const e = $('#fail'); e.textContent = m; e.hidden = false; };
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
if (!gl) return fail('เบราว์เซอร์นี้เปิด WebGL2 ไม่ได้ ลองเปิดด้วย Edge หรือ Chrome และเปิดใช้ Hardware acceleration');
if (!window.LISI_MESH) return fail('ไม่พบไฟล์โมเดล ให้รัน node tools/build-mesh.mjs ก่อน');

// ================= Shader =================
const COMMON = `#version 300 es
precision highp float; precision highp int;
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float hash1(float n){ return fract(sin(n*12.9898)*43758.5453); }
`;

// การขยับร่างกายใช้ร่วมกันระหว่าง mesh กับจุดแสง
const POSE = `
uniform mat4 uVP; uniform vec3 uHead; uniform float uTime,uMouth,uBreath,uGlitch; uniform int uPart;
uniform vec3 uLo; uniform float uSpan,uSide; uniform mat3 uUp,uFo;
vec3 rot(vec3 p,vec3 r){
  float c=cos(r.z),s=sin(r.z); p.xy=mat2(c,s,-s,c)*p.xy;
  c=cos(r.x);s=sin(r.x); p.yz=mat2(c,s,-s,c)*p.yz;
  c=cos(r.y);s=sin(r.y); p.xz=mat2(c,-s,s,c)*p.xz; return p; }
void pose(inout vec3 p,inout vec3 n){
  if(uPart==5){                                            // ARM: ไหล่ -> ข้อศอก
    const vec3 E=vec3(0.,-.80,0.); float k=smoothstep(-.66,-.94,p.y);
    vec3 a=uUp*p, b=uUp*E+uFo*(p-E); p=mix(a,b,k); n=normalize(mix(uUp*n,uFo*n,k));
    p+=vec3(.785,-1.515+uBreath*.014,-.18); p.x*=uSide; n.x*=uSide;
    float g=hash1(floor(p.y*9.)+floor(uTime*22.)); p.x+=uGlitch*(g-.5)*.35*step(.72,g); return;
  }
  if(uPart==0) p.y-=uMouth*.022*smoothstep(-.50,-.66,p.y)*smoothstep(.0,.4,p.z);
  float w = uPart==1 ? 0. : uPart==0 ? smoothstep(-1.12,-.70,p.y) : uPart==3 ? smoothstep(-1.75,-.55,p.y) : 1.;   // ผมช่วงล่างอยู่กับลำตัว ไม่แกว่งทะลุไหล่
  if(uPart==3){ float h=smoothstep(.1,-1.,p.y)+smoothstep(-1.3,-2.8,p.y)*2.6+smoothstep(1.2,1.5,p.y)*1.6; p.x+=h*.012*sin(uTime*1.1+p.y*1.7)-h*uHead.y*.05; p.z+=h*.010*sin(uTime*.8+p.x*2.); }
  vec3 pv=vec3(0.,-.88,-.16), r=uHead*w;
  p=rot(p-pv,r)+pv; n=rot(n,r);
  float b=smoothstep(-2.7,-1.7,p.y); p.y+=uBreath*.014*b; p.z+=uBreath*.010*b*smoothstep(-1.1,-1.7,p.y);
  float g=hash1(floor(p.y*9.)+floor(uTime*22.)); p.x+=uGlitch*(g-.5)*.35*step(.72,g);
}`;

const MESH_VS = COMMON + POSE + `
layout(location=0) in vec4 aPos; layout(location=1) in vec4 aNrm;
out vec3 vO,vW,vN; flat out float vId; out float vT;
void main(){ vec3 p=aPos.xyz*uSpan+uLo, n=aNrm.xyz; vO=p; pose(p,n); vW=p; vN=n; vId=aPos.w*65535.; vT=aNrm.w<0.?aNrm.w*127./255.+256./255.:aNrm.w*127./255.; gl_Position=uVP*vec4(p,1.); }`;

const MESH_FS = COMMON + `
uniform int uPart; uniform float uYaw; uniform vec3 uCam,uCol,uHot,uEye; uniform float uTime,uBlink,uMouth,uLevel,uForm,uSmile; uniform vec2 uGaze; uniform vec4 uFace;
in vec3 vO,vW,vN; flat in float vId; in float vT; out vec4 o;
float ln(float d,float w){ float a=fwidth(d)+1e-5; return 1.-smoothstep(w,w+a*1.4,abs(d)); }
float st(float d){ float a=fwidth(d)+1e-5; return smoothstep(a,-a,d); }
vec3 lit(vec3 d){ float c=cos(uYaw),s=sin(uYaw); return normalize(vec3(c*d.x+s*d.z,d.y,c*d.z-s*d.x)); } // แสงหมุนตามกล้อง
void main(){
  vec3 N=normalize(vN),V=normalize(uCam-vW); float nv=clamp(dot(N,V),0.,1.);
  float rim=pow(1.-nv,2.6);
  float key=clamp(dot(N,lit(vec3(-.55,.62,.75)))*.5+.5,0.,1.), fill=clamp(dot(N,lit(vec3(.9,.1,.25))),0.,1.);
  vec3 H=normalize(V+lit(vec3(-.5,.8,.8))); float sp=pow(max(dot(N,H),0.),46.);
  vec3 deep=uCol*vec3(.10,.22,.42), c=vec3(0); float glow=0.;

  if(uPart==0){                                             // ผิวหน้า
    vec3 skin=mix(uCol,vec3(1.,.90,.88),.62);
    float sh=smoothstep(.40,.54,key); sh=max(sh,smoothstep(.17,.09,length((vO.xy-vec2(0.,-.235))*vec2(1.,.8)))*step(.5,vO.z));                       // แรเงาสองโทนแบบอนิเมะ
    c=mix(skin*vec3(.62,.58,.78),skin*.92,sh)+sp*.05;
    float neck=smoothstep(-.60,-.78,vO.y)*smoothstep(.42,.12,vO.z);
    c=mix(c,skin*vec3(.40,.45,.70),neck);
    if(vO.z>.25 && vO.y>-.80){
      float sx=sign(vO.x), ax=abs(vO.x), open=1.-uBlink;
      vec3 ink=vec3(.075,.09,.17);
      // แก้มแดงระเรื่อ
      float bl=exp(-pow(length(vec2((ax-.43)/.13,(vO.y+.255)/.062)),2.)*1.1); c=mix(c,vec3(1.,.42,.50)*.95,bl*clamp(.50+uFace.w*.32,0.,.9));
      float hat=ln(fract((ax-.43+(vO.y+.255)*.45)/.038)-.5,.09)*step(abs(vO.y+.252),.021)*step(abs(ax-.43),.057); c=mix(c,vec3(.95,.34,.44),hat*.45);
      // ---- ตา ----
      vec2 e=vec2((ax-.288)/.178, vO.y+.045);
      float q=1.-e.x*e.x, qq=max(q,0.), tilt=(.020-uFace.y*.034)*e.x;
      float lo=-.128*pow(qq,.42)*(1.-uSmile*.10)+tilt, hi=.150*pow(qq,.40)+tilt, shut=mix(-.075-.030*qq,-.060+.092*qq,uFace.x)+tilt, up=mix(shut,hi,open); lo=mix(shut-.002,lo,smoothstep(.0,.5,open));
      float eye=st(max(max(e.y-up,lo-e.y),-q*.05));
      vec2 ic=vec2((ax-.286)*sx-uGaze.x*.030, vO.y+.047-uGaze.y*.022), n=vec2(ic.x/.116,ic.y/.142); float r=length(n);
      vec3 white=mix(vec3(.95,.97,1.),uCol,.2)*(1.-.38*smoothstep(.03,.13,e.y));
      float g=smoothstep(-.95,.75,n.y);
      vec3 iris=mix(uEye*1.25+.12,uEye*.20,g);
      iris+=uEye*.50*exp(-pow(length((n-vec2(0.,-.62))/vec2(.60,.32)),2.)*1.4);
      iris=mix(iris,ink,st(length(n/vec2(.40,.46))-1.)*.88);
      iris=mix(iris,ink*1.1,smoothstep(.80,.93,r));
      vec3 ey=mix(white,iris,st(r-1.));
      ey=mix(ey,vec3(1.12),st(length((ic-vec2(-.044,.058))/vec2(.036,.044))-1.));
      ey=mix(ey,vec3(1.05),st(length((ic-vec2(.046,-.060))/vec2(.019,.023))-1.)*.92);
      ey=mix(ey,vec3(1.),st(length((ic-vec2(.052,.020))/vec2(.009,.011))-1.)*.8);
      c=mix(c,ey,eye); glow+=eye*st(r-1.)*.10*(1.-g);
      // ขนตา เปลือกตา คิ้ว
      float w=.013+.013*smoothstep(-.8,.9,e.x);
      float lash=st(max(abs(e.y-up-.004)-w,abs(e.x)-1.03));
      vec2 wp=vec2(e.x-.90,e.y-mix(shut,.045-uFace.y*.030,open)-(e.x-.90)*(.17-uFace.y*.17)); float tail=st(max(abs(wp.y)-.024*(1.-wp.x/.34),max(-wp.x,wp.x-.34)));
      float lower=st(max(abs(e.y-lo)-.0042,.10-e.x))*st(-q*.05);
      c=mix(c,ink,max(max(lash,tail),lower*.75));
      c=mix(c,skin*vec3(.55,.45,.60),st(max(abs(e.y-.186*pow(max(1.-e.x*e.x*.9,0.),.5)-tilt)-.0030,abs(e.x)-.86))*open*.7);
      float bx=(ax-.310)/.125, by=vO.y-(.222+.020*(1.-bx*bx)+uSmile*.014+uFace.z*.030-uFace.y*bx*.030);
      c=mix(c,mix(ink,uCol,.30),st(max(abs(by)-.0115*sqrt(max(1.-bx*bx,0.)),abs(bx)-1.))*.85);
      // ---- ปาก: เส้นยิ้มเล็ก เปิดเป็นรูปตัว D ----
      float mw=mix(.078,.068,uMouth), mx=ax/mw, mt=-.462+(.006+.024*uSmile)*mx*mx-.008*(1.-smoothstep(0.,.35,mx))*(1.-uMouth), md=uMouth*.105*sqrt(max(1.-mx*mx,0.));
      float inside=st(max(max(vO.y-mt,mt-md-vO.y),ax-mw));
      vec3 mc=mix(vec3(.42,.10,.17),vec3(.95,.42,.48),st(length(vec2(ax/.050,(vO.y-mt+md+.004)/.040))-1.));
      c=mix(c,mc,inside*smoothstep(.02,.10,uMouth));
      c=mix(c,vec3(.36,.12,.20),max(st(max(abs(vO.y-mt)-.0050,ax-mw)),st(max(abs(vO.y-mt+md)-.0040,ax-mw))));
      // เงาจมูกจิ๋ว
      c=mix(c,skin*vec3(.72,.50,.58),st(length(vec2((vO.x-.008)/.015,(vO.y+.262)/.007))-1.)*.8);
    }
  } else if(uPart==1){                                      // ชุด
    vec3 vB=(vO-vec3(0.,.10,0.))/.74;                       // BODY: ตรงกับ BK, BY0 ใน build-mesh.mjs
    float ax=abs(vB.x), y=vB.y, f=step(0.,vB.z+.05);
    float ks=smoothstep(.42,.66,key);
    vec3 wh=mix(uCol*vec3(.38,.44,.64),mix(uCol,vec3(1.),.45)*.92,ks), dk=mix(vec3(.035,.05,.11),vec3(.11,.15,.27),ks)*(.6+uCol*.4);
    // เส้นแบ่งแจ็กเก็ตขาวกับชุดในสีกรม ต้องตรงกับ body() ใน build-mesh.mjs
    float gap=.20+.16*clamp((-1.8-y)/1.3,0.,1.);
    float torso=max(-(y+3.10),ax-.90), sleeve=max(.90-ax,-(y+3.62));
    float jk=max(min(torso,sleeve),max(y+1.51-.12*vB.z,-max(ax-gap-.012,-vB.z-.05)));
    float J=st(jk);
    c=mix(dk+sp*.35*uCol,wh+sp*.10,J);
    float pulse=.80+.20*sin(uTime*2.2+y*4.);
    // แถบสีฟ้าที่ชายเสื้อ แขน และขอบหน้า
    float L=ln(y+3.02,.022)*step(ax,.90);
    L=max(L,ln(ax-gap-.055,.012)*f*step(-3.08,y)*step(y,-1.88));
    c=mix(c,uEye*.85+.06,L*J*pulse); glow+=L*J*.15;
    // ชุดใน: ซิปกลางและขอบคอเรืองแสง
    float I=(1.-J)*f, zip=ln(vB.x,.007)*step(y,-2.50)*f+ln(y+1.47+.12*vB.z,.014)*step(ax,.6);
    c=mix(c,uEye*1.05+.10,clamp(zip*pulse,0.,1.)*(1.-J)); glow+=zip*(1.-J)*.35;
    vec2 m=vec2(vB.x,y+2.28); float mr=length(m);
    float core=(st(mr-.058)*(.8+.2*sin(uTime*3.)+uLevel)+ln(mr-.100,.010)+ln(mr-.142,.005)*step(.25,fract(atan(m.y,m.x)*.4775+uTime*.12)))*I;
    c=mix(c,uEye*1.1+.25,clamp(core,0.,1.)); glow+=core*.6;
  } else if(uPart==2){                                      // หูฟัง
    float r=length(vec2(vO.y+.04,vO.z+.02));
    c=mix(uCol*vec3(.30,.36,.52),vec3(.88,.93,1.),smoothstep(.40,.75,key))+sp*.4*uCol;
    float ring=ln(r-.13,.020)*step(.88,abs(vO.x))+st(r-.045)*step(.95,abs(vO.x));
    float ant=smoothstep(.55,.75,vO.y);
    c=mix(c,uEye*1.15+.2,clamp((ring+ant)*(.8+.2*sin(uTime*4.)+uLevel),0.,1.)); glow+=(ring+ant)*.6;
  } else if(uPart==5){                                      // แขน + มือ
    float ks=smoothstep(.42,.66,key), y=vO.y;
    vec3 wh=mix(uCol*vec3(.38,.44,.64),mix(uCol,vec3(1.),.45)*.92,ks), dk=mix(vec3(.035,.05,.11),vec3(.11,.15,.27),ks);
    vec3 skin=mix(uCol,vec3(1.,.90,.88),.62); skin=mix(skin*vec3(.62,.58,.78),skin*.92,smoothstep(.36,.52,key));
    c=mix(skin,dk,st(-(y+1.535))); c=mix(c,wh,st(-(y+1.452)));
    float L=ln(y+1.355,.022); c=mix(c,uEye*.85+.06,L); glow+=L*.15;
    L=ln(y+1.500,.007); c=mix(c,uEye*1.05+.10,L); glow+=L*.3;
  } else if(uPart==4){                                      // เครื่องประดับ
    float k=smoothstep(.40,.70,key), clip=step(.25,vO.z);
    vec3 band=mix(uCol*vec3(.34,.40,.58),vec3(.92,.96,1.),k); band=mix(band,uEye*1.05+.12,ln(vO.z+.05+.10*vO.y,.012));
    vec3 star=mix(uEye*.62,uEye*1.05+.22,k)+sp*.9+.10*sin(uTime*2.6);
    c=mix(band,star,clip); glow+=clip*.16;
  } else {                                                  // ผม
    float h=hash1(vId), k=smoothstep(.40,.86,key+(h-.5)*.20);
    vec3 A=mix(uCol,vec3(1.),.35)*vec3(.29,.29,.47), B=mix(uCol,vec3(1.),.50)*vec3(.80,.80,.89);   // เงินอมม่วงอ่อน
    c=mix(A,B,k*(.86+.14*h));
    // แถบเงาผมแบบวงแหวน + เส้นผมละเอียด
    float hy=dot(N,lit(vec3(-.25,.72,.62)));
    float an=smoothstep(.72,.90,hy)*(1.-smoothstep(.90,.985,hy));
    float fine=.5+.5*sin((atan(vO.x,vO.z+.12)*95.+vO.y*3.)+h*20.);
    c+=vec3(1.)*an*(.10+.22*fine); c*=.86+.14*fine;
    c=mix(c,uEye*.55+uCol*.30,smoothstep(.80,1.,vT)*.16);   // ปลายผมไล่สีอ่อน
    float run=step(.80,h)*smoothstep(.05,0.,abs(fract(vT*.8-uTime*.16+h*7.)-.5)); c+=uEye*run*.16;
  }
  c+=mix(uCol,uEye,.55)*rim*(uPart==0?.22:.55);
  // เส้นสแกน + คลื่นแสงวิ่งขึ้น
  float s=.94+.06*sin(gl_FragCoord.y*1.55);
  float sw=smoothstep(.10,0.,abs(vW.y-(mod(uTime*.9,9.)-5.)));
  c=c*s+uEye*sw*.16;
  // ช่วงล่างสลายเป็นแสง
  float n=hash(floor(vW.xy*42.)+floor(vW.z*42.));
  float fade=uPart==5?1.:smoothstep(-3.15,-2.25,vW.y);
  float form=(uForm*7.4-5.2)-vW.y;                          // เอฟเฟกต์ก่อร่างตอนเปิด
  if(fade<n*.92 || form<n*.5) discard;
  c+=uHot*smoothstep(.55,0.,form)*step(uForm,.999)*1.2;
  c*=mix(.55,1.,fade);
  o=vec4(c,clamp(.03+glow*.75,0.,1.)*fade);
}`;

// จุดแสงบนผิว + ละอองลอย
const DOT_VS = COMMON + POSE + `
layout(location=0) in vec4 aPos; layout(location=1) in vec4 aNrm; uniform float uPx,uForm; out float vA;
void main(){ vec3 p=aPos.xyz*uSpan+uLo,n=aNrm.xyz; float h=hash(aPos.xy*917.+aPos.z*31.); float y0=p.y; pose(p,n);
  float low=smoothstep(-2.0,-3.1,y0), t=fract(uTime*(.05+.09*h)+h*9.);
  p+=n*(.012+low*(t*.55+.02)); p.y-=low*t*.35;
  float tw=.5+.5*sin(uTime*(1.+3.*h)+h*60.);
  vA=mix(.10*tw*step(.72,h),(1.-t)*.75*tw,low)*step(y0,uForm*7.4-5.2);
  gl_Position=uVP*vec4(p,1.); gl_PointSize=uPx*(1.3+1.6*h)/gl_Position.w; }`;
const MOTE_VS = COMMON + `
uniform mat4 uVP; uniform float uTime,uPx,uLevel; out float vA;
void main(){ float i=float(gl_VertexID),a=hash1(i)*6.283+uTime*.05*(hash1(i+3.)-.3),r=.5+2.3*sqrt(hash1(i+7.)); float t=fract(hash1(i+11.)+uTime*(.018+.03*hash1(i+5.)));
  vec3 p=vec3(cos(a)*r,-3.35+t*5.4,sin(a)*r-.2); vA=sin(t*3.1416)*(.25+.5*hash1(i+2.))*(1.+uLevel);
  gl_Position=uVP*vec4(p,1.); gl_PointSize=uPx*(1.+2.2*hash1(i+9.))/gl_Position.w; }`;
const DOT_FS = COMMON + `uniform vec3 uHot; in float vA; out vec4 o; void main(){ float d=length(gl_PointCoord-.5); o=vec4(uHot*vA*smoothstep(.5,.05,d),0.); }`;

// แท่นฉาย วงแหวน และลำแสง (วาดบนแผ่นสี่เหลี่ยม)
const FX_VS = COMMON + `
uniform mat4 uVP; uniform vec3 uO,uX,uY; out vec2 u;
void main(){ u=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; gl_Position=uVP*vec4(uO+uX*u.x+uY*u.y,1.); }`;
const FX_FS = COMMON + `
uniform int uKind; uniform float uTime,uLevel,uThink; uniform vec3 uCol,uHot,uEye; in vec2 u; out vec4 o;
float ln(float d,float w){ float a=fwidth(d); return 1.-smoothstep(w,w+a*1.5,abs(d)); }
void main(){
  float r=length(u),a=atan(u.y,u.x)/6.2832+.5; vec3 c=vec3(0);
  if(uKind==0){
    float v=ln(r-.46,.003)+ln(r-.60,.0015)*.6+ln(r-.955,.002)*.7;
    v+=ln(r-.70,.018)*step(.35,fract(a*3.+uTime*.06))*.55;
    v+=ln(r-.82,.020)*step(.5,fract(a*90.-uTime*.4))*.40;
    v+=ln(r-.89,.007)*step(.62,fract(a*2.-uTime*.11));
    float w=fract(uTime*.35); v+=ln(r-.30-w*.68,.004)*(1.-w)*(.25+uLevel*1.6);
    c=mix(uHot,uEye,.5)*v*.60+uEye*(exp(-r*r*9.)*.7+.10*(1.-smoothstep(.4,1.,r)));
  } else if(uKind==1){
    float k=(u.y+1.)*.5,wd=mix(.30,1.,k),e=abs(u.x)/wd;
    c=uEye*.6*(1.-smoothstep(.25,1.,e))*pow(1.-k,1.9)*.42*(.86+.14*sin(u.x/wd*36.+uTime));
  } else {
    float v=ln(r-.93,.0022)*step(.16,fract(a*2.+uTime*.03));
    v+=ln(r-.965,.010)*step(.5,fract(a*120.))*step(.55,fract(a*3.-uTime*.05))*.55;
    v+=ln(r-.885,.0055)*step(.80,fract(a*1.+uTime*mix(.05,.55,uThink)));
    float bar=fract(a*96.); float amp=.004+uLevel*.075*(.35+.65*hash1(floor(a*96.)+floor(uTime*14.)));
    v+=step(.32,bar)*step(abs(r-.835),amp)*(.25+uLevel);
    c=mix(uHot,uEye,.5)*v*.42;
  }
  o=vec4(c,0.);
}`;

const FS_VS = `#version 300 es
out vec2 u; void main(){ u=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(u*2.-1.,0.,1.); }`;
const BG_FS = COMMON + `uniform vec3 uEye; uniform float uAsp; in vec2 u; out vec4 o;
void main(){ vec2 p=(u-vec2(.5,.56))*vec2(uAsp,1.); float d=length(p); vec3 c=vec3(.003,.008,.018)+uEye*.045*exp(-d*d*5.);
  c+=uEye*.03*exp(-pow((u.y-.10)*7.,2.))*exp(-p.x*p.x*2.); o=vec4(c,0.); }`;
const BLUR_FS = COMMON + `uniform sampler2D uT; uniform vec2 uD; uniform int uPick; in vec2 u; out vec4 o;
void main(){ vec4 s=vec4(0); float w[5]=float[5](.227,.1945,.1216,.054,.0162);
  for(int i=-4;i<=4;i++){ vec4 t=texture(uT,u+uD*float(i)*1.35); if(uPick==1){ float l=max(t.r,max(t.g,t.b)); t.rgb*=max(smoothstep(.92,1.3,l)*.4,t.a); } s+=t*w[abs(i)]; } o=s; }`;
const POST_FS = COMMON + `uniform sampler2D uT,uB,uB2; uniform float uTime,uGlitch; in vec2 u; out vec4 o;
void main(){ vec2 p=u; float ro=hash1(floor(u.y*38.)+floor(uTime*24.)); p.x+=uGlitch*(ro-.5)*.035*step(.68,ro);
  float ca=.0007+uGlitch*.006; vec2 d=vec2(ca,0.);
  vec3 c=vec3(texture(uT,p-d).r,texture(uT,p).g,texture(uT,p+d).b);
  c+=texture(uB,p).rgb*.62+texture(uB2,p).rgb*.60;
  c*=.985+.015*sin(uTime*47.); vec2 q=u-.5; c*=1.-dot(q,q)*.65;
  c=1.-exp(-c*2.05); c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.12); c+=(hash(u*vec2(1919.,1079.)+fract(uTime))-.5)*.016; o=vec4(c,1.); }`;

function prog(vs, fs) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
    if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(h));
    gl.attachShader(p, h);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
  return { p, u };
}
let P;
try {
  P = { mesh: prog(MESH_VS, MESH_FS), dot: prog(DOT_VS, DOT_FS), mote: prog(MOTE_VS, DOT_FS), fx: prog(FX_VS, FX_FS), bg: prog(FS_VS, BG_FS), blur: prog(FS_VS, BLUR_FS), post: prog(FS_VS, POST_FS) };
} catch (e) { console.error(e); return fail('การ์ดจอคอมไพล์ภาพไม่สำเร็จ: ' + e.message); }

const INTS = new Set(['uPart', 'uKind', 'uPick', 'uT', 'uB', 'uB2']);
function use(pr, vals) {
  gl.useProgram(pr.p);
  for (const k in vals) {
    const l = pr.u[k], v = vals[k]; if (!l) continue;
    if (typeof v === 'number') INTS.has(k) ? gl.uniform1i(l, v) : gl.uniform1f(l, v);
    else if (v.length === 16) gl.uniformMatrix4fv(l, false, v);
    else if (v.length === 9) gl.uniformMatrix3fv(l, false, v);
    else gl['uniform' + v.length + 'fv'](l, v);
  }
}

// ================= โมเดล =================
const M = window.LISI_MESH;
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const vbuf = gl.createBuffer(), empty = gl.createVertexArray(), vao = gl.createVertexArray();
gl.bindVertexArray(vao);
gl.bindBuffer(gl.ARRAY_BUFFER, vbuf); gl.bufferData(gl.ARRAY_BUFFER, bytes(M.v), gl.STATIC_DRAW);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bytes(M.i), gl.STATIC_DRAW);
const attrs = stride => {
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.UNSIGNED_SHORT, true, stride, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, stride, 8);
};
attrs(12);
const STEP = 9, dots = gl.createVertexArray();           // ใช้ 1 ใน 9 จุดเป็นละอองแสง
gl.bindVertexArray(dots); gl.bindBuffer(gl.ARRAY_BUFFER, vbuf); attrs(12 * STEP);
delete M.v; delete M.i;

// ================= เฟรมบัฟเฟอร์ =================
let W = 0, H = 0, quality = 1, fb = null;
const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
function target(w, h) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  return { t, f, w, h, free() { gl.deleteTexture(t); gl.deleteFramebuffer(f); } };
}
function resize() {
  const s = Math.min(devicePixelRatio || 1, 1.25) * quality, w = Math.max(2, Math.round(innerWidth * s)), h = Math.max(2, Math.round(innerHeight * s));
  if (w === W && h === H) return;
  W = canvas.width = w; H = canvas.height = h;
  if (fb) { for (const k of ['scene', 'a', 'b', 'c', 'd']) fb[k].free(); gl.deleteFramebuffer(fb.ms); gl.deleteRenderbuffer(fb.rc); gl.deleteRenderbuffer(fb.rd); }
  const half = [Math.ceil(w / 3), Math.ceil(h / 3)], small = [Math.ceil(w / 10), Math.ceil(h / 10)];
  fb = { scene: target(w, h), a: target(...half), b: target(...half), c: target(...small), d: target(...small), ms: gl.createFramebuffer(), rc: gl.createRenderbuffer(), rd: gl.createRenderbuffer() };
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb.ms);
  for (const [r, f, a] of [[fb.rc, gl.RGBA8, gl.COLOR_ATTACHMENT0], [fb.rd, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, f, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, r);
  }
}

// ================= กล้อง =================
const sub = (a, b) => a.map((x, i) => x - b[i]), norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function viewProj(eye, at, fov, asp) {
  const z = norm(sub(eye, at)), x = norm(cross([0, 1, 0], z)), y = cross(z, x), f = 1 / Math.tan(fov / 2), n = .1, r = 60;
  const A = (r + n) / (n - r), B = 2 * r * n / (n - r), t = [-dot(x, eye), -dot(y, eye), -dot(z, eye)], m = [];
  for (let i = 0; i < 3; i++) m.push(x[i] * f / asp, y[i] * f, z[i] * A, -z[i]);
  m.push(t[0] * f / asp, t[1] * f, t[2] * A + B, -t[2]); return new Float32Array(m);
}
const cam = { yaw: 0, pitch: .02, dist: 1, tYaw: 0, tPitch: .02, tDist: 1 };
const ptr = { x: 0, y: 0, seen: -9 }; const held = new Map(); let pinch = 0;
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); held.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
canvas.addEventListener('pointermove', e => {
  ptr.x = e.clientX / innerWidth * 2 - 1; ptr.y = 1 - e.clientY / innerHeight * 2; ptr.seen = performance.now() / 1000;
  const o = held.get(e.pointerId); if (!o) return;
  if (held.size === 1) { cam.tYaw -= (e.clientX - o[0]) * .006; cam.tPitch = Math.max(-.25, Math.min(.7, cam.tPitch + (e.clientY - o[1]) * .004)); }
  held.set(e.pointerId, [e.clientX, e.clientY]);
  if (held.size === 2) { const [a, b] = [...held.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; }
});
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { held.delete(e.pointerId); pinch = 0; });
const zoom = k => { cam.tDist = Math.max(.42, Math.min(1.5, cam.tDist * k)); };
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * .001)); }, { passive: false });
canvas.addEventListener('dblclick', () => { cam.tYaw = 0; cam.yaw = Math.atan2(Math.sin(cam.yaw), Math.cos(cam.yaw)); cam.tPitch = .02; cam.tDist = 1; });
addEventListener('keydown', e => { if (!e.target.closest?.('input') && e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey) document.body.classList.toggle('bare'); });

// ================= สถานะ =================
const STATES = {
  idle:      { text: 'พร้อมรับคำสั่ง',  col: [.80, .88, 1.00], hot: [.66, .84, 1.00], eye: [.30, .62, 1.00], smile: .95 },
  listening: { text: 'กำลังฟังคุณ',    col: [.78, .95, .95], hot: [.52, .98, .88], eye: [.16, .82, .72], smile: .80 },
  thinking:  { text: 'กำลังคิด',       col: [.86, .84, 1.00], hot: [.76, .72, 1.00], eye: [.56, .44, 1.00], smile: .25 },
  speaking:  { text: 'กำลังพูด',       col: [.86, .92, 1.00], hot: [.74, .92, 1.00], eye: [.34, .72, 1.00], smile: .70 },
};
let state = 'idle', mouthIn = null, levelIn = null, glitch = 1;
const cur = { col: [...STATES.idle.col], hot: [...STATES.idle.hot], eye: [...STATES.idle.eye], smile: .5, face: [0, 0, 0, 0], soft: 0, mouth: 0, level: 0, think: 0, head: [0, 0, 0], gaze: [0, 0] };
function setState(s) {
  if (!Object.hasOwn(STATES, s)) throw RangeError('ไม่รู้จักสถานะ: ' + s);
  if (s !== state) glitch = Math.max(glitch, calm ? 0 : .55);
  state = s; $('#status').textContent = STATES[s].text;
  document.documentElement.style.setProperty('--glow', STATES[s].hot.map(v => Math.round(v * 255)).join(' '));
  document.querySelectorAll('[data-state]').forEach(b => b.setAttribute('aria-pressed', b.dataset.state === s));
}
// สีหน้า: smile ยิ้ม, joy ตายิ้ม (วินาทีต่อรอบ 4.2 วินาที), brow คิ้ว [หัวคิ้วยก, ยกทั้งคิ้ว], blush แก้มแดง, soft เปลือกตาหย่อน, head [ก้ม, หัน, เอียง]
const MOODS = {
  happy:   { smile: 1.15, joy: 1.2, brow: [.1, .45],  blush: .35, soft: 0,    head: [-.02, 0, .04] },
  cheer:   { smile: 1.45, joy: 2.3, brow: [.1, 1],    blush: .7,  soft: -.05, head: [-.06, 0, .05] },
  love:    { smile: 1.25, joy: 1.9, brow: [.6, .35],  blush: 1.2, soft: .06,  head: [.02, .05, .11] },
  care:    { smile: .75,  joy: 0,   brow: [.9, .25], blush: .45,  soft: .08,  head: [.05, -.04, .10] },
  sorry:   { smile: -.65, joy: 0,   brow: [1.6, .1], blush: .1,  soft: .12,  head: [.13, 0, -.03] },
  serious: { smile: .15,  joy: 0,   brow: [-.7, -.35], blush: -.3, soft: 0,   head: [.03, 0, 0] },
};
let mood = null, moodAt = 0;
function setMood(m) { m = Object.hasOwn(MOODS, m ?? '') ? m : null; if (m !== mood) moodAt = (performance.now() - t0) / 1000; mood = m; }
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lim = v => v == null ? null : Math.max(0, Math.min(1, +v || 0));
window.lisi = { setState, setMood, get mood() { return mood; }, steady: () => { glitch = 0; nextGlitch = Math.max(nextGlitch, (performance.now() - t0) / 1000 + 5); }, wave: (sec = 2.6) => { waveUntil = (performance.now() - t0) / 1000 + sec; }, setMouth: v => { mouthIn = lim(v); }, setLevel: v => { levelIn = lim(v); }, get state() { return state; }, get fps() { return Math.round(fps); } };
document.querySelectorAll('[data-state]').forEach(b => b.addEventListener('click', () => setState(b.dataset.state)));

// ================= แขน =================
// แต่ละท่า = [ทิศต้นแขน, ทิศปลายแขน, ทิศที่ฝ่ามือหัน] แกน: +x ออกนอกตัว, +y ขึ้น, +z เข้าหาคนดู
const REST = [[.30, -1, .10], [-.86, -.30, .55], [-.2, -.35, -1]];
const wave = t => [[.78, -.30, .30], [.22 + .42 * Math.sin(t * 7.5), 1, .18], [0, -.1, 1]];
// คืนค่า [แขนซ้ายของเธอ (+x), แขนขวาของเธอ (-x)]
function gesture(t, live) {
  const s = Math.sin;
  if (t < waveUntil) return [REST, wave(t)];
  if (state === 'listening') return [[[.88, .06, .36], [-.36 + .02 * s(t * 1.6), .95, .02], [-1, -.2, .25]], REST];
  if (state === 'thinking') return [[[.22, -1, .22], [-.93, .06, .50], [0, -.2, -1]], [[.15, -.16, .95], [-.60, .76 + .03 * s(t * 2.2), .10], [-.1, .2, -1]]];
  if (state === 'speaking' && mood) {
    const a = live * s(t * 2.1), chest = [[.24, -1, .30], [-.66, .42 + .04 * a, .62], [-.2, .1, -1]], openArm = [[.42, -1, .16], [.22 + .2 * a, .24 + .2 * a, .90], [-.25, .9, .1]];
    if (mood === 'cheer') { const up = p => [[.80, -.42, .30], [.16 + .26 * live * s(t * 5.2 + p), 1, .22], [0, -.1, 1]]; return [up(0), up(1.2)]; }
    if (mood === 'love') return [chest, chest];
    if (mood === 'care') return [chest, openArm];
    if (mood === 'sorry') return [REST, REST];
    if (mood === 'serious') return [REST, openArm];
  }
  if (state === 'speaking') { const a = live * s(t * 2.1), b = live * s(t * 1.7 + 1.9); return [
    [[.42, -1, .16], [.22 + .22 * a, .30 + .34 * b, .90], [-.25, .9, .1]],
    [[.42, -1, .16], [.22 - .22 * b, .18 + .34 * a, .90], [-.25, .9, .1]]]; }
  return [REST, REST];
}
const armNow = [0, 1].map(() => REST.map(v => [...v]));
let waveUntil = 0;
// เมทริกซ์หมุนจากทิศกระดูก (แกน -y ของโมเดล) กับทิศฝ่ามือ (แกน +z)
const bone = (d, palm) => { const y = norm(d).map(v => -v), k = dot(palm, y), z = norm(palm.map((v, i) => v - y[i] * k)), x = cross(y, z); return [...x, ...y, ...z]; };

// ================= วงรอบวาดภาพ =================
let t0 = performance.now(), last = t0, fps = 60, slow = 0, blinkAt = 2.5, blinkN = 0, nextGlitch = 9;
const ease = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
const tex = (i, t) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); };

function frame(now) {
  requestAnimationFrame(frame);
  if (window.lisi.easy && now - last < 60) return;          // แปลงเสียงอยู่: วาดช้าลงให้เครื่องว่าง
  const raw = (now - last) / 1000, dt = Math.min(.05, Math.max(.001, raw)), t = (now - t0) / 1000; last = now;
  // ลดความละเอียดเองถ้าเครื่องวาดไม่ทัน
  if (raw > 0 && raw < .25 && !window.lisi.easy) { fps += (1 / raw - fps) * .04; slow = t > 4 && fps < 32 ? slow + raw : 0; if (slow > 1.5 && quality > .55) { quality = Math.max(.55, quality * .82); slow = 0; fps = 45; } }
  resize();

  const S = STATES[state];
  for (let i = 0; i < 3; i++) { cur.col[i] = ease(cur.col[i], S.col[i], 3.5, dt); cur.hot[i] = ease(cur.hot[i], S.hot[i], 3.5, dt); cur.eye[i] = ease(cur.eye[i], S.eye[i], 3.5, dt); }
  const F = mood && MOODS[mood], joy = F && (t - moodAt) % 4.2 < F.joy ? 1 : 0;
  cur.smile = ease(cur.smile, F ? F.smile : S.smile, 4, dt); cur.soft = ease(cur.soft, F ? F.soft : 0, 4, dt);
  [joy, F ? F.brow[0] : 0, F ? F.brow[1] : 0, F ? F.blush : 0].forEach((v, i) => { cur.face[i] = ease(cur.face[i], v, i ? 4 : 13, dt); }); cur.think = ease(cur.think, state === 'thinking' ? 1 : 0, 4, dt);
  const syl = Math.max(0, Math.sin(t * 13.5) * .6 + Math.sin(t * 8.1 + 1) * .5) * (Math.sin(t * 1.7) > -.75 ? 1 : 0);
  const mouth = mouthIn ?? (state === 'speaking' ? Math.min(1, syl) : 0);
  cur.mouth = ease(cur.mouth, mouth, 22, dt);
  const level = levelIn ?? (state === 'speaking' ? mouth * .8 : state === 'listening' ? .28 + .22 * Math.sin(t * 5.3) * Math.sin(t * 2.1) : 0);
  cur.level = ease(cur.level, level, 12, dt);

  // กะพริบตา (บางครั้งสองที)
  if (t > blinkAt) { blinkN = t; blinkAt = t + (Math.random() < .18 ? .32 : 2.4 + Math.random() * 3.6); }
  const bt = t - blinkN, blink = Math.max(cur.face[0], cur.soft + (1 - cur.soft) * (blinkN && bt < .2 ? Math.sin(bt / .2 * Math.PI) : 0));

  // หันตามเมาส์ พร้อมการขยับเล็ก ๆ ตามธรรมชาติ
  const mv = calm ? .25 : 1, look = t - (ptr.seen - t0 / 1000) < 4 && !held.size ? 1 : 0;
  let yaw = look * ptr.x * .30, pit = -look * (ptr.y - .45) * .16, rol = 0;
  yaw += mv * (.05 * Math.sin(t * .43) + .03 * Math.sin(t * .97)); pit += mv * .018 * Math.sin(t * .71); rol += mv * .022 * Math.sin(t * .37);
  let gx = look * ptr.x * .8, gy = look * (ptr.y - .45) * .8;
  if (state === 'thinking') { yaw += .16; pit -= .07; rol -= .05; gx = .75; gy = .85; }
  if (state === 'listening') { rol += .085; pit += .03; }
  if (state === 'speaking') { pit += mv * (.028 * Math.sin(t * 3.1) + cur.mouth * .02); yaw += mv * .035 * Math.sin(t * 1.3); }
  if (F) { pit += F.head[0]; yaw += F.head[1]; rol += F.head[2]; if (mood === 'cheer') { pit += mv * .03 * Math.sin(t * 5.2); rol += mv * .05 * Math.sin(t * 2.6); } if (mood === 'care' || mood === 'love') rol += mv * .03 * Math.sin(t * 1.1); }
  [pit, yaw, rol].forEach((v, i) => { cur.head[i] = ease(cur.head[i], v, 4.5, dt); });
  cur.gaze[0] = ease(cur.gaze[0], gx, 11, dt); cur.gaze[1] = ease(cur.gaze[1], gy, 11, dt);

  gesture(t, mv).forEach((g, i) => g.forEach((v, j) => v.forEach((q, k) => { armNow[i][j][k] = ease(armNow[i][j][k], q, j === 0 ? 5 : 7, dt); })));

  glitch = Math.max(0, glitch - dt * 2.4);
  if (t > nextGlitch) { if (!calm) glitch = .28; nextGlitch = t + 9 + Math.random() * 12; }
  const form = calm ? 1 : Math.min(1, t / 2.6), breath = Math.sin(t * 1.35);

  for (const k of [['yaw', 'tYaw'], ['pitch', 'tPitch'], ['dist', 'tDist']]) cam[k[0]] = ease(cam[k[0]], cam[k[1]], 8, dt);
  const asp = W / H, D = 8.8 * cam.dist * Math.max(1, .74 / asp), cy = -.98 + (1 - Math.min(1, cam.dist)) * 1.75;
  const at = [0, cy, -.1], eye = [Math.sin(cam.yaw) * Math.cos(cam.pitch) * D, cy + Math.sin(cam.pitch) * D, -.1 + Math.cos(cam.yaw) * Math.cos(cam.pitch) * D];
  const vp = viewProj(eye, at, .64, asp);
  const base = { uVP: vp, uTime: t, uCol: cur.col, uHot: cur.hot, uEye: cur.eye, uHead: cur.head, uMouth: cur.mouth, uBreath: breath, uGlitch: glitch, uLo: M.lo, uSpan: M.span, uCam: eye, uBlink: blink, uLevel: cur.level, uForm: form, uSmile: cur.smile, uFace: cur.face, uGaze: cur.gaze, uThink: cur.think, uPx: H * .028, uAsp: asp, uYaw: cam.yaw };

  // ฉาก
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb.ms); gl.viewport(0, 0, W, H);
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.bindVertexArray(empty); use(P.bg, base); tri();
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
  const right = [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)], sc = (v, k) => v.map(x => x * k);
  const fx = (kind, o, x, y) => { use(P.fx, { ...base, uKind: kind, uO: o, uX: x, uY: y }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  const back = [-Math.sin(cam.yaw) * 1.4, .05, -.1 - Math.cos(cam.yaw) * 1.6];
  fx(2, back, sc(right, 2.15), [0, 2.15, 0]);
  fx(0, [0, -3.36, -.1], [2.1, 0, 0], [0, 0, 2.1]);

  gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.bindVertexArray(vao);
  ['head', 'body', 'ear', 'hair'].forEach((n, i) => { use(P.mesh, { ...base, uPart: i }); gl.drawElements(gl.TRIANGLES, M.parts[n].count, gl.UNSIGNED_INT, M.parts[n].first * 4); });

  use(P.mesh, { ...base, uPart: 4 }); gl.drawElements(gl.TRIANGLES, M.parts.acc.count, gl.UNSIGNED_INT, M.parts.acc.first * 4);
  armNow.forEach((g, i) => { use(P.mesh, { ...base, uPart: 5, uSide: i ? -1 : 1, uUp: bone(g[0], g[2]), uFo: bone(g[1], g[2]) }); gl.drawElements(gl.TRIANGLES, M.parts.arm.count, gl.UNSIGNED_INT, M.parts.arm.first * 4); });

  gl.enable(gl.BLEND); gl.depthMask(false); gl.bindVertexArray(dots);
  ['head', 'body', 'ear', 'hair'].forEach((n, i) => { if (i === 0) return; const q = M.parts[n]; use(P.dot, { ...base, uPart: i }); gl.drawArrays(gl.POINTS, Math.ceil(q.v0 / STEP), Math.floor(q.vn / STEP) - 1); });
  gl.bindVertexArray(empty);
  use(P.mote, base); gl.drawArrays(gl.POINTS, 0, 260);
  fx(1, [0, -1.76, -.1], sc(right, 1.8), [0, 1.6, 0]);
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);

  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.scene.f);
  gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  // แสงฟุ้ง
  const blur = (src, dst, d, pick) => { gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h); tex(0, src.t); use(P.blur, { uT: 0, uD: d, uPick: pick }); tri(); };
  const { a, b, c, d } = fb;
  blur(fb.scene, a, [1 / a.w, 0], 1); blur(a, b, [0, 1 / a.h], 0);
  blur(b, c, [1 / c.w, 0], 0); blur(c, d, [0, 1 / c.h], 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
  tex(0, fb.scene.t); tex(1, b.t); tex(2, d.t);
  use(P.post, { uT: 0, uB: 1, uB2: 2, uTime: t, uGlitch: glitch }); tri();
  window.lisi.onframe?.();                                 // ให้ตัวทำคลิปคัดลอกภาพที่เพิ่งวาดเสร็จ
}
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); setTimeout(() => location.reload(), 800); });
setState('idle');
if (!calm) waveUntil = 5.2;                               // โบกมือทักทายตอนเปิด
requestAnimationFrame(frame);
})();
