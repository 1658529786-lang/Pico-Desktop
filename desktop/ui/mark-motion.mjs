// The two paths and the stationary diamond use the 64 × 64 artwork in mark.svg.
export const topPath='M8 30 30 8h4l22 22H42l-4-4h8L32 12 18 26h8l-4 4Z';
export const bottomPath='M8 34l22 22h4l22-22H42l-4 4h8L32 52 18 38h8l-4-4Z';
export const diamond='m32 20 7 12-7 12-7-12Z';
export const revolution=2900,spread=200,idleDelay=5000,wiggle=760;
const shape=[[-24,-2],[-2,-24],[2,-24],[24,-2],[10,-2],[6,-6],[14,-6],[0,-20],[-14,-6],[-6,-6],[-10,-2]];
const round=v=>Math.round(v*1000)/1000;
const unit=v=>Math.min(1,Math.max(v,0));
const curve=x=>x*x*(3-2*x);

export function markFrame(open,angle,side){
  if(open===0&&angle===0)return side===1?topPath:bottomPath;
  // Orthographic projection about the *same* vertical axis. The two arms
  // traverse opposite angles. Depth makes the inner notch lead the turn.
  const radians=angle*side*Math.PI/180,cos=Math.cos(radians),sin=Math.sin(radians);
  const depth=2.8*open;
  const project=(v,z)=>{
    const [x,y]=v;
    if(y===-6||y===-2&&Math.abs(x)===10)z=.1*z+.9*depth;
    if(y===-20)z=.4*z+.6*depth;
    const horizontal=x*cos+z*sin;
    const vertical=y-4*open+(y===-6 ? .065*(-x*sin+z*cos) : 0);
    return [round(32+horizontal),round(32+side*vertical)];
  };
  // The silhouette is the union of the front, back and side faces. A common
  // winding order keeps the entire surface white, including at 90 degrees.
  const face=points=>{
    let area=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],q=points[(i+1)%points.length];
      area+=p[0]*q[1]-q[0]*p[1];
    }
    if(Math.abs(area)<.00001)return '';
    if(area<0)points.reverse();
    return 'M'+points.map(p=>p.join(' ')).join('L')+'Z';
  };
  const front=shape.map(p=>project(p,depth)),back=shape.map(p=>project(p,-depth));
  const faces=front.map((v,i)=>{
    const n=(i+1)%front.length;
    return face([v,back[i],back[n],front[n]]);
  });
  return face(front)+face(back)+faces.join('');
}
export function idlePose(ms){
  const t=unit(ms/wiggle);
  if(t===0||t===1)return {open:0,angle:0};
  const envelope=Math.sin(t*Math.PI)**1.4;
  return {open:.36*envelope,angle:26*Math.sin(4*Math.PI*t)*envelope};
}
const signed=angle=>((angle%360+540)%360)-180;
export function markTransition(pose,inside){
  const start=signed(pose.angle),opening=(1-pose.open)*spread;
  const rotating=Math.abs(start)*revolution/360;
  return ms=>{
    ms=Math.max(0,ms);
    if(inside){
      if(ms<opening)return {open:pose.open+(1-pose.open)*curve(ms/opening),angle:start};
      return {open:1,angle:(start+(ms-opening)*360/revolution)%360};
    }
    if(ms<rotating)return {open:pose.open,angle:start*(1-ms/rotating)};
    const open=Math.max(0,pose.open-(ms-rotating)/spread);
    return {open,angle:0};
  };
}
