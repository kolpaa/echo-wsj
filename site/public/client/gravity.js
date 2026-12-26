export const W=9, H=17

// Local offsets from a fixed pivot. A bar and each zigzag have two stable
// orientations, a square has one. No horizontal correction at walls.
const shapes=[
  ['I',5,2,[[-1,0],[0,0],[1,0],[2,0]]],
  ['O',4,1,[[0,0],[1,0],[0,1],[1,1]]],
  ['T',2,4,[[-1,0],[0,0],[1,0],[0,1]]],
  ['J',6,4,[[-1,0],[0,0],[1,0],[1,1]]],
  ['L',7,4,[[-1,0],[0,0],[1,0],[-1,1]]],
  ['S',1,2,[[0,0],[1,0],[-1,1],[0,1]]],
  ['Z',3,2,[[-1,0],[0,0],[0,1],[1,1]]]
]
const emptyRow=()=>Array(W).fill(0)
const entryMs=180, clearMs=300
// One row per beat. Time in milliseconds, independent of the display refresh rate.
const beats=[800,720,640,560,480,400,320,250,185,135,100,80,65,50]

export class Gravity {
  board=Array.from({length:H},emptyRow)
  score=0
  lines=0
  over=false
  clearing=[]
  #fall=0
  #entry=0
  #fast=false
  #blocked=false
  #lastPick
  #random

  constructor(random=Math.random) {
    this.#random=random
    this.next=this.#draw()
    this.#spawn()
  }

  get level(){return 1+Math.floor(this.lines/8)}

  #draw() {
    // Redraw a repeat once. Streaks are possible, with no fixed cycle.
    const pick=()=>Math.floor(this.#random()*shapes.length)
    let n=pick()
    if(n===this.#lastPick)n=pick()
    this.#lastPick=n
    const [name,color,turns,cells]=shapes[n]
    // Leave room above the pivot so even an immediate turn stays fully visible.
    return {name,color,turns,cells,rotation:0,x:Math.floor(W/2),y:1}
  }

  #fits({x,y,cells}) {
    return cells.every(([dx,dy])=>this.board[y+dy]?.[x+dx]===0)
  }

  #spawn() {
    this.#fall=0
    this.active=this.next
    this.next=this.#draw()
    if (!this.#fits({...this.active,y:0}) || !this.#fits(this.active)) {
      this.active=null
      this.over=true
    }
  }

  move(dx) {
    const p=this.active
    if (!p || (dx!==1 && dx!==-1) || !this.#fits({...p,x:p.x+dx})) return false
    p.x+=dx
    return true
  }

  rotate(dir) {
    const p=this.active
    if (!p || (dir!==1 && dir!==-1) || p.turns===1) return false
    // Alternate a turn and its inverse for I/S/Z. Reflecting instead of
    // rotating would change the handedness of the zigzags.
    const turn=p.turns===2 ? (p.rotation?-1:1) : dir
    const cells=p.cells.map(([x,y])=>[-turn*y||0,turn*x||0])
    if (!this.#fits({...p,cells})) return false
    p.cells=cells
    p.rotation=(p.rotation+turn+p.turns)%p.turns
    return true
  }

  #drop(fast) {
    const p=this.active
    if(this.#fits({...p,y:p.y+1})){
      p.y++
      if(fast)this.score++
      return null
    }
    this.active=null
    for (const [dx,dy] of p.cells) this.board[p.y+dy][p.x+dx]=p.color
    for (let y=0;y<H;y++) if (this.board[y].every(Boolean)) this.clearing.push(y)
    const rows=this.clearing.length
    this.score+=8+55*this.level*rows*(rows+1)
    this.lines+=rows
    this.#entry=rows?clearMs:entryMs
    this.#blocked||=fast
    return {land:true,rows}
  }

  // A fresh press moves exactly once, without adding synthetic elapsed time.
  tapDown(){
    this.#blocked=false
    if(!this.active)return null
    this.#fast=true
    this.#fall=0
    return this.#drop(true)
  }

  step(ms,soft=false) {
    if (this.over || !Number.isFinite(ms) || ms<=0) return null
    ms=Math.min(ms,1000)
    if(!soft)this.#blocked=false
    if(this.#entry){
      const elapsed=Math.min(ms,this.#entry)
      this.#entry-=elapsed
      if(this.#entry>1e-8)return null
      this.#entry=0
      ms-=elapsed
      if(this.clearing.length){
        this.board=this.board.filter((row,y)=>!this.clearing.includes(y))
        while (this.board.length<H) this.board.unshift(emptyRow())
        this.clearing=[]
      }
      this.#spawn()
      if(this.over)return null
    }
    const fast=soft&&!this.#blocked
    if(fast!==this.#fast){
      this.#fast=fast
      this.#fall=0
    }
    const interval=fast?1000/30:beats[Math.min(this.level,beats.length)-1]
    this.#fall+=ms
    while(this.#fall+1e-8>=interval){
      this.#fall-=interval
      const result=this.#drop(fast)
      if(!this.active){
        // Carry the fractional frame into the entry pause with soft drop blocked.
        if(!this.over && this.#fall>0) this.step(this.#fall,soft)
        return result
      }
    }
    return null
  }
}
