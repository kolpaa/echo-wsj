import {W,H} from './gravity.js'

// Each column in scrap.webp is a different object. Its second sprite has a face.
const unit=32, width=W*unit, height=H*unit
const colors=['','#28ddff','#fa5086','#7aec04','#ffd30c','#aa60fa','#ff8329','#f8dbbd']

// Bake a marbled tunnel and a battered JPEG of the scrap yard into the back
// of the machine. The texture stays still, including when a piece moves.
function tunnel(photo){
  const c=document.createElement('canvas')
  c.width=width;c.height=height
  const g=c.getContext('2d')
  g.imageSmoothingEnabled=false
  if(photo.naturalWidth)g.drawImage(photo,0,height-216,width,216)
  const data=g.getImageData(0,0,width,height)
  const px=data.data
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=4*(y*width+x)
    const u=(x-width*.44)/width, v=(y-height*.4)/width
    const radius=Math.sqrt(u*u+v*v)
    const theta=Math.atan2(v,u)
    const curl=Math.sin(theta*4+10*radius)+.32*Math.sin(13*u-21*v)+.19*Math.sin(39*u+40*v)
    const ripple=Math.sin(36*radius+3*curl)
    const ridge=(ripple>.46?1:0)*.62+Math.sin(34*radius+curl)*.32
    const fade=Math.min(1,radius*3)
    const metal=Math.max(0,Math.min(1,(y-height+213)/95))*(px[i]*.32+px[i+1]*.45+px[i+2]*.23)
    const groove=((x%unit===0 || y%unit===0)?10:0)
    px[i]=12+fade*(11+ridge*17)+metal*.23+groove
    px[i+1]=4+fade*(5+ridge*8)+metal*.12+groove
    px[i+2]=29+fade*(22+ridge*27)+metal*.19+groove
    px[i+3]=255
  }
  g.putImageData(data,0,0)
  return c
}

// The same seven pieces in the attract screen. Negative cells have a face.
const sample=[
  [-5,0,0,0,0,0,0,0,3],
  [5,0,0,0,0,0,0,-3,3],
  [5,0,0,0,0,0,0,3,0],
  [5,0,0,0,0,0,0,1,-1],
  [7,-7,7,0,0,0,1,1,0],
  [7,2,0,0,4,-4,-6,0,0],
  [2,-2,2,0,4,4,6,6,6]
]
export class GameArt {
  // Rows retain their identity when they slide down after a clear. Faces can
  // follow them without changing the engine's collision or scoring data.
  faces=new WeakMap()
  constructor(field,preview,scrap,photo){
    this.g=field.getContext('2d')
    this.mini=preview.getContext('2d')
    this.scrap=scrap
    this.photo=photo.complete?null:photo
    this.back=tunnel(photo)
  }
  tile(g,color,x,y,face){
    if(this.scrap.naturalWidth){
      g.drawImage(this.scrap,(color-1)*unit,face?unit:0,unit,unit,x,y,unit,unit)
    }else{
      g.fillStyle=colors[color]
      g.fillRect(x+1,y+1,unit-2,unit-2)
    }
  }
  land(board){
    const p=this.falling
    if(!p)return
    const row=board[p.y]
    this.faces.set(row,(this.faces.get(row)||0)|(1<<p.x))
  }
  draw(game){
    const g=this.g
    const block=(n,x,y,face=false)=>{if(n)this.tile(g,Math.abs(n),x*unit,y*unit,face||n<0)}
    if(this.photo?.complete && this.photo.naturalWidth){
      this.back=tunnel(this.photo)
      this.photo=null
    }
    g.drawImage(this.back,0,0)
    this.falling=game?.active
    if(!game){
      sample.forEach((s,y)=>s.forEach((n,x)=>block(n,x,H-sample.length+y)))
    }else{
      game.board.forEach((row,y)=>{
        const faces=this.faces.get(row)||0
        row.forEach((n,x)=>block(n,x,y,faces&(1<<x)))
        if(game.clearing.includes(y)){
          g.fillStyle='#fffb74ac'
          g.fillRect(0,y*unit,width,unit)
        }
      })
      const p=game.active
      if(p)for(const [x,y] of p.cells)block(p.color,p.x+x,p.y+y,!x&&!y)
    }
    const next=game?.next
    if(this.last===next && this.loaded===this.scrap.complete)return
    this.last=next
    this.loaded=this.scrap.complete
    const mini=this.mini
    mini.clearRect(0,0,mini.canvas.width,mini.canvas.height)
    const cells=next?.cells||[[-1,0],[0,0],[1,0],[-1,1]]
    const centre=axis=>{
      const values=cells.map(c=>c[axis])
      return (Math.min(...values)+Math.max(...values)+1)*unit/2
    }
    const left=mini.canvas.width/2-centre(0),top=mini.canvas.height/2-centre(1)
    for(const [x,y] of cells)this.tile(mini,next?.color||7,left+x*unit,top+y*unit,!x&&!y)
  }
}
