// title: Selective super-resolution for regional rainfall
// size: 1120 x 624
// shapes: data
// Takeaway: Predicted error directs diffusion to the hardest tiles, whose
// mean rainfall is restored before merging them with the bilinear tiles.
// The values below are a deterministic illustration, not forecasts or model outputs.
Object.assign(TYPE, {small:18, body:20, head:22, main:26});
const navy='#16354b', hot='#a13e19', cool='#50697d', edge='#bacad1';
const rain=ramp(['#f4f8fa','#d5e9ef','#94cdd9','#51a4c1','#316fa4','#25497d','#14294e']);
const land=ramp(['#f6f4e7','#d5dec6','#9cbea9','#5d9080','#2e5f55']);
const heat=ramp(['#fff8e7','#fbe4b1','#fac075','#eb8742','#c15224','#802813']);
const small=(x,y,s,c=slate,a='middle',w=400)=>txt(x,y,s,{size:TYPE.small,w,c,a});
const head=(x,y,s,c=ink,a='middle')=>txt(x,y,s,{size:TYPE.head,w:700,c,a});
function section(x,y,end,n,s) {
  box(x,y-25,32,32,navy);
  head(x+16,y-1,''+n,white);
  const t=txt(x+44,y,s,{size:TYPE.main,w:700,a:'start',c:ink});
  ln(x+60+t.getComputedTextLength(),y-8,end,y-8,edge,1.6);
}
function field(x,y,sz,n,values,palette,grid=false) {
  tone=palette;
  cells(x,y,n,n,sz/n,sz/n,(i,j)=>values[j*n+i]);
  if(grid) for(let j=1;j<n;j++){
    const p=j*sz/n;
    ln(x+p,y,x+p,y+sz,'#ffffffa8',.95);
    ln(x,y+p,x+sz,y+p,'#ffffffa8',.95);
  }
  box(x,y,sz,sz,'none','#637886',1.1);
}
function key(x,y,w,palette) {
  small(x,y+6,'Low',slate,'start');
  small(x+w,y+6,'High',slate,'end');
  const steps=18, d=(w-84)/steps;
  for(let i=0;i<steps;i++) box(x+38+d*i,y-5,d+.2,10,palette(i/(steps-1)));
}
// All views refer to the same 10 by 10 domain. Each coarse cell is a 5 by 5 tile.
const N=10, K=5, rng=random(17), seq=d3.range(100), pix=d3.range(25);
const sq=t=>t*t, G=(u,v)=>Math.exp(-.5*(u*u+v*v));
const height=(u,v)=>{
  const x=(u+1)*5,y=(v+1)*5;
  const ridge=x+.65*y-7.45+.45*Math.sin(y*1.7)+.21*Math.sin(x*3.3+y*2);
  return .57*G(ridge/.94,(y-5)/4.6)+.33*G((x-7.7)/1.44,(y-7)/1.7)
    +.4*G((x-1.6)/1.8,(y-2)/1.4)+.13*G((ridge-2.3)/.48,(y-5)/4)
    +.035*Math.sin(x*3+y*1.5)*Math.cos(y*3.5-x)+.016*Math.sin(6*x-4*y);
};
const coarse=seq.map(i=>{
  const x=i%N+.5,y=Math.floor(i/N)+.5;
  return .048+.58*G((x+.82*y-7.2)/1.31,(y-4.7)/3.7)+.29*G((x-6.7)/1.45,(y-6.65)/1.22)
    +.19*G((x-1.9)/1.1,(y-1.9)/1.2)+.13*G((x-3.9)/.95,(y-4.2)/1.08)+.011*rng();
});
const get=(x,y)=>coarse[10*Math.max(0,Math.min(9,y))+Math.max(0,Math.min(9,x))];
function interpolate(x,y) {
  const a=Math.floor(x), b=Math.floor(y), u=x-a, v=y-b;
  return (1-v)*((1-u)*get(a,b)+u*get(a+1,b))+v*((1-u)*get(a,b+1)+u*get(a+1,b+1));
}
const tiles=seq.map(i=>{
  const x=i%N, y=Math.floor(i/N);
  const linear=[], rough=[];
  for(const p of pix) {
    const u=x+(p%K-2)/5, v=y+(Math.floor(p/K)-2)/5;
    const z=height((u+.5)/5-1,(v+.5)/5-1);
    const b=interpolate(u,v);
    linear.push(b);
    rough.push(b*Math.exp(.9*z+.19*Math.sin(6*u+4*v)+.13*Math.cos(v*7-u*3)+.095*rng()));
  }
  const factor=coarse[i]/d3.mean(rough), fixed=rough.map(q=>q*factor);
  const score=Math.sqrt(d3.mean(pix,p=>sq(fixed[p]-linear[p])));
  return {i,linear,rough,fixed,score};
});
const ranked=tiles.slice().sort((a,b)=>b.score-a.score);
const maxErr=ranked[0].score, tau=(ranked[19].score+ranked[20].score)/2;
const hard=t=>t.score>tau;
const example=ranked.slice(0,20).find(t=>d3.max(t.rough)<1.04&&d3.mean(t.rough)>1.32*coarse[t.i])||ranked[0];
const easy=ranked.slice(20).sort((a,b)=>d3.deviation(b.linear)-d3.deviation(a.linear))[0];
const output=d3.range(2500).map(i=>{
  const x=i%50,y=Math.floor(i/50),t=tiles[Math.floor(y/5)*10+Math.floor(x/5)];
  return (hard(t)?t.fixed:t.linear)[y%5*5+x%5];
});
if(tiles.filter(hard).length!==20||tiles.some(t=>Math.abs(d3.mean(t.fixed)-coarse[t.i])>1e-12)) throw Error('Invalid example');
part('difficulty-map','Predict the expected error of bilinear upsampling for each tile.',()=>{
  section(18,37,1102,1,'Difficulty map');
});
part('coarse-rainfall','Rainfall on the 25 km grid.',()=>{
  label(98,78,'25 km rainfall');
  field(18,94,160,10,coarse,rain,true);
  key(18,277,160,rain);
});
part('terrain','Static elevation also conditions the diffusion refiner.',()=>{
  txt(197,181,'+',{size:26,c:slate});
  label(296,78,'Terrain height');
  tone=land;
  clip('rect',{x:216,y:94,width:160,height:160},()=>surface(216,94,160,height,{levels:15,line:.76}));
  box(216,94,160,160,'none','#637886',1.1);
  key(216,277,160,land);
});
part('error-predictor','The U-Net is trained on errors of the bilinear baseline.',()=>{
  head(491,108,'Small U-Net');
  go(388,150,425,150,navy,2.3);
  part('unet','Encoder and decoder features are linked at matching scales.',()=>{
    // Schematic scales only. Horizontal arrows show skip connections.
    const step=points=>route(points,navy,1.9,{head:6.7});
    box(433,128,14,44,'#dce8ee',navy,1.6);
    box(452,179,18,28,'#9bb7c9',navy,1.6);
    box(477,213,28,16,navy,navy,1.6);
    box(512,179,18,28,'#9bb7c9',navy,1.6);
    box(535,128,14,44,'#dce8ee',navy,1.6);
    step([[440,173],[440,193],[451,193]]);
    step([[461,208],[461,221],[476,221]]);
    step([[506,221],[521,221],[521,208]]);
    step([[531,193],[542,193],[542,173]]);
    go(448,150,534,150,cool,1.7,{dash:'5 3',head:7});
    go(471,193,511,193,cool,1.7,{dash:'5 3',head:7});
  });
  go(557,150,594,150,navy,2.3);
  small(491,256,'Trained on');
  small(491,278,'bilinear error');
});
part('expected-error','Darker tiles have larger predicted error. The outline encloses tiles above the threshold.',()=>{
  label(685,78,'Expected error');
  field(605,94,160,10,tiles.map(t=>t.score/maxErr),heat,true);
  let d='';
  for(const t of tiles.filter(hard)){
    const i=t.i, x=605+i%10*16, y=94+Math.floor(i/10)*16;
    if(i<10||!hard(tiles[i-10])) d+='M'+x+' '+y+'h16';
    if(i>=90||!hard(tiles[i+10])) d+='M'+x+' '+(y+16)+'h16';
    if(i%10===0||!hard(tiles[i-1])) d+='M'+x+' '+y+'v16';
    if(i%10===9||!hard(tiles[i+1])) d+='M'+(x+16)+' '+y+'v16';
  }
  path(d,white,4,null,{'stroke-linecap':'square'});
  path(d,'#572512',2,null,{'stroke-linecap':'square'});
  key(605,277,160,heat);
  go(776,174,813,174,navy,2.3);
});
part('ranked-tiles','A threshold fixed on validation data targets 20% of tiles for diffusion.',()=>{
  label(964,78,'Validation tiles by error');
  const x=843,y=102,w=255,h=152, cut=y+h*(1-tau/maxErr);
  bars(x,y,w,h,ranked.map(t=>({v:t.score/maxErr,c:hard(t)?hot:'#93a9b8'})),{gap:.26});
  ln(x,y+h,x+w,y+h,navy,1.5);
  ln(x-3,cut,x+w,cut,ink,1.8,'6 4');
  txt(x-11,cut+6,'τ',{w:700,a:'end'});
  box(930,111,13,13,hot);
  small(953,124,'20% diffusion',ink,'start',700);
  box(930,141,13,13,'#93a9b8');
  small(953,154,'80% bilinear',ink,'start',700);
  small(969,283,'τ fixed after validation');
});
part('selective-refinement','Only tiles above the threshold use diffusion.',()=>{
  section(18,337,412,2,'Selective refinement');
  section(442,337,1102,3,'Conservation on refined tiles');
});
part('diffusion','The refiner is trained on hard tiles only and conditioned on terrain.',()=>{
  head(18,404,'Hard tiles',hot,'start');
  small(18,432,'Error > τ',ink,'start');
  go(161,413,197,413,hot,2.4);
  head(303,391,'Diffusion refiner');
  small(303,418,'Conditioned on');
  small(303,441,'terrain · 50 steps');
  go(405,413,435,413,hot,2.4);
  field(443,367,92,5,example.rough,rain,true);
  small(489,486,'Refined');
});
part('mean-conservation','Multiply every pixel in the refined tile by the ratio of coarse to refined mean rainfall.',()=>{
  txt(557,421,'×',{size:26,w:700});
  small(638,399,'Coarse mean',ink);
  ln(577,413,699,413,ink,1.6);
  small(638,439,'Refined mean',ink);
  txt(720,421,'=',{size:26,w:700});
  field(741,367,92,5,example.fixed,rain,true);
  small(787,486,'Rescaled');
});
part('bilinear','Tiles below the threshold bypass diffusion and mean rescaling.',()=>{
  head(18,548,'Other tiles',cool,'start');
  small(18,576,'Error < τ',ink,'start');
  go(161,557,197,557,cool,2.2);
  head(303,550,'Bilinear');
  head(303,577,'upsampling');
  go(405,557,435,557,cool,2.2);
  field(443,511,92,5,easy.linear,rain,true);
});
part('merge','Merge the rescaled and bilinearly upsampled tiles into the 5 km rainfall field.',()=>{
  path('M841 413H865V485',hot,2.4);
  path('M543 557H865V485',cool,2.2);
  dot(865,485,4,navy);
  go(865,485,900,485,navy,2.5);
  label(1004,379,'5 km rainfall');
  field(906,389,196,50,output,rain);
  small(1004,610,'All tiles merged');
});
