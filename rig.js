// Compact reader for the bundled GLB. Retains sparse blend shape deltas.
export async function loadRig(canvas,onProgress){
 // Read the model in pieces so the page can show how far the download is.
 const res=await fetch(new URL('models/Joi-3D.glb',import.meta.url))
 if(!res.ok)throw Error('model '+res.status)
 const total=+res.headers.get('content-length')||38451052,chunks=[];let got=0
 for(const reader=res.body.getReader();;){const {done,value}=await reader.read();if(done)break;chunks.push(value);got+=value.length;onProgress?.(Math.min(1,got/total))}
 const all=new Uint8Array(got);got=0;for(const c of chunks){all.set(c,got);got+=c.length}
 const file=all.buffer
 const size=new DataView(file).getUint32(12,true)
 const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(file,20,size)))
 const bytes=(id,T)=>{const v=doc.bufferViews[id];return new T(file,28+size+v.byteOffset,v.byteLength/T.BYTES_PER_ELEMENT)}
 const TYPE={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array},SIZE={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}
 const access=id=>{const a=doc.accessors[id],v=doc.bufferViews[a.bufferView];return new TYPE[a.componentType](file,28+size+(v.byteOffset||0)+(a.byteOffset||0),a.count*SIZE[a.type])}
 const images=await Promise.all(doc.images.map(async def=>{
  const url=URL.createObjectURL(new Blob([bytes(def.bufferView,Uint8Array)],{type:def.mimeType}))
  const img=new Image();img.src=url;await img.decode();URL.revokeObjectURL(url);return img
 }))
 // A quarter-strength eye fit is baked into the four speech targets.
 // The studio can reweight this region independently of articulation.
 const fit=doc.scenes[0].extras.headFit,FR=fit.rotation
 const eyeFit=doc.meshes.find(m=>m.name==='Face').extras.speechEyes
 const faceMask=name=>name.startsWith('Pose ')&&!['Pose Ah','Pose Ee','Pose Oh','Pose F V'].includes(name)
 const parts=doc.meshes.map((m,i)=>{
  const p=m.primitives[0],a=p.attributes,targets=[]
  for(const [index,t] of (p.targets||[]).entries()){
   const s=doc.accessors[t.POSITION].sparse
   targets.push([m.extras.targetNames[index],bytes(s.indices.bufferView,TYPE[s.indices.componentType]),bytes(s.values.bufferView,Float32Array)])
  }
  const base=access(a.POSITION),stride=SIZE[doc.accessors[a.COLOR_0].type],raw=access(a.COLOR_0)
  const unorm=raw instanceof Uint16Array?1/65535:1,color=new Float32Array(base.length)
  for(let v=0;v<base.length/3;v++)for(let c=0;c<3;c++)color[3*v+c]=(raw[v*stride+c]*unorm)**(1/2.2)
  const isBody=m.name==='Body',rest=new Float32Array(base.length)
  if(!isBody)for(let v=0;v<base.length;v+=3)for(let c=0;c<3;c++)rest[v+c]=fit.scale*(FR[3*c]*base[v]+FR[3*c+1]*base[v+1]+FR[3*c+2]*base[v+2])+fit.offset[c]
  const ocular=/^(Eye|Glint|Lashes) /.test(m.name)
  const isTooth=m.name.endsWith('teeth')
  const layers=Object.entries(m.extras?.poseTint||{}).map(([name,[index,delta]])=>
    [name,bytes(index,Uint32Array),bytes(delta,Int8Array)])
  const closed=Object.entries(m.extras?.lidColor||{}).map(([name,[index,rgba]])=>
   [name,bytes(index,Uint32Array),bytes(rgba,Uint8Array)])
  const lid=closed.length?new Float32Array(base.length/3*4):null
  return {name:m.name,ocular,closed,lid,layers,baseColor:layers.length?color.slice():null,isTooth,rest,base,pos:base.slice(),indices:Uint32Array.from(access(p.indices)),uv:a.TEXCOORD_0==null?new Float32Array(base.length/3*2):access(a.TEXCOORD_0),normal:access(a.NORMAL),joints:Float32Array.from(access(a.JOINTS_0)),weights:access(a.WEIGHTS_0),targets,color,skin:isBody||m.name==='Face'||m.name==='Hair',tex:images[doc.materials[p.material].pbrMetallicRoughness.baseColorTexture?.index]}
 })
 // The separate locks use the portrait shader and the same sway dial.
 // The other hair keys follow pitch and roll in the two baked takes.
 const automatic=new Set(['Hair Back','Hair Left','Hair Right'])
 const names=[...new Set(['Jaw Open','Lip Part','Pucker','Stretch',...parts.flatMap(p=>p.targets.map(x=>x[0]))])].filter(n=>!automatic.has(n))
 // Skeleton: joint transforms from the clips, then the page's head turn, breathing and jaw on top.
 const skin=doc.skins[0],joints=skin.joints,inverse=access(skin.inverseBindMatrices)
 const byName=Object.fromEntries(joints.map((n,i)=>[doc.nodes[n].name,i]))
 const parentNode={};doc.nodes.forEach((n,i)=>(n.children||[]).forEach(c=>parentNode[c]=i))
 const restLocal=joints.map(n=>{const d=doc.nodes[n];return {t:d.translation||[0,0,0],r:d.rotation||[0,0,0,1],s:d.scale||[1,1,1]}})
 const order=joints.map((n,i)=>i).sort((a,b)=>depth(joints[a])-depth(joints[b]))
 function depth(n){let d=0;while(parentNode[n]!=null){n=parentNode[n];d++}return d}
 const [ax,ay,az]=doc.nodes[joints[byName.Mandible]].extras?.hingeAxis||[1,0,0]
 const hairNames=doc.meshes.find(m=>m.name==='Hair').extras.targetNames
 const clips={}
 for(const a of doc.animations){
  const tracks=[],name=a.name.replace(/^\d+ /,'')
  let duration=0
  for(const ch of a.channels){
   const sm=a.samplers[ch.sampler],times=access(sm.input),values=access(sm.output),path=ch.target.path
   duration=Math.max(duration,times[times.length-1])
   if(path==='weights'){if(doc.nodes[ch.target.node].name==='Hair')tracks.push({times,values,hair:true});continue}
   const j=joints.indexOf(ch.target.node)
   if(j>=0&&j!==byName.Mandible)tracks.push({times,values,j,path})
  }
  clips[name]={duration,tracks}
 }
 // Local joint transforms of a clip at time t.
 function sample(name,t){
  const clip=clips[name],local=restLocal.map(x=>({t:x.t.slice(),r:x.r.slice(),s:x.s})),out={local,clearance:0}
  t=Math.max(0,Math.min(t,clip.duration))
  for(const k of clip.tracks){
   const n=k.times.length
   let lo=0,hi=n-1
   while(hi-lo>1){const mid=(lo+hi)>>1;if(k.times[mid]<=t)lo=mid;else hi=mid}
   const u=hi>lo?Math.max(0,Math.min(1,(t-k.times[lo])/(k.times[hi]-k.times[lo]))):0
   if(k.hair){const w=hairNames.length,i=hairNames.indexOf('Shoulder Clearance');out.clearance=k.values[lo*w+i]*(1-u)+k.values[hi*w+i]*u;continue}
   const v=k.values
   if(k.path==='translation')for(let c=0;c<3;c++)local[k.j].t[c]=v[lo*3+c]*(1-u)+v[hi*3+c]*u
   else if(k.path==='rotation'){
    const q=local[k.j].r
    let dot=0;for(let c=0;c<4;c++)dot+=v[lo*4+c]*v[hi*4+c]
    for(let c=0;c<4;c++)q[c]=v[lo*4+c]*(1-u)+v[hi*4+c]*u*(dot<0?-1:1)
    normalize(q)
   }
  }
  return out
 }
 function normalize(q){const l=Math.hypot(...q)||1;for(let c=0;c<4;c++)q[c]/=l;return q}
 function mix(a,b,w){
  return {clearance:a.clearance*(1-w)+b.clearance*w,local:a.local.map((x,i)=>{
   const y=b.local[i],dot=x.r[0]*y.r[0]+x.r[1]*y.r[1]+x.r[2]*y.r[2]+x.r[3]*y.r[3]
   return {s:x.s,t:x.t.map((v,c)=>v*(1-w)+y.t[c]*w),r:normalize(x.r.map((v,c)=>v*(1-w)+y.r[c]*w*(dot<0?-1:1)))}
  })}
 }
 const quat=(ax,ay,az,a)=>{const s=Math.sin(a/2);return [ax*s,ay*s,az*s,Math.cos(a/2)]}
 const times=([X,Y,Z,W],[x,y,z,w])=>[W*x+X*w+Y*z-Z*y,W*y+Y*w+Z*x-X*z,W*z+Z*w+X*y-Y*x,W*w-X*x-Y*y-Z*z]
 const world=joints.map(()=>new Float32Array(16)),bones=new Float32Array(16*joints.length)
 function compose(out,{t,r:[x,y,z,w],s}){
  out.set([(1-2*y*y-2*z*z)*s[0],(2*x*y+2*w*z)*s[0],(2*x*z-2*w*y)*s[0],0,(2*x*y-2*w*z)*s[1],(1-2*x*x-2*z*z)*s[1],(2*y*z+2*w*x)*s[1],0,(2*x*z+2*w*y)*s[2],(2*y*z-2*w*x)*s[2],(1-2*x*x-2*y*y)*s[2],0,t[0],t[1],t[2],1])
  return out
 }
 const scratch=new Float32Array(16)
 // The clips tip the head far to one side while the neck bends the other way.
 // Take the two together, keep part of it (pitch, yaw, roll), and share it so
 // neck and head always bend the same way.
 const KEEP=[.7,.6,.25],NECK=.4
 const rotvec=([x,y,z,w])=>{const l=Math.hypot(x,y,z),k=l<1e-6?2:2*Math.atan2(l,Math.abs(w))/l,s=w<0?-k:k;return [x*s,y*s,z*s]}
 const fromRotvec=([x,y,z])=>{const a=Math.hypot(x,y,z);return a<1e-6?[0,0,0,1]:quat(x/a,y/a,z/a,a)}
 function calmNeck(local){
  const n=byName.Neck,h=byName.Head,a=rotvec(local[n].r),b=rotvec(local[h].r)
  const total=KEEP.map((k,c)=>k*(a[c]+b[c]))
  local[n].r=fromRotvec(total.map(v=>v*NECK))
  local[h].r=fromRotvec(total.map(v=>v*(1-NECK)))
 }
 function skeleton(body,pose){
  const local=(body||sample('Talk',0)).local.map(x=>({t:x.t,r:x.r,s:x.s}))
  calmNeck(local)
  const turn=(joint,y,p,r)=>{const i=byName[joint];local[i].r=times(times(times(quat(0,1,0,y),quat(1,0,0,p)),quat(0,0,1,r)),local[i].r)}
  const yaw=pose.turn||0,nod=pose.nod||0,roll=pose.roll||0,breath=pose.breath||0
  turn('Neck',.25*yaw,.25*nod+.006*breath,.25*roll)
  turn('Head',.75*yaw,.75*nod+.004*breath,.75*roll)
  turn('Chest',0,-.01*breath,0)
  const jaw=byName.Mandible
  local[jaw].r=times(local[jaw].r,quat(ax,ay,az,(pose['Jaw Open']||0)*Math.PI/15))
  for(const i of order){
   const up=joints.indexOf(parentNode[joints[i]])
   if(up<0)compose(world[i],local[i])
   else world[i].set(multiply(world[up],compose(scratch,local[i])))
  }
  for(let i=0;i<joints.length;i++)bones.set(multiply(world[i],inverse.subarray(16*i,16*i+16)),16*i)
  return bones
 }
 const unit=x=>Math.max(0,Math.min(1,x))
 // Use the same regional weights for the material and the geometry.
 // All positions are in rest space, with positive Y pointing up.
 function influence(name,amount,pose,part,i,eyeWeight){
  const {rest,skin,ocular}=part
  const y=rest[i+1]
  if(eyeWeight!=null&&(ocular||(skin&&y>=eyeFit.minY)))amount=eyeWeight/eyeFit.strength
  const expression=faceMask(name)
  if(expression)amount*=1-(pose.speechMix||0)*unit((.398-y)/.03)
  if(expression||eyeWeight!=null||name==='Eyes Wide'||name==='Squint'){
   const blink=pose[rest[i]<0?'Blink R':'Blink L']||0
   if(blink)amount*=1-blink*unit(Math.min((.477-y)/.022,(y-.397)/.015))
  }
  return amount
 }
 const view={yaw:0,tilt:0,light:0,target:.9,height:2.05}
 const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:false})
 if(!gl)throw Error('WebGL 2 is needed')
 const paint=graphics(gl,parts,joints.length)
 // WebXR (Meta Quest and other headsets): each eye gets its own view of the
 // life-size model (units are metres), so the 3D depth is real stereo.
 let xr=null
 async function enterXR(onFrame,onEnd){
  const session=await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['local-floor']})
  await gl.makeXRCompatible()
  const layer=new XRWebGLLayer(session,gl)
  session.updateRenderState({baseLayer:layer})
  let space
  try{space=await session.requestReferenceSpace('local-floor')}catch{space=await session.requestReferenceSpace('local')}
  xr={session,space,layer,frame:null,place:null}
  session.addEventListener('end',()=>{xr=null;onEnd?.()})
  const loop=(t,frame)=>{if(!xr)return;session.requestAnimationFrame(loop);xr.frame=frame;try{onFrame(t)}finally{if(xr)xr.frame=null}}
  session.requestAnimationFrame(loop)
  return session
 }
 function render(pose,body){
  if(xr&&!xr.frame)return
  let w=canvas.clientWidth,h=canvas.clientHeight
  if(!xr&&(!w||!h))return
  let scale=Math.min(devicePixelRatio,gl?2:1,(gl?1950:720)/Math.max(w,h))
  if(!xr&&canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)}
  // The separate locks follow the head's pitch and roll.
  pose['Hair Back']=unit(-(pose.nod||0)*180/(Math.PI*9.5))
  const roll=(pose.roll||0)*180/(Math.PI*10.5)
  pose['Hair Left']=unit(roll)
  pose['Hair Right']=unit(-roll)
  pose['Shoulder Clearance']=body?body.clearance:0
  const angle=(pose['Jaw Open']||0)*Math.PI/15
  const sealed=angle<Math.PI/9000&&(pose['Lip Part']||0)<.1&&(pose['Teeth Show']||0)<.05&&(pose['F V']||0)<.05
  for(const part of parts){
   const {base,pos,targets}=part
   part.hidden=part.isTooth&&sealed
   if(part.hidden||!targets.length&&!part.layers.length)continue
   pos.set(base)
   if(part.lid){
    // Rolling the lid down reveals skin above the lash bed.
    const dst=part.lid
    dst.fill(0)
    for(const [name,ids,rgba] of part.closed){
     let f=pose[name]||0
     if(name==='Pose Wink')f*=1-(pose['Blink L']||0)
     if(!f)continue
     for(let j=0;j<ids.length;j++){
      const i=4*ids[j],a=f*rgba[4*j+3]/255
      for(let c=0;c<3;c++)dst[i+c]+=a*rgba[4*j+c]/255
      dst[i+3]+=a
     }
    }
   }
   // Keep expression shading attached to the same vertices as the moving skin.
   // A speaking mouth replaces only the lower part of an emotional pose.
   if(part.layers.length){
    const {color,baseColor}=part
    color.set(baseColor)
    for(const [name,ids,delta] of part.layers){
     const f=pose[name]||0,eyeWeight=pose.speechEyes?.[name]
     if(!f&&!eyeWeight)continue
     for(let j=0;j<ids.length;j++){
      const i=3*ids[j]
      const gain=influence(name,f,pose,part,i,eyeWeight)/255
      for(let c=0;c<3;c++)color[i+c]+=baseColor[i+c]*gain*delta[3*j+c]
     }
    }
   }
   for(let [name,id,d] of targets){
    const f=pose[name]||0,eyeWeight=pose.speechEyes?.[name]
    if(!f&&!eyeWeight)continue
    for(let j=0;j<id.length;j++){
     const a=id[j]*3,b=j*3,weight=influence(name,f,pose,part,a,eyeWeight)
     pos[a]+=d[b]*weight;pos[a+1]+=d[b+1]*weight;pos[a+2]+=d[b+2]*weight
    }
   }
  }
  const palette=skeleton(body,pose)
  // A plain perspective camera: `height` metres of the stage in view, centred on `target`.
  const aspect=canvas.width/canvas.height,far=5,pivot=[0,view.target,0]
  let stereo=null
  if(xr){
   const seen=xr.frame.getViewerPose(xr.space)
   if(!seen)return
   if(!xr.place){
    // Stand her about 80 cm in front of where the visitor first looks, at eye level.
    const p=seen.transform.position
    // Stand her on the floor, about 1.3 m in front of where the visitor first looks.
    xr.place=[p.x,p.y>1?0:p.y-1.55,p.z-1.3]
   }
   stereo={fb:xr.layer.framebuffer,place:xr.place,backdrop:view.backdrop,
    views:seen.views.map(v=>{const r=xr.layer.getViewport(v);return {viewport:[r.x,r.y,r.width,r.height],viewProj:multiply(v.projectionMatrix,v.transform.inverse.matrix)}})}
  }
  paint({orbit:stereo?rotate(0,0,0):rotate(view.yaw,view.tilt,0),bones:palette,zoom:[2*far/view.height/aspect,2*far/view.height],far,pivot,light:view.light,stereo})
 }
 return {names,render,view,clips,sample,mix,enterXR:navigator.xr?enterXR:null,inXR:()=>!!xr,exitXR:()=>xr?.session.end()}
}
// 4x4 column-major a*b.
function multiply(a,b){
 const o=new Float32Array(16)
 for(let c=0;c<4;c++)for(let r=0;r<4;r++){let v=0;for(let k=0;k<4;k++)v+=a[k*4+r]*b[c*4+k];o[c*4+r]=v}
 return o
}
function rotate(y,p,r){
 let a=Math.cos(y),b=Math.sin(y),c=Math.cos(p),d=Math.sin(p),e=Math.cos(r),f=Math.sin(r)
 return new Float32Array([a*e,c*f+d*b*e,d*f-c*b*e,-a*f,c*e-d*b*f,d*e+c*b*f,b,-d*a,c*a])
}
function graphics(g,parts,count){
 const program=g.createProgram()
 function shader(t,src){
  const s=g.createShader(t);g.shaderSource(s,src);g.compileShader(s)
  if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(s))
  g.attachShader(program,s)
 }
 shader(g.VERTEX_SHADER,`#version 300 es
 precision highp float;
 in vec4 lid;out vec4 patchColor;
 in vec3 vertex,normal,color;in vec2 uv;in vec4 joints,weights;
 out vec3 N,C;out vec2 U;
 uniform mat3 orbit;uniform vec2 zoom;uniform float far;uniform vec3 pivot;
 layout(std140) uniform Skeleton{mat4 bone[${count}];};
 uniform bool stereo;uniform mat4 viewProj;uniform vec3 place;
 void main(){
  mat4 m=weights.x*bone[int(joints.x)]+weights.y*bone[int(joints.y)]+weights.z*bone[int(joints.z)]+weights.w*bone[int(joints.w)];
  vec3 p=(m*vec4(vertex,1.)).xyz;
  p=orbit*(p-pivot);
  patchColor=lid;N=orbit*(mat3(m)*normal);U=uv;C=color;
  float w=far-p.z;
  gl_Position=stereo?viewProj*vec4(p+pivot+place,1.):vec4(p.xy*zoom,-p.z*.4*w,w);
 }`)
 shader(g.FRAGMENT_SHADER,`#version 300 es
 precision highp float;
 in vec4 patchColor;in vec3 N,C; in vec2 U;out vec4 pixel;
 uniform sampler2D portrait;uniform bool painted,body;uniform float light;
 void main(){
  vec3 shade=C;
  if(body){
   vec3 n=normalize(N);
   float diff=clamp(dot(n,vec3(-.39,.52,.76)),0.,1.);
   float rim=pow(max(0.,dot(n,vec3(.72,.45,-.49))),2.);
   float warm=pow(max(0.,dot(n,vec3(-.82,.34,-.31))),3.);
   float spec=pow(max(0.,dot(n,vec3(-.21,.24,.945))),26.);
   shade*=.796+.308*diff+.53*rim+.48*warm+.076*spec;
   shade.r*=.994+.045*diff;shade.b*=1.06-.073*diff;
   if(light==1.)shade*=vec3(1.06,1.,.95);
   if(light==2.)shade*=vec3(.94,.97,1.04)+vec3(.14,.14,.36)*rim;
  }
  vec3 tex=texture(portrait,U).rgb;
  vec3 rgb=shade*(painted?tex:vec3(1.));
  if(body&&patchColor.a>0.)rgb=rgb*(1.-patchColor.a)+patchColor.rgb*shade/max(C,vec3(.01));
  pixel=vec4(rgb,1.);
 }`)
 g.linkProgram(program);if(!g.getProgramParameter(program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(program))
 g.useProgram(program)
 const loc=n=>g.getUniformLocation(program,n)
 const textures=new Map()
 function buf(t,a){let b=g.createBuffer();g.bindBuffer(t,b);g.bufferData(t,a,g.STATIC_DRAW);return b}
 for(const p of parts){
  p.vao=g.createVertexArray();g.bindVertexArray(p.vao)
  for(let [name,data,n] of [['vertex',p.pos,3],['normal',p.normal,3],['uv',p.uv,2],['color',p.color,3],['joints',p.joints,4],['weights',p.weights,4]]){
   const id=g.getAttribLocation(program,name),b=buf(g.ARRAY_BUFFER,data)
   g.enableVertexAttribArray(id);g.vertexAttribPointer(id,n,g.FLOAT,false,0,0)
   if(name==='vertex')p.xyz=b
   if(name==='color')p.cbo=b
  }
  const lidLoc=g.getAttribLocation(program,'lid')
  if(p.lid){
   p.lidBuffer=buf(g.ARRAY_BUFFER,p.lid)
   g.enableVertexAttribArray(lidLoc);g.vertexAttribPointer(lidLoc,4,g.FLOAT,false,0,0)
  }else g.vertexAttrib4f(lidLoc,0,0,0,0)
  p.index=buf(g.ELEMENT_ARRAY_BUFFER,p.indices)
  if(p.tex&&!textures.has(p.tex)){
   const t=g.createTexture();textures.set(p.tex,t);g.bindTexture(g.TEXTURE_2D,t)
   g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,p.tex)
   g.generateMipmap(g.TEXTURE_2D);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR)
  }
 }
 const palette=g.createBuffer()
 g.uniformBlockBinding(program,g.getUniformBlockIndex(program,'Skeleton'),0)
 g.bindBufferBase(g.UNIFORM_BUFFER,0,palette);g.bufferData(g.UNIFORM_BUFFER,64*count,g.DYNAMIC_DRAW)
 g.enable(g.DEPTH_TEST);g.depthFunc(g.LEQUAL)
 // In VR the page's background picture hangs on a big screen behind her.
 const back=g.createProgram()
 for(const [t,src] of [[g.VERTEX_SHADER,`#version 300 es
 in vec2 corner;uniform mat4 viewProj;uniform vec3 center;uniform vec2 size;out vec2 U;
 void main(){U=vec2(corner.x*.5+.5,.5-corner.y*.5);gl_Position=viewProj*vec4(center+vec3(corner*size*.5,0.),1.);}`],[g.FRAGMENT_SHADER,`#version 300 es
 precision highp float;in vec2 U;uniform sampler2D picture;out vec4 pixel;
 void main(){pixel=vec4(texture(picture,U).rgb*.92,1.);}`]]){
  const sh=g.createShader(t);g.shaderSource(sh,src);g.compileShader(sh)
  if(!g.getShaderParameter(sh,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(sh))
  g.attachShader(back,sh)
 }
 g.linkProgram(back)
 const backVao=g.createVertexArray();g.bindVertexArray(backVao)
 buf(g.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]))
 const cornerLoc=g.getAttribLocation(back,'corner');g.enableVertexAttribArray(cornerLoc);g.vertexAttribPointer(cornerLoc,2,g.FLOAT,false,0,0)
 g.bindVertexArray(null)
 const backTex=g.createTexture();let backSrc=''
 function backdrop(img,viewProj,place){
  if(!img||!img.complete||!img.naturalWidth)return
  g.useProgram(back);g.activeTexture(g.TEXTURE0);g.bindTexture(g.TEXTURE_2D,backTex)
  if(img.currentSrc!==backSrc){
   backSrc=img.currentSrc
   g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,img)
   g.generateMipmap(g.TEXTURE_2D);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR)
  }
  const bl=n=>g.getUniformLocation(back,n)
  g.uniformMatrix4fv(bl('viewProj'),false,viewProj)
  g.uniform3fv(bl('center'),[place[0],place[1]+1.5,place[2]-4.5]);g.uniform2fv(bl('size'),[10,10*img.naturalHeight/img.naturalWidth])
  g.bindVertexArray(backVao);g.drawArrays(g.TRIANGLE_STRIP,0,4)
  g.useProgram(program)
 }
 return ({orbit,bones,zoom,far,pivot,light,stereo})=>{
  g.useProgram(program)
  g.bindBuffer(g.UNIFORM_BUFFER,palette);g.bufferSubData(g.UNIFORM_BUFFER,0,bones)
  g.uniformMatrix3fv(loc('orbit'),false,orbit);g.uniform2fv(loc('zoom'),zoom);g.uniform1f(loc('far'),far);g.uniform3fv(loc('pivot'),pivot);g.uniform1f(loc('light'),light)
  g.uniform1i(loc('stereo'),+!!stereo)
  for(const p of parts){
   if(p.hidden)continue
   g.bindVertexArray(p.vao)
   if(p.lid){g.bindBuffer(g.ARRAY_BUFFER,p.lidBuffer);g.bufferSubData(g.ARRAY_BUFFER,0,p.lid)}
   if(p.layers.length){g.bindBuffer(g.ARRAY_BUFFER,p.cbo);g.bufferSubData(g.ARRAY_BUFFER,0,p.color)}
   g.bindBuffer(g.ARRAY_BUFFER,p.xyz);g.bufferSubData(g.ARRAY_BUFFER,0,p.pos)
  }
  const draw=()=>{
   for(const p of parts){
    if(p.hidden)continue
    g.bindVertexArray(p.vao)
    g.uniform1i(loc('body'),+p.skin);g.uniform1i(loc('painted'),+!!p.tex)
    if(p.tex)g.bindTexture(g.TEXTURE_2D,textures.get(p.tex))
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,p.index);g.drawElements(g.TRIANGLES,p.indices.length,g.UNSIGNED_INT,0)
   }
  }
  if(stereo){
   g.bindFramebuffer(g.FRAMEBUFFER,stereo.fb)
   g.clearColor(.04,.04,.06,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT)
   for(const v of stereo.views){
    g.viewport(...v.viewport)
    backdrop(stereo.backdrop,v.viewProj,stereo.place)
    g.uniformMatrix4fv(loc('viewProj'),false,v.viewProj);g.uniform3fv(loc('place'),stereo.place)
    draw()
   }
   g.bindVertexArray(null);g.bindFramebuffer(g.FRAMEBUFFER,null);g.clearColor(0,0,0,0)
   return
  }
  g.viewport(0,0,g.canvas.width,g.canvas.height);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT)
  draw()
 }
}
