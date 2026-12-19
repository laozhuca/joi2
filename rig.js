// Compact reader for the bundled GLB. Retains sparse blend shape deltas.
export async function loadRig(canvas,onProgress){
 // Read the model in pieces so the page can show how far the download is.
 const res=await fetch(new URL('models/Mira-3D.glb',import.meta.url))
 if(!res.ok)throw Error('model '+res.status)
 const total=+res.headers.get('content-length')||37017884,chunks=[];let got=0
 for(const reader=res.body.getReader();;){const {done,value}=await reader.read();if(done)break;chunks.push(value);got+=value.length;onProgress?.(Math.min(1,got/total))}
 const all=new Uint8Array(got);got=0;for(const c of chunks){all.set(c,got);got+=c.length}
 const file=all.buffer
 const size=new DataView(file).getUint32(12,true)
 const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(file,20,size)))
 const bytes=(id,T)=>{const v=doc.bufferViews[id];return new T(file,28+size+v.byteOffset,v.byteLength/T.BYTES_PER_ELEMENT)}
 const access=id=>{const a=doc.accessors[id];return bytes(a.bufferView,a.componentType===5126?Float32Array:Uint32Array)}
 const images=await Promise.all(doc.images.map(async def=>{
  const url=URL.createObjectURL(new Blob([bytes(def.bufferView,Uint8Array)],{type:def.mimeType}))
  const img=new Image();img.src=url;await img.decode();URL.revokeObjectURL(url);return img
 }))
 // A quarter-strength eye fit is baked into the four speech targets.
 // The studio can reweight this region independently of articulation.
 const eyeFit=doc.meshes[0].extras.speechEyes
 const faceMask=name=>name.startsWith('Pose ')&&!['Pose Ah','Pose Ee','Pose Oh','Pose F V'].includes(name)
 const parts=doc.meshes.map((m,i)=>{
  const p=m.primitives[0],a=p.attributes,targets=[]
  for(const [index,t] of (p.targets||[]).entries()){
   const s=doc.accessors[t.POSITION].sparse
   targets.push([m.extras.targetNames[index],bytes(s.indices.bufferView,Uint32Array),bytes(s.values.bufferView,Float32Array)])
  }
  const base=access(a.POSITION),color=access(a.COLOR_0).map(v=>v**(1/2.2))
  const weights=access(a.WEIGHTS_0),moving=[]
  for(let j=0;j<weights.length;j+=4)if(weights[j+3]>0)moving.push(j/4)
  const ocular=/^(Eye|Glint|Lashes) /.test(m.name)
  const isTooth=m.name.endsWith('teeth')
  const layers=Object.entries(m.extras?.poseTint||{}).map(([name,[index,delta]])=>
    [name,bytes(index,Uint32Array),bytes(delta,Int8Array)])
  const closed=Object.entries(m.extras?.lidColor||{}).map(([name,[index,rgba]])=>
   [name,bytes(index,Uint32Array),bytes(rgba,Uint8Array)])
  const lid=closed.length?new Float32Array(base.length/3*4):null
  return {ocular,closed,lid,layers,baseColor:layers.length?color.slice():null,moving,isTooth,baseNormal:access(a.NORMAL).slice(),base,pos:base.slice(),indices:access(p.indices),uv:access(a.TEXCOORD_0),normal:access(a.NORMAL),weights:access(a.WEIGHTS_0),targets,color,skin:i===0||m.name==='Hair',tex:images[doc.materials[p.material].pbrMetallicRoughness.baseColorTexture?.index]}
 })
 // The separate locks use the portrait shader and the same sway dial.
 // The other hair keys follow pitch and roll in the two baked takes.
 const automatic=new Set(['Hair Back','Hair Left','Hair Right'])
 const names=[...new Set(['Jaw Open','Lip Part','Pucker','Stretch',...parts.flatMap(p=>p.targets.map(x=>x[0]))])].filter(n=>!automatic.has(n))
 const jawIndex=doc.nodes.findIndex(n=>n.name==='Mandible')
 const inverseBind=access(doc.skins[0].inverseBindMatrices),o=16*doc.skins[0].joints.indexOf(jawIndex)
 const hx=-inverseBind[o+12],hy=-inverseBind[o+13],hz=-inverseBind[o+14]
 // Head-local axis in glTF coordinates. Older rigs opened around local X.
 const [ax,ay,az]=doc.nodes[jawIndex].extras?.hingeAxis||[1,0,0]

 // Sample the uniformly spaced GLB keys. Both takes use one shared
 // clock for the head, mandible, eyelids, lashes and lip deformation.
 function decode(action){
  const tracks=action.channels.map(ch=>{
   const sampler=action.samplers[ch.sampler],node=doc.nodes[ch.target.node]
   return {mandible:ch.target.node===jawIndex,values:access(sampler.output),
    rest:ch.target.path==='translation'?node.translation:null,
    weights:ch.target.path==='weights'?doc.meshes[node.mesh].extras.targetNames:null}
  })
  const timeline=access(action.samplers[0].input),duration=timeline.at(-1)
  function sample(t){
   const f=Math.max(0,Math.min(t/duration,1))*(timeline.length-1)
   const a=Math.floor(f),b=Math.ceil(f),u=f-a,pose={}
   let q=[0,0,0,1]
   for(let {values:v,weights:k,mandible,rest} of tracks){
    const stride=k?k.length:rest?3:4
    const read=j=>v[a*stride+j]*(1-u)+v[b*stride+j]*u
    if(rest){
     pose.headOffset=rest.map((r,j)=>read(j)-r)
    }else if(k){
     for(let j=0;j<k.length;j++)pose[k[j]]=read(j)
    }else{
     const [X,Y,Z,W]=q,[x,y,z,w]=[0,1,2,3].map(read)
     if(mandible){pose['Jaw Open']=2*Math.atan2(x*ax+y*ay+z*az,w)/(Math.PI/15);continue}
     q=[W*x+X*w+Y*z-Z*y,W*y+Y*w+Z*x-X*z,W*z+Z*w+X*y-Y*x,W*w-X*x-Y*y-Z*z]
    }
   }
   const norm=Math.hypot(...q)
   const [x,y,z,w]=q.map(v=>v/norm)
   pose.headMatrix=new Float32Array([1-2*y*y-2*z*z,2*x*y+2*w*z,2*x*z-2*w*y,2*x*y-2*w*z,1-2*x*x-2*z*z,2*y*z+2*w*x,2*x*z+2*w*y,2*y*z-2*w*x,1-2*x*x-2*y*y])
   return pose
  }
  return {sample,duration,...action.extras}
 }
 const {sample:reel,duration}=decode(doc.animations[0])
 const smile=decode(doc.animations.find(a=>a.name==='Neutral to Smile'))
 const unit=x=>Math.max(0,Math.min(1,x))
 // Use the same regional weights for the material and the geometry.
 // All positions are in rest space, with positive Y pointing up.
 function influence(name,amount,pose,part,i,eyeWeight){
  const {base,skin,ocular}=part
  const y=base[i+1]
  if(eyeWeight!=null&&(ocular||(skin&&y>=eyeFit.minY)))amount=eyeWeight/eyeFit.strength
  const expression=faceMask(name)
  if(expression)amount*=1-(pose.speechMix||0)*unit((.398-y)/.03)
  if(expression||eyeWeight!=null||name==='Eyes Wide'||name==='Squint'){
   const blink=pose[base[i]<0?'Blink R':'Blink L']||0
   if(blink)amount*=1-blink*unit(Math.min((.477-y)/.022,(y-.397)/.015))
  }
  return amount
 }
 const view={zoom:1,yaw:0,tilt:0,wire:false,spin:false,light:0}
 const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:false})
 const paint=gl?graphics(gl,parts):software(canvas,parts)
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
 function render(pose){
  if(xr&&!xr.frame)return
  let w=canvas.clientWidth,h=canvas.clientHeight
  if(!xr&&(!w||!h))return
  let scale=Math.min(devicePixelRatio,gl?2:1,(gl?1950:720)/Math.max(w,h))
  if(!xr&&canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)}
  if(!pose.headMatrix){
   // Apply the same tilt response to unscripted idle and speech movement.
   pose['Hair Back']=unit(-(pose.nod||0)*180/(Math.PI*9.5))
   const roll=(pose.roll||0)*180/(Math.PI*10.5)
   pose['Hair Left']=unit(roll)
   pose['Hair Right']=unit(-roll)
  }
  const angle=(pose['Jaw Open']||0)*Math.PI/15
  const sealed=angle<Math.PI/9000&&(pose['Lip Part']||0)<.1&&(pose['Teeth Show']||0)<.05&&(pose['F V']||0)<.05
  for(const part of parts){
   const {base,pos,targets,weights,moving,normal,baseNormal}=part
   part.hidden=view.teeth?!part.isTooth:part.isTooth&&sealed
   if(part.hidden)continue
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
     if(view.teeth)break // Show the arches without shadows cast by the lips.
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
   // Rotate both positions and normals around the fitted jaw axis.
   // The lower teeth have full weight. The upper teeth stay on Head.
   for(const j of moving){
    const a=angle*weights[4*j+3],c=Math.cos(a),s=Math.sin(a),i=3*j
    const x=pos[i]-hx,y=pos[i+1]-hy,z=pos[i+2]-hz
    const d=(1-c)*(ax*x+ay*y+az*z)
    pos[i]=hx+c*x+s*(ay*z-az*y)+ax*d
    pos[i+1]=hy+c*y+s*(az*x-ax*z)+ay*d
    pos[i+2]=hz+c*z+s*(ax*y-ay*x)+az*d
    const nx=baseNormal[i],ny=baseNormal[i+1],nz=baseNormal[i+2]
    const dn=(1-c)*(ax*nx+ay*ny+az*nz)
    normal[i]=c*nx+s*(ay*nz-az*ny)+ax*dn
    normal[i+1]=c*ny+s*(az*nx-ax*nz)+ay*dn
    normal[i+2]=c*nz+s*(ax*ny-ay*nx)+az*dn
   }
   if(view.teeth)for(let j=0;j<pos.length;j+=3){
    pos[j]=(pos[j]-.0005)*5.7
    pos[j+1]=(pos[j+1]-.342)*5.7+.39
    pos[j+2]=(pos[j+2]-.076)*5.7
   }
  }
  const orbit=rotate(view.yaw,view.tilt,0),head=view.teeth?rotate(0,0,0):pose.headMatrix||rotate(pose.turn||0,pose.nod||0,pose.roll||0)
  let a=canvas.width/canvas.height,s=2*view.zoom/Math.max(.566,.49/a)
  let stereo=null
  if(xr){
   const seen=xr.frame.getViewerPose(xr.space)
   if(!seen)return
   if(!xr.place){
    // Stand her about 80 cm in front of where the visitor first looks, at eye level.
    const p=seen.transform.position
    xr.place=[p.x,p.y-.06,p.z-.8]
   }
   stereo={fb:xr.layer.framebuffer,place:xr.place,backdrop:view.backdrop,
    views:seen.views.map(v=>{const r=xr.layer.getViewport(v);return {viewport:[r.x,r.y,r.width,r.height],viewProj:multiply(v.projectionMatrix,v.transform.inverse.matrix)}})}
  }
  paint({offset:view.teeth?null:pose.headOffset,isolate:view.teeth,orbit:stereo?rotate(0,0,0):orbit,head,zoom:[s/a,s],wire:!stereo&&view.wire&&!view.teeth,breath:view.teeth?0:pose.breath||0,light:view.light,stereo})
 }
 return {names,render,view,reel,duration,smile,enterXR:gl&&navigator.xr?enterXR:null,inXR:()=>!!xr,exitXR:()=>xr?.session.end()}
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
function graphics(g,parts){
 const program=g.createProgram()
 function shader(t,src){
  const s=g.createShader(t);g.shaderSource(s,src);g.compileShader(s)
  if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(s))
  g.attachShader(program,s)
 }
 shader(g.VERTEX_SHADER,`#version 300 es
 precision highp float;
 in vec4 lid;out vec4 patchColor;
 in vec3 vertex,normal,color;in vec2 uv;in vec4 weights;
 out vec3 N,C;out vec2 U;
 uniform mat3 orbit,head;uniform vec3 offset;uniform float neck;uniform vec2 zoom;uniform float breath;
 uniform bool stereo;uniform mat4 viewProj;uniform vec3 place;
 void main(){
  vec3 pivot=vec3(0.,.345,-.009);
  float w=weights.z+weights.w+neck*weights.y;
  vec3 p=mix(vertex,head*(vertex-pivot)+pivot+offset,w);
  p.y+=breath*(.004-.002*w);
  p=orbit*(p-vec3(0.,.39,0.));
  patchColor=lid;N=orbit*mix(normal,head*normal,w);U=uv;C=color;
  gl_Position=stereo?viewProj*vec4(p+place,1.):vec4(p.xy*zoom*1.57/(1.57-p.z),-p.z*2.,1.);
 }`)
 shader(g.FRAGMENT_SHADER,`#version 300 es
 precision highp float;
 in vec4 patchColor;in vec3 N,C; in vec2 U;out vec4 pixel;
 uniform sampler2D portrait;uniform bool painted,body,wire,isolate;uniform float light;
 void main(){
  if(wire){pixel=vec4(.25,.14,.2,.46);return;}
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
  if(isolate){
   vec3 n=normalize(N);
   float tone=.71+.36*clamp(dot(n,vec3(-.41,.46,.79)),0.,1.)+.08*pow(clamp(dot(n,vec3(-.23,.31,.92)),0.,1.),20.);
   shade=tone*(.71+.29*C);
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
  for(let [name,data,n] of [['vertex',p.pos,3],['normal',p.normal,3],['uv',p.uv,2],['color',p.color,3],['weights',p.weights,4]]){
   const id=g.getAttribLocation(program,name),b=buf(g.ARRAY_BUFFER,data)
   g.enableVertexAttribArray(id);g.vertexAttribPointer(id,n,g.FLOAT,false,0,0)
   if(name==='vertex')p.xyz=b
   if(name==='normal')p.nbo=b
   if(name==='color')p.cbo=b
  }
  const lidLoc=g.getAttribLocation(program,'lid')
  if(p.lid){
   p.lidBuffer=buf(g.ARRAY_BUFFER,p.lid)
   g.enableVertexAttribArray(lidLoc);g.vertexAttribPointer(lidLoc,4,g.FLOAT,false,0,0)
  }else g.vertexAttrib4f(lidLoc,0,0,0,0)
  if(p.skin){
   const edge=new Uint32Array(p.indices.length*2)
   for(let i=0;i<p.indices.length;i+=3){
    const a=p.indices[i],b=p.indices[i+1],c=p.indices[i+2]
    edge.set([a,b,b,c,c,a],i*2)
   }
   p.edges=buf(g.ELEMENT_ARRAY_BUFFER,edge)
  }
  p.index=buf(g.ELEMENT_ARRAY_BUFFER,p.indices)
  if(p.tex&&!textures.has(p.tex)){
   const t=g.createTexture();textures.set(p.tex,t);g.bindTexture(g.TEXTURE_2D,t)
   g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,p.tex)
   g.generateMipmap(g.TEXTURE_2D);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR)
  }
 }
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
  g.uniform3fv(bl('center'),[place[0],place[1]+.1,place[2]-4.5]);g.uniform2fv(bl('size'),[10,10*img.naturalHeight/img.naturalWidth])
  g.bindVertexArray(backVao);g.drawArrays(g.TRIANGLE_STRIP,0,4)
  g.useProgram(program)
 }
 return ({isolate,orbit,head,zoom,wire,breath,light,offset,stereo})=>{
  g.useProgram(program)
  g.uniform3fv(loc('offset'),offset||[0,0,0])
  g.uniform1f(loc('neck'),offset?0:.24)
  g.uniformMatrix3fv(loc('orbit'),false,orbit);g.uniformMatrix3fv(loc('head'),false,head);g.uniform2fv(loc('zoom'),zoom)
  g.uniform1i(loc('isolate'),+!!isolate);g.uniform1f(loc('breath'),breath);g.uniform1f(loc('light'),light);g.uniform1i(loc('wire'),0)
  g.uniform1i(loc('stereo'),+!!stereo)
  for(const p of parts){
   if(p.hidden)continue
   g.bindVertexArray(p.vao)
   if(p.lid){g.bindBuffer(g.ARRAY_BUFFER,p.lidBuffer);g.bufferSubData(g.ARRAY_BUFFER,0,p.lid)}
   if(p.layers.length){g.bindBuffer(g.ARRAY_BUFFER,p.cbo);g.bufferSubData(g.ARRAY_BUFFER,0,p.color)}
   if(p.moving.length){g.bindBuffer(g.ARRAY_BUFFER,p.nbo);g.bufferSubData(g.ARRAY_BUFFER,0,p.normal)}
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
  if(wire){g.enable(g.POLYGON_OFFSET_FILL);g.polygonOffset(1,1)}
  draw()
  if(wire){
   g.disable(g.POLYGON_OFFSET_FILL);g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA)
   g.uniform1i(loc('wire'),1)
   for(const p of parts){
    if(!p.edges||p.hidden)continue
    g.bindVertexArray(p.vao);g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,p.edges)
    g.drawElements(g.LINES,p.indices.length*2,g.UNSIGNED_INT,0)
   }
   g.disable(g.BLEND)
  }
 }
}
// Depth-buffered fallback for devices without WebGL 2.
function software(canvas,parts){
 const ctx=canvas.getContext('2d'),maps=new Map()
 for(const p of parts){
  if(p.tex&&!maps.has(p.tex)){
   let el=document.createElement('canvas');el.width=el.height=2048
   let c=el.getContext('2d');c.drawImage(p.tex,0,0)
   maps.set(p.tex,c.getImageData(0,0,2048,2048).data)
  }
  p.project=p.pos.slice();p.shade=p.color.slice()
 }
 let image,depth
 return ({isolate,orbit:r,head:m,zoom,wire,breath,light,offset})=>{
  const [ox,oy,oz]=offset||[0,0,0],neck=offset?0:.24
  const w=canvas.width,h=canvas.height
  if(!image||w!==image.width||h!==image.height){image=ctx.createImageData(w,h);depth=new Float32Array(w*h)}
  depth.fill(-10);const out=image.data;out.fill(0)
  for(const p of parts){
   if(p.hidden)continue
   const {project:q,shade:s,pos,normal:n,color,uv,indices:f,weights}=p,tex=maps.get(p.tex)
   for(let j=0,k=0;j<pos.length;j+=3,k+=4){
    const t=weights[k+2]+weights[k+3]+neck*weights[k+1],x=pos[j],y=pos[j+1]-.345,z=pos[j+2]+.009
    const X=x+t*(m[0]*x+m[3]*y+m[6]*z+ox-x),Y=y+t*(m[1]*x+m[4]*y+m[7]*z+oy-y)-.045+breath*(.004-.002*t),Z=z+t*(m[2]*x+m[5]*y+m[8]*z+oz-z)-.009
    const d=X*r[2]+Y*r[5]+Z*r[8],b=1.57/(1.57-d)
    q[j]=w*.5*(1+(X*r[0]+Y*r[3]+Z*r[6])*b*zoom[0]);q[j+1]=h*.5*(1-(X*r[1]+Y*r[4]+Z*r[7])*b*zoom[1]);q[j+2]=d
    if(!p.skin&&!isolate){
     if(p.layers.length){s[j]=color[j];s[j+1]=color[j+1];s[j+2]=color[j+2]}
     continue
    }
    const nx=n[j],ny=n[j+1],nz=n[j+2]
    const a=r[0]*nx+r[3]*ny+r[6]*nz,c=r[1]*nx+r[4]*ny+r[7]*nz,e=r[2]*nx+r[5]*ny+r[8]*nz
    if(isolate){
     const tone=.71+.36*Math.min(1,Math.max(0,-.41*a+.46*c+.79*e))+.08*Math.min(1,Math.max(0,-.23*a+.31*c+.92*e))**20
     for(let l=j;l<j+3;l++)s[l]=tone*(.71+.29*color[l])
     continue
    }
    const val=.8+.31*Math.max(0,-a*.39+.52*c+.76*e)+.39*Math.max(0,.72*a+.45*c-.49*e)**2+.31*Math.max(0,-.82*a+.34*c-.31*e)**2
    s[j]=color[j]*val*(light===2?.95:light===1?1.08:1.02);s[j+1]=color[j+1]*val;s[j+2]=color[j+2]*val*(light===1?.96:light===2?1.08:1)
   }
   for(let i=0;i<f.length;i+=3){
    const A=f[i],B=f[i+1],C=f[i+2],a=3*A,b=3*B,c=3*C,x=q[a],y=q[a+1],sx=q[b]-x,sy=q[b+1]-y,tx=q[c]-x,ty=q[c+1]-y,D=sx*ty-sy*tx
    if(!D)continue
    const l=Math.max(0,Math.floor(x+Math.min(sx,tx,0))),t=Math.max(0,Math.floor(y+Math.min(sy,ty,0))),end=Math.min(h,y+Math.max(sy,ty,0)),right=Math.min(w,x+Math.max(sx,tx,0))
    for(let Y=t;Y<end;Y++)for(let X=l;X<right;X++){
     let u=((X+.5-x)*ty-(Y+.5-y)*tx)/D,v=((Y+.5-y)*sx-(X+.5-x)*sy)/D,L=1-u-v
     if(Math.min(u,v,L)<-.00001)continue
     const j=Y*w+X,d=L*q[a+2]+u*q[b+2]+v*q[c+2]
     if(d<depth[j])continue
     depth[j]=d
     let pix=tex?4*(((uv[2*A]*L+uv[2*B]*u+uv[2*C]*v)*2048|0)+2048*((uv[2*A+1]*L+uv[2*B+1]*u+uv[2*C+1]*v)*2048|0)):0
     for(let n=0;n<3;n++)out[4*j+n]=(tex?tex[pix+n]:255)*(L*s[a+n]+u*s[b+n]+v*s[c+n])*(wire&&p.skin&&Math.min(u,v,L)<.065?.52:1)
     if(p.lid){
      const alpha=L*p.lid[4*A+3]+u*p.lid[4*B+3]+v*p.lid[4*C+3]
      if(alpha>0)for(let n=0;n<3;n++){
       const rgb=L*p.lid[4*A+n]+u*p.lid[4*B+n]+v*p.lid[4*C+n]
       out[4*j+n]=out[4*j+n]*(1-alpha)+255*rgb
      }
     }
     out[4*j+3]=255
    }
   }
  }
  ctx.putImageData(image,0,0)
 }
}
