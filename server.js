import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename=fileURLToPath(import.meta.url);
const __dirname=path.dirname(__filename);
const PORT=process.env.PORT||3000;
const app=express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname,'public'),{extensions:['html']}));

const server=http.createServer(app);
const wss=new WebSocketServer({server,perMessageDeflate:false});

const players=new Map();
const WORLD_LIMIT=42;
const MAX_SPEED=10.5;
const SNAPSHOT_HZ=20;
const MAX_HP=100;
const CLIP_SIZE=24;
const FIRE_INTERVAL_MS=105;
const RELOAD_MS=1250;
const SHOT_RANGE=55;
const SHOT_DAMAGE=25;
const BODY_RADIUS=.56;
let spawnSeq=0;

const MAP_COLLIDERS=[];
function addBox(x,y,z,sx,sy,sz){MAP_COLLIDERS.push({minX:x-sx/2,maxX:x+sx/2,minY:y,maxY:y+sy,minZ:z-sz/2,maxZ:z+sz/2});}
addBox(0,0,-14,15,3,2);addBox(-12,0,0,2,4,15);addBox(12,0,2,2,4,14);addBox(0,0,15,18,2.4,2);
addBox(-4,0,-3,5,1.6,3);addBox(5,0,5,4,2.2,4);addBox(1,0,1,2.2,1.1,7);addBox(-8,0,9,4,1.8,4);addBox(9,0,-8,5,2.5,3);
for(let i=-2;i<=2;i++){addBox(-19+i*9,0,-24,5,1.1,5);addBox(20-i*8,0,24,4,1.3,4);}

app.get('/health',(_req,res)=>res.status(200).json({ok:true,players:players.size}));

function id8(){return crypto.randomBytes(6).toString('hex');}
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function cleanName(v){const s=String(v??'').trim().replace(/[^a-zA-Z0-9 _-]/g,'').slice(0,18);return s||'Player';}
function safeNum(v,fallback=0){return Number.isFinite(Number(v))?Number(v):fallback;}
function send(ws,data){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(data));}
function broadcast(data,except=null){const packet=JSON.stringify(data);for(const client of wss.clients){if(client!==except&&client.readyState===WebSocket.OPEN)client.send(packet);}}
function spawnForIndex(index=0){const angle=(index*2.399963229728653)%(Math.PI*2);const radius=6+(index%5)*1.65;return{x:Math.cos(angle)*radius,y:1.72,z:Math.sin(angle)*radius};}
function respawnPlayer(p){const s=spawnForIndex(spawnSeq++);p.x=s.x;p.y=s.y;p.z=s.z;p.vx=p.vy=p.vz=0;p.hp=MAX_HP;p.ammo=CLIP_SIZE;p.dead=false;p.reloadEnd=0;p.lastMoveAt=Date.now();broadcast({t:'respawn',player:publicPlayer(p)});}
function finishReload(p,now=Date.now()){if(p.reloadEnd&&now>=p.reloadEnd){p.reloadEnd=0;p.ammo=CLIP_SIZE;send(p.ws,{t:'weaponState',ammo:p.ammo,reloading:false,hp:p.hp});}}

function raySphere(ox,oy,oz,dx,dy,dz,cx,cy,cz,r,maxDist){const lx=cx-ox,ly=cy-oy,lz=cz-oz;const tca=lx*dx+ly*dy+lz*dz;const d2=lx*lx+ly*ly+lz*lz-tca*tca;const r2=r*r;if(d2>r2)return Infinity;const thc=Math.sqrt(Math.max(0,r2-d2));let t=tca-thc;if(t<0)t=tca+thc;return t>=0&&t<=maxDist?t:Infinity;}
function rayAabb(ox,oy,oz,dx,dy,dz,b,maxDist){let tmin=0,tmax=maxDist;for(const [o,d,min,max] of [[ox,dx,b.minX,b.maxX],[oy,dy,b.minY,b.maxY],[oz,dz,b.minZ,b.maxZ]]){if(Math.abs(d)<1e-8){if(o<min||o>max)return Infinity;continue;}let t1=(min-o)/d,t2=(max-o)/d;if(t1>t2)[t1,t2]=[t2,t1];tmin=Math.max(tmin,t1);tmax=Math.min(tmax,t2);if(tmax<tmin)return Infinity;}return tmin>=0?tmin:Infinity;}
function nearestWorldHit(ox,oy,oz,dx,dy,dz,maxDist){let best=maxDist;for(const b of MAP_COLLIDERS){const t=rayAabb(ox,oy,oz,dx,dy,dz,b,best);if(t<best)best=t;}const groundT=dy<-.0001?(0-oy)/dy:Infinity;if(groundT>=0&&groundT<best)best=groundT;return best;}

wss.on('connection',ws=>{
  const id=id8();const spawn=spawnForIndex(spawnSeq++);
  const player={id,name:`Player-${id.slice(0,4)}`,x:spawn.x,y:spawn.y,z:spawn.z,yaw:0,pitch:0,vx:0,vy:0,vz:0,hp:MAX_HP,ammo:CLIP_SIZE,kills:0,deaths:0,dead:false,reloadEnd:0,lastMoveAt:Date.now(),lastShotAt:0,ws};
  players.set(id,player);
  send(ws,{t:'welcome',id,now:Date.now(),player:publicPlayer(player),players:[...players.values()].map(publicPlayer)});
  broadcast({t:'join',player:publicPlayer(player)},ws);

  ws.on('message',raw=>{
    let msg;try{msg=JSON.parse(raw.toString());}catch{return;}if(!msg||typeof msg.t!=='string')return;
    if(msg.t==='hello'){player.name=cleanName(msg.name);broadcast({t:'rename',id,name:player.name});return;}
    if(msg.t==='move'){
      if(player.dead)return;
      const now=Date.now();const dt=clamp((now-player.lastMoveAt)/1000,1/120,.25);
      const nx=clamp(safeNum(msg.x,player.x),-WORLD_LIMIT,WORLD_LIMIT),ny=clamp(safeNum(msg.y,player.y),.2,16),nz=clamp(safeNum(msg.z,player.z),-WORLD_LIMIT,WORLD_LIMIT);
      const ddx=nx-player.x,ddy=ny-player.y,ddz=nz-player.z;const planar=Math.hypot(ddx,ddz);const maxPlanar=MAX_SPEED*dt+.65;const scale=planar>maxPlanar?maxPlanar/Math.max(planar,1e-6):1;
      player.x+=ddx*scale;player.z+=ddz*scale;player.y+=clamp(ddy,-14*dt-.6,14*dt+.6);player.yaw=safeNum(msg.yaw,player.yaw);player.pitch=clamp(safeNum(msg.pitch,player.pitch),-1.45,1.45);player.vx=safeNum(msg.vx,0);player.vy=safeNum(msg.vy,0);player.vz=safeNum(msg.vz,0);player.lastMoveAt=now;return;
    }
    if(msg.t==='reload'){
      const now=Date.now();finishReload(player,now);if(player.dead||player.reloadEnd||player.ammo>=CLIP_SIZE)return;player.reloadEnd=now+RELOAD_MS;send(ws,{t:'weaponState',ammo:player.ammo,reloading:true,hp:player.hp,reloadMs:RELOAD_MS});return;
    }
    if(msg.t==='shoot'){
      const now=Date.now();finishReload(player,now);if(player.dead||player.reloadEnd||now-player.lastShotAt<FIRE_INTERVAL_MS)return;
      if(player.ammo<=0){send(ws,{t:'weaponState',ammo:0,reloading:false,hp:player.hp});return;}
      const dx0=safeNum(msg.dx),dy0=safeNum(msg.dy),dz0=safeNum(msg.dz);const len=Math.hypot(dx0,dy0,dz0);if(len<.5||len>1.5)return;
      const dx=dx0/len,dy=dy0/len,dz=dz0/len;player.lastShotAt=now;player.ammo--;
      const ox=player.x,oy=player.y-.08,oz=player.z;
      const worldT=nearestWorldHit(ox,oy,oz,dx,dy,dz,SHOT_RANGE);
      let bestTarget=null,bestT=worldT;
      for(const target of players.values()){
        if(target.id===player.id||target.dead)continue;
        const t=raySphere(ox,oy,oz,dx,dy,dz,target.x,target.y-.78,target.z,BODY_RADIUS,bestT);
        if(t<bestT){bestT=t;bestTarget=target;}
      }
      const ex=ox+dx*bestT,ey=oy+dy*bestT,ez=oz+dz*bestT;
      broadcast({t:'shot',owner:player.id,ox,oy,oz,ex,ey,ez,hit:bestTarget?.id||null});
      send(ws,{t:'weaponState',ammo:player.ammo,reloading:false,hp:player.hp});
      if(bestTarget){
        bestTarget.hp=Math.max(0,bestTarget.hp-SHOT_DAMAGE);
        send(bestTarget.ws,{t:'damage',hp:bestTarget.hp,from:player.id});
        send(ws,{t:'confirmedHit',target:bestTarget.id,hp:bestTarget.hp});
        if(bestTarget.hp<=0&&!bestTarget.dead){
          bestTarget.dead=true;bestTarget.deaths++;player.kills++;
          broadcast({t:'death',killer:player.id,victim:bestTarget.id,killerName:player.name,victimName:bestTarget.name,kills:player.kills,deaths:bestTarget.deaths});
          send(bestTarget.ws,{t:'weaponState',ammo:bestTarget.ammo,reloading:false,hp:0});
          setTimeout(()=>{if(players.has(bestTarget.id))respawnPlayer(bestTarget);},1800);
        }
      }
      return;
    }
  });
  ws.on('close',()=>{players.delete(id);broadcast({t:'leave',id});});
});

function publicPlayer(p){return{id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch,hp:p.hp,ammo:p.ammo,kills:p.kills,deaths:p.deaths,dead:p.dead,reloading:!!p.reloadEnd};}

setInterval(()=>{const now=Date.now();for(const p of players.values())finishReload(p,now);},50);
setInterval(()=>broadcast({t:'snapshot',now:Date.now(),players:[...players.values()].map(publicPlayer)}),1000/SNAPSHOT_HZ);
server.listen(PORT,()=>console.log(`Pulse Arena multiplayer server listening on ${PORT}`));
