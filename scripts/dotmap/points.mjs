// Companion to generate.mjs (which must stay verbatim): reads the dots back out of
// dots-full.svg and adds, per dot, what the motion layer (lab.html) needs.
// Run from inside scripts/dotmap/:  node points.mjs   ->  ../../dotmap-points.json
//
// The projection, stations S and lines below are COPIED from generate.mjs and must
// match it exactly, or the pulses drift off the bright rail lines.
import fs from 'fs'; import {merge} from 'topojson-client'; import * as d3 from 'd3-geo'
const W=1440,H=900
const us=JSON.parse(fs.readFileSync('node_modules/us-atlas/states-10m.json'))
const keep=new Set(['23','33','50','25','44','09','36','34','42','10','24','11'])
const region=merge(us,us.objects.states.geometries.filter(g=>keep.has(String(g.id))))
const proj=d3.geoMercator().fitExtent([[60,30],[W-60,H-30]],region)
const S={NYP:[-73.9935,40.7506],WAS:[-77.0063,38.8973],BAL:[-76.6157,39.3076],WIL:[-75.5517,39.7368],PHL:[-75.1817,39.9557],HAR:[-76.8781,40.2618],LNC:[-76.3074,40.0538],TRE:[-74.7553,40.2177],NWK:[-74.1645,40.7347],STM:[-73.5427,41.0466],NHV:[-72.9267,41.2977],NLC:[-72.0934,41.3546],PVD:[-71.4134,41.8295],BOS:[-71.0552,42.3523],POU:[-73.9374,41.7068],HUD:[-73.7985,42.2537],ALB:[-73.7418,42.6413],HFD:[-72.682,41.7678],SPG:[-72.5935,42.106],WOR:[-71.7954,42.2615],SYR:[-76.1446,43.0462],ROC:[-77.6094,43.1627],BUF:[-78.8726,42.8784],UCA:[-75.2234,43.1038],PGH:[-79.9925,40.4447],POR:[-70.2768,43.6597],BRA:[-72.5583,42.8507],ESX:[-73.0907,44.4900],MTP:[-72.5756,44.2601],PLB:[-73.4520,44.6950],SAB:[-73.2380,44.8114],RUD:[-72.9707,43.6066],WAT:[-70.7980,43.2050],BRK:[-69.9671,43.9144]}
const lines=[["WAS","BAL","WIL","PHL","TRE","NWK","NYP","STM","NHV","NLC","PVD","BOS"],["NYP","POU","HUD","ALB","UCA","SYR","ROC","BUF"],["PHL","LNC","HAR","PGH"],["NHV","HFD","SPG","BRA","MTP","ESX","SAB"],["ALB","PLB"],["SPG","WOR","BOS"],["BOS","WAT","POR","BRK"],["ALB","RUD"]]
const P={};for(const k in S)P[k]=proj(S[k])

// Each line as segments with the distance along the line where each starts.
const segs=[]; const lineLen=[]
lines.forEach((L,li)=>{let acc=0;for(let i=0;i<L.length-1;i++){const a=P[L[i]],b=P[L[i+1]],len=Math.hypot(b[0]-a[0],b[1]-a[1]);segs.push({li,a,b,len,s0:acc});acc+=len}lineLen.push(Math.round(acc))})

const svg=fs.readFileSync('../../dots-full.svg','utf8')
const re=/cx="([\d.]+)" cy="([\d.]+)" r="[\d.]+" fill-opacity="([\d.]+)"/g
const out=[]; let m, n=0
while((m=re.exec(svg))){
  const x=+m[1],y=+m[2],o=+m[3]; n++
  let best=1e9,li=-1,s=0
  for(const g of segs){const dx=g.b[0]-g.a[0],dy=g.b[1]-g.a[1];let t=((x-g.a[0])*dx+(y-g.a[1])*dy)/(dx*dx+dy*dy);t=Math.max(0,Math.min(1,t));const d=Math.hypot(g.a[0]+t*dx-x,g.a[1]+t*dy-y);if(d<best){best=d;li=g.li;s=g.s0+t*g.len}}
  // x, y, base opacity, line index (-1 when far from every line), distance along it, distance to it
  if(best>14){li=-1;s=0}
  out.push(x,y,o,li,Math.round(s*10)/10,Math.round(Math.min(best,99)*10)/10)
}
fs.writeFileSync('../../dotmap-points.json',JSON.stringify({stride:6,lineLen,dots:out}))
console.log(n,'dots,',out.filter((v,i)=>i%6===3&&v>=0).length,'near a line; line lengths',lineLen.join(' '))
