// Boxes in schematic coordinates [left, bottom, right, top]. Relative boxes use the symbol origin.
export const finite=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
export const validBox=b=>finite(b,4)&&b[0]<b[2]&&b[1]<b[3];
export const shift=([a,b,c,d],[x,y])=>[a+x,b+y,c+x,d+y];
export const overlap=([a,b,c,d],[x,y,u,v],gap=0)=>a<u+gap&&x<c+gap&&b<v+gap&&y<d+gap;
export const inside=([a,b,c,d],[x,y,u,v])=>a>=x&&b>=y&&c<=u&&d<=v;
export const union=boxes=>[0,1,2,3].map(k=>(k<2?Math.min:Math.max)(...boxes.map(b=>b[k])));
export const segments=points=>{
  if(!Array.isArray(points)||points.length<4||points.length%2||!points.every(Number.isFinite))
    throw Error('导线或边框折点缺测');
  const result=[];
  for(let i=2;i<points.length;i+=2) result.push(points.slice(i-2,i+2));
  return result;
};
export function touches([a,b,c,d],[x,y,u,v]){
  if(Math.max(a,c)<Math.min(x,u)||Math.max(x,u)<Math.min(a,c)||
     Math.max(b,d)<Math.min(y,v)||Math.max(y,v)<Math.min(b,d)) return false;
  const side=(i,j,k,l,p,q)=>(k-i)*(q-j)-(l-j)*(p-i);
  return side(a,b,c,d,x,y)*side(a,b,c,d,u,v)<=0&&side(x,y,u,v,a,b)*side(x,y,u,v,c,d)<=0;
}
export const outline=([a,b,c,d])=>[a,b,c,b,c,d,a,d,a,b];
export function hits(s,b){
  const [x,y,u,v]=s;
  if(Math.max(x,u)<b[0]||Math.min(x,u)>b[2]||Math.max(y,v)<b[1]||Math.min(y,v)>b[3])return false;
  return x===u||y===v||inside([x,y,x,y],b)||segments(outline(b)).some(t=>touches(s,t));
}

export function textBox({text,x,y,angle=0,align=5,size=12}){
  if(!finite([x,y,angle,size],4)||size<=0||!text) throw Error('标注几何缺测');
  const rows=String(text).split(/\r?\n/);
  const width=Math.max(...rows.map(row=>[...row].reduce((n,c)=>n+(c.charCodeAt(0)>255?1:0.62),0)),1)*size;
  const height=rows.length*size;
  const i=Number.isInteger(align)&&align>=1&&align<=9?align-1:4;
  const left=-Math.floor(i/3)*width/2, bottom=(i%3-2)*height/2;
  const cos=Math.cos(angle*Math.PI/180),sin=Math.sin(angle*Math.PI/180);
  const points=[left,left+width].flatMap(a=>[bottom,bottom+height].map(b=>[x+a*cos-b*sin,y+a*sin+b*cos]));
  return union(points.map(p=>[...p,...p])).map(n=>Math.round(n*1000)/1000);
}
