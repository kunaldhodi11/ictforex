/* ICT FOREX — procedural Three.js global-market globe.
   Adapted as a lightweight, original scene; no template replacement or build step. */
(async function(){
  'use strict';
  var hero=document.querySelector('.ifa-editorial-hero');
  var layout=hero&&hero.querySelector('.ifa-editorial-layout');
  if(!hero||!layout||layout.querySelector('.ifa-3d-globe-wrap'))return;

  var link=document.createElement('link');
  link.rel='stylesheet';link.href='/assets/css/ict-3d-home.css?v=20261229-1';
  document.head.appendChild(link);

  var wrap=document.createElement('div');
  wrap.className='ifa-3d-globe-wrap';
  wrap.setAttribute('aria-hidden','true');
  var canvas=document.createElement('canvas');
  canvas.className='ifa-3d-globe-canvas';
  var fallback=document.createElement('div');fallback.className='ifa-3d-fallback';
  var meta=document.createElement('div');meta.className='ifa-3d-globe-meta';
  meta.textContent='GLOBAL MARKET NETWORK';
  wrap.appendChild(fallback);wrap.appendChild(canvas);wrap.appendChild(meta);
  layout.appendChild(wrap);

  var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var coarse=window.matchMedia&&window.matchMedia('(pointer: coarse)').matches;
  var THREE;
  try{
    THREE=await import('https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.module.js');
  }catch(err){wrap.classList.add('is-fallback');return;}

  var renderer;
  try{
    renderer=new THREE.WebGLRenderer({canvas:canvas,alpha:true,antialias:!coarse,powerPreference:'low-power'});
  }catch(err){wrap.classList.add('is-fallback');return;}

  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,coarse?1:1.35));
  renderer.setClearColor(0x000000,0);
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.12;

  var scene=new THREE.Scene();
  var camera=new THREE.PerspectiveCamera(34,1,.1,100);
  camera.position.set(0,0,6.1);

  scene.add(new THREE.AmbientLight(0x9fb9bd,1.25));
  var key=new THREE.PointLight(0xe6bd79,26,18);key.position.set(3.4,2.6,4.5);scene.add(key);
  var emerald=new THREE.PointLight(0x16b98b,18,16);emerald.position.set(-3,-1.5,2.5);scene.add(emerald);
  var rim=new THREE.DirectionalLight(0x7899b0,1.2);rim.position.set(-4,2,-3);scene.add(rim);

  var globe=new THREE.Group();scene.add(globe);
  var sphere=new THREE.Mesh(
    new THREE.SphereGeometry(1.48,48,36),
    new THREE.MeshPhysicalMaterial({color:0x102432,metalness:.48,roughness:.42,clearcoat:.32,clearcoatRoughness:.5})
  );
  globe.add(sphere);

  var grid=new THREE.Group();globe.add(grid);
  var gold=0xc6a05a;
  function line(points,opacity){
    var g=new THREE.BufferGeometry().setFromPoints(points);
    var m=new THREE.LineBasicMaterial({color:gold,transparent:true,opacity:opacity,depthWrite:false});
    grid.add(new THREE.Line(g,m));
  }
  for(var lat=-60;lat<=60;lat+=30){
    var pts=[],r=1.492*Math.cos(lat*Math.PI/180),y=1.492*Math.sin(lat*Math.PI/180);
    for(var a=0;a<=96;a++){var t=a/96*Math.PI*2;pts.push(new THREE.Vector3(r*Math.cos(t),y,r*Math.sin(t)));}
    line(pts,lat===0?.36:.18);
  }
  for(var lon=0;lon<180;lon+=30){
    var p=[],ang=lon*Math.PI/180;
    for(var k=0;k<=96;k++){var t=k/96*Math.PI*2;p.push(new THREE.Vector3(1.492*Math.cos(t)*Math.cos(ang),1.492*Math.sin(t),1.492*Math.cos(t)*Math.sin(ang)));}
    line(p,.2);
  }

  // A subtle constellation of market nodes distributed over the globe surface.
  var nodePositions=[];
  var count=coarse?220:420;
  for(var n=0;n<count;n++){
    var y=1-2*(n+.5)/count;
    var radius=Math.sqrt(1-y*y),theta=Math.PI*(3-Math.sqrt(5))*n;
    var v=new THREE.Vector3(Math.cos(theta)*radius,y,Math.sin(theta)*radius).multiplyScalar(1.505);
    nodePositions.push(v.x,v.y,v.z);
  }
  var nodeGeo=new THREE.BufferGeometry();
  nodeGeo.setAttribute('position',new THREE.Float32BufferAttribute(nodePositions,3));
  var nodes=new THREE.Points(nodeGeo,new THREE.PointsMaterial({color:0xd8b879,size:coarse?.018:.014,transparent:true,opacity:.72,sizeAttenuation:true}));
  globe.add(nodes);

  // Fine orbit rings echo the Heliodon metallic-object treatment without obscuring the copy.
  var orbitMat=new THREE.MeshBasicMaterial({color:0xc6a05a,transparent:true,opacity:.34});
  var orbit1=new THREE.Mesh(new THREE.TorusGeometry(1.92,.006,6,180),orbitMat);
  orbit1.rotation.set(.9,.25,.3);globe.add(orbit1);
  var orbit2=new THREE.Mesh(new THREE.TorusGeometry(2.08,.004,6,180),new THREE.MeshBasicMaterial({color:0x21b98b,transparent:true,opacity:.28}));
  orbit2.rotation.set(1.28,-.45,.6);globe.add(orbit2);

  // A few brighter hubs and restrained connecting arcs.
  var hubs=[[-.62,.42,.67],[.75,.22,.58],[.12,-.72,.68],[-.82,-.18,.42],[.58,-.48,.62]];
  hubs.forEach(function(h){
    var v=new THREE.Vector3(h[0],h[1],h[2]).normalize().multiplyScalar(1.53);
    var dot=new THREE.Mesh(new THREE.SphereGeometry(.027,10,8),new THREE.MeshBasicMaterial({color:0xf1cf8a}));
    dot.position.copy(v);globe.add(dot);
    var glow=new THREE.Mesh(new THREE.SphereGeometry(.075,10,8),new THREE.MeshBasicMaterial({color:0xd9ad61,transparent:true,opacity:.12}));
    glow.position.copy(v);globe.add(glow);
  });

  var active=false,raf=0,elapsed=0,last=0;
  var pointer={x:0,y:0,tx:0,ty:0};
  if(!coarse&&!reduce){
    window.addEventListener('pointermove',function(e){
      var r=wrap.getBoundingClientRect();
      if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom){
        pointer.tx=((e.clientX-r.left)/r.width-.5)*.35;
        pointer.ty=((e.clientY-r.top)/r.height-.5)*.22;
      }else{pointer.tx=0;pointer.ty=0;}
    },{passive:true});
  }
  function resize(){
    var w=Math.max(1,wrap.clientWidth),h=Math.max(1,wrap.clientHeight);
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
  }
  var ro=window.ResizeObserver?new ResizeObserver(resize):null;
  if(ro)ro.observe(wrap);else window.addEventListener('resize',resize,{passive:true});
  resize();

  function frame(now){
    raf=0;if(!active||document.hidden)return;
    if(now-last<30){raf=requestAnimationFrame(frame);return;}
    var dt=Math.min(.05,(now-last||16)/1000);last=now;elapsed+=dt;
    if(!reduce){
      pointer.x+=(pointer.tx-pointer.x)*.035;pointer.y+=(pointer.ty-pointer.y)*.035;
      globe.rotation.y=elapsed*.105+pointer.x;
      globe.rotation.x=.12+pointer.y+Math.sin(elapsed*.22)*.035;
      orbit1.rotation.z+=dt*.035;orbit2.rotation.z-=dt*.022;
    }
    renderer.render(scene,camera);
    raf=requestAnimationFrame(frame);
  }
  function start(){if(active||document.hidden)return;active=true;last=performance.now();raf=requestAnimationFrame(frame);}
  function stop(){active=false;if(raf)cancelAnimationFrame(raf);raf=0;}
  if(reduce){globe.rotation.set(.18,.62,0);renderer.render(scene,camera);}
  else{
    var io=new IntersectionObserver(function(entries){
      if(entries[0]&&entries[0].isIntersecting)start();else stop();
    },{threshold:0.01});
    io.observe(hero);
    document.addEventListener('visibilitychange',function(){if(document.hidden)stop();else if(hero.getBoundingClientRect().bottom>0&&hero.getBoundingClientRect().top<innerHeight)start();});
  }
  fallback.style.display='none';
})();