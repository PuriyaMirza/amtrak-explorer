import fs from 'fs'; import {feature, merge} from 'topojson-client'; import * as d3 from 'd3-geo'
const W=1440,H=900,SP=7
const us=JSON.parse(fs.readFileSync('node_modules/us-atlas/states-10m.json'))
const keep=new Set(['23','33','50','25','44','09','36','34','42','10','24','11'])
const region=merge(us,us.objects.states.geometries.filter(g=>keep.has(String(g.id))))
const proj=d3.geoMercator().fitExtent([[60,30],[W-60,H-30]],region)
const S={NYP:[-73.9935,40.7506],WAS:[-77.0063,38.8973],BAL:[-76.6157,39.3076],WIL:[-75.5517,39.7368],PHL:[-75.1817,39.9557],HAR:[-76.8781,40.2618],LNC:[-76.3074,40.0538],TRE:[-74.7553,40.2177],NWK:[-74.1645,40.7347],STM:[-73.5427,41.0466],NHV:[-72.9267,41.2977],NLC:[-72.0934,41.3546],PVD:[-71.4134,41.8295],BOS:[-71.0552,42.3523],POU:[-73.9374,41.7068],HUD:[-73.7985,42.2537],ALB:[-73.7418,42.6413],HFD:[-72.682,41.7678],SPG:[-72.5935,42.106],WOR:[-71.7954,42.2615],SYR:[-76.1446,43.0462],ROC:[-77.6094,43.1627],BUF:[-78.8726,42.8784],UCA:[-75.2234,43.1038],PGH:[-79.9925,40.4447],POR:[-70.2768,43.6597],BRA:[-72.5583,42.8507],ESX:[-73.0907,44.4900],MTP:[-72.5756,44.2601],PLB:[-73.4520,44.6950],SAB:[-73.2380,44.8114],RUD:[-72.9707,43.6066],WAT:[-70.7980,43.2050],BRK:[-69.9671,43.9144]}
const P={};for(const k in S){const [x,y]=proj(S[k]);P[k]=[x,y]}
const lines=[["WAS","BAL","WIL","PHL","TRE","NWK","NYP","STM","NHV","NLC","PVD","BOS"],["NYP","POU","HUD","ALB","UCA","SYR","ROC","BUF"],["PHL","LNC","HAR","PGH"],["NHV","HFD","SPG","BRA","MTP","ESX","SAB"],["ALB","PLB"],["SPG","WOR","BOS"],["BOS","WAT","POR","BRK"],["ALB","RUD"]]
function segDist(px,py,a,b){const dx=b[0]-a[0],dy=b[1]-a[1];let t=((px-a[0])*dx+(py-a[1])*dy)/(dx*dx+dy*dy);t=Math.max(0,Math.min(1,t));const x=a[0]+t*dx-px,y=a[1]+t*dy-py;return Math.hypot(x,y)}
let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647
const hash=(x,y)=>{const s=Math.sin(x*12.9898+y*78.233)*43758.5453;return s-Math.floor(s)}
function noise(x,y){const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
 const a=hash(xi,yi),b=hash(xi+1,yi),c=hash(xi,yi+1),d=hash(xi+1,yi+1);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v}
let out=[],n=0
for(let row=0,y=0;y<H;row++,y+=SP*0.866){for(let x=(row%2?SP/2:0);x<W;x+=SP){
  const ll=proj.invert([x,y]); if(!ll||!d3.geoContains(region,ll)) continue
  let dl=1e9; for(const L of lines) for(let i=0;i<L.length-1;i++) dl=Math.min(dl,segDist(x,y,P[L[i]],P[L[i+1]]))
  let ds=1e9; for(const k in P) ds=Math.min(ds,Math.hypot(x-P[k][0],y-P[k][1]))
  let o=0.16+0.22*noise(x/38,y/38)+0.05*rnd()
  o+=0.38*Math.exp(-(dl*dl)/(2*7*7))
  o+=0.55*Math.exp(-(ds*ds)/(2*9*9))
  if(rnd()<0.012) o+=0.35
  o=Math.min(0.95,o); const r=o>0.6?1.6:1.25
  out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill-opacity="${o.toFixed(2)}"/>`); n++
}}
const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g fill="#f6f3ee">${out.join('')}</g></svg>`
fs.writeFileSync('dots-full.svg',svg)
const PR={};for(const k of ['NYP','PHL','HUD','NHV','PVD','WAS','BOS']) PR[k]=P[k].map(v=>Math.round(v))
console.log(n, fs.statSync('dots-full.svg').size, JSON.stringify(PR))
