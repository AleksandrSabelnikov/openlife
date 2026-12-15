const random = (n:number) => {const v = Math.sin(n*12.9898)*43758.5453; return v-Math.floor(v)}
const points = Array.from({length:6400},(_,i)=>[random(i+1),random(i+8200)*2-1,random(i+20000),random(i+43000)])
export function ease(x:number) {
    const t=Math.min(1,Math.max(0,x))
    return t*t*(3-2*t)
}

export function destinations(width:number,height:number,text:string) {
    const mask = document.createElement('canvas')
    mask.width=width
    mask.height=height
    const ctx = mask.getContext('2d')!
    ctx.font=`560 ${Math.min(width*.102,height*.38)}px "Geist Variable", sans-serif`
    ctx.textAlign='center'
    ctx.textBaseline='middle'
    ctx.fillText(text,width/2,height/2,width*.91)
    const data=ctx.getImageData(0,0,width,height).data
    const pixels:number[]=[]
    for(let i=0;i<data.length;i+=4) {
        if(data[i+3]>100) pixels.push(i/4)
    }
    return points.map(([, ,seed])=>{
        const pixel=pixels[Math.floor(seed*pixels.length)] ?? 0
        return [pixel%width,Math.floor(pixel/width)]
    })
}

export function drawSignal(ctx:CanvasRenderingContext2D,width:number,height:number,t:number,targets:number[][],
                           morph:number) {
    const count=width<600?3400:points.length
    const spread=4*morph*(1-morph)
    const extent=Math.min(height*.39,width*.21)
    const phase=t*1.95
    ctx.fillStyle='#101014'
    for(let i=0;i<count;i++) {
        const [u,v,a,b]=points[i]
        const pos=(u+1-(t*.035)%1)%1
        const wave=Math.sin(pos*14+phase)*(.68+.28*Math.sin(pos*9+phase*.6))+.12*Math.sin(pos*24+phase*1.9)
        let px=pos*width
        let py=height/2+extent*wave*v+(a-.5)*13
        if(morph && targets.length) {
            const [tx,ty]=targets[i]
            px+=(tx-px)*morph+(b-.5)*width*.18*spread
            py+=(ty-py)*morph+(a-.5)*height*.7*spread
        }
        const size=(width<600?1.05:1.55)+b*.85+morph*.48
        ctx.globalAlpha=.28+a*.65
        ctx.fillRect(px,py,size,size)
    }
}
