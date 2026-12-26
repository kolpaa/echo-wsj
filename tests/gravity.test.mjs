import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Gravity,H,W} from '../site/public/client/gravity.js'

const beam=()=>new Gravity(()=>0)
const fast=1000/30

// Read an orientation independently of its pivot and cell ordering.
function picture({cells}) {
  const xs=cells.map(([x])=>x),ys=cells.map(([,y])=>y)
  const left=Math.min(...xs),top=Math.min(...ys)
  const rows=Array.from({length:Math.max(...ys)-top+1},()=>Array(Math.max(...xs)-left+1).fill('.'))
  for (const [x,y] of cells) rows[y-top][x-left]='#'
  return rows.map(row=>row.join('')).join('/')
}

test('seven four-cell pieces spawn centrally and turn in place without mirroring',()=>{
  const forms=[
    ['I','####','#/#/#/#',2],
    ['O','##/##','##/##',1],
    ['T','###/.#.','.#/##/.#',4],
    ['J','###/..#','.#/.#/##',4],
    ['L','###/#..','##/.#/.#',4],
    ['S','.##/##.','#./##/.#',2],
    ['Z','##./.##','.#/##/#.',2]
  ]
  for (const [i,[name,start,clockwise,turns]] of forms.entries()) {
    const game=new Gravity(()=>(i+.5)/forms.length)
    const p=game.active
    assert.equal(p.name,name)
    assert.equal(p.cells.length,4)
    assert.equal(picture(p),start)
    assert.equal(game.rotate(1),turns!==1)
    assert.equal(picture(p),clockwise)
    game.rotate(-1)
    assert.equal(picture(p),start)
    const views=new Set()
    for (let n=0;n<turns;n++) {
      assert.ok(p.cells.every(([x,y])=>p.x+x>=0 && p.x+x<W && p.y+y>=0 && p.y+y<H))
      views.add(picture(p))
      game.rotate(-1)
    }
    assert.equal(views.size,turns)
    assert.equal(picture(p),start)
    assert.deepEqual([p.x,p.y,p.rotation],[4,1,0])
  }
})

test('wall, floor and stack collisions reject the turn or step without a correction',()=>{
  const game=beam()
  game.rotate(1)
  for (let x=4;x>0;x--) assert.ok(game.move(-1))
  assert.equal(game.move(-1),false)
  assert.equal(game.rotate(1),false)
  assert.equal(game.active.x,0)
  for (let x=0;x<W-1;x++) assert.ok(game.move(1))
  assert.equal(game.move(1),false)
  assert.equal(game.rotate(-1),false)
  assert.equal(game.active.x,W-1)
  assert.equal(game.move(-2),false)
  game.move(-1)
  game.move(-1)
  game.board[1][W-1]=7
  assert.equal(game.rotate(1),false)
  game.board[2][W-2]=2
  assert.equal(game.move(1),false)
  assert.equal(picture(game.active),'#/#/#/#')
  const flat=beam()
  flat.step(15*fast,true)
  assert.equal(flat.rotate(1),false)
  assert.equal(flat.active.y,H-1)
})

test('800 ms gravity and 30 rows/s soft drop accumulate partial frames independently',()=>{
  const game=beam()
  for (const dt of [-1,0,Infinity,NaN,799]) assert.equal(game.step(dt),null)
  assert.equal(game.active.y,1)
  game.step(1)
  assert.equal(game.active.y,2)
  assert.equal(game.score,0)
  game.step(33,true)
  assert.equal(game.active.y,2)
  game.step(67,true)
  assert.equal(game.active.y,5)
  game.step(300,true)
  assert.equal(game.active.y,14)
  assert.equal(game.score,12)
  game.step(799)
  assert.equal(game.active.y,14)
  game.step(1)
  assert.equal(game.active.y,15)
  assert.equal(game.score,12)
})

test('each tapDown takes one step, including an immediate lock against the floor',()=>{
  const game=beam()
  game.step(799)
  assert.equal(game.tapDown(),null)
  game.step(1,true)
  assert.equal(game.active.y,2)
  for (let n=1;n<15;n++) assert.equal(game.tapDown(),null)
  assert.equal(game.score,15)
  assert.deepEqual(game.tapDown(),{land:true,rows:0})
  assert.equal(game.score,23)
  assert.equal(game.board.flat().filter(Boolean).length,4)
  assert.equal(game.tapDown(),null)
  game.step(179)
  assert.equal(game.active,null)
  game.step(1)
  assert.equal(game.active.y,1)
  assert.equal(game.score,23)
})

test('a late frame consumes part of the 180 ms entry delay and held down cannot rush the preview',()=>{
  const game=beam(),preview=game.next
  assert.deepEqual(game.step(534,true),{land:true,rows:0})
  assert.equal(game.score,23)
  // 16 beats took 533 1/3 ms. About 179 1/3 ms of entry delay remain.
  game.step(179.3,true)
  assert.equal(game.active,null)
  game.step(.1,true)
  assert.equal(game.active,preview)
  game.step(799,true)
  assert.equal(game.active.y,1)
  game.step(1,true)
  assert.equal(game.active.y,2)
  assert.equal(game.score,23)
  game.step(1,false)
  game.step(34,true)
  assert.equal(game.active.y,3)
  assert.equal(game.score,24)
})

test('the eighth row flashes for 300 ms, scores at level one and speeds up the next piece',()=>{
  const game=beam()
  game.lines=7
  game.board[H-1].fill(3)
  game.board[H-1].fill(0,3,7)
  game.board[H-2][8]=6
  game.step(15*fast,true)
  assert.deepEqual(game.tapDown(),{land:true,rows:1})
  assert.equal(game.score,15+8+110)
  assert.equal(game.lines,8)
  assert.equal(game.level,2)
  assert.deepEqual(game.clearing,[H-1])
  assert.equal(game.move(1),false)
  assert.equal(game.rotate(1),false)
  assert.equal(game.step(299),null)
  assert.equal(game.active,null)
  assert.ok(game.board[H-1].every(Boolean))
  assert.equal(game.step(1),null)
  assert.equal(game.board[H-1][8],6)
  assert.equal(game.board.flat().filter(Boolean).length,1)
  assert.deepEqual(game.clearing,[])
  assert.equal(game.score,15+8+110)
  game.step(719)
  assert.equal(game.active.y,1)
  game.step(1)
  assert.equal(game.active.y,2)
})

test('a vertical piece clears four rows together after 300 ms with a level bonus',()=>{
  const game=beam()
  game.lines=8
  game.rotate(1)
  for (const row of game.board.slice(-4)) {
    row.fill(2)
    row[4]=0
  }
  game.board[H-5][0]=3
  game.step(13*fast,true)
  assert.deepEqual(game.tapDown(),{land:true,rows:4})
  assert.equal(game.score,13+8+2200)
  assert.equal(game.lines,12)
  game.step(299)
  assert.equal(game.active,null)
  assert.deepEqual(game.clearing,[H-4,H-3,H-2,H-1])
  assert.ok(game.board.slice(-4).every(row=>row.every(Boolean)))
  game.step(1)
  assert.ok(game.active)
  assert.deepEqual(game.clearing,[])
  assert.equal(game.board.length,H)
  assert.notEqual(game.board[0],game.board[1])
  assert.equal(game.board[H-1][0],3)
  assert.equal(game.board.flat().filter(Boolean).length,1)
})

test('an obstructed preview ends the round after entry without overwriting the stack',()=>{
  const game=beam()
  game.move(-1)
  game.board[0][6]=7
  game.step(15*fast,true)
  game.tapDown()
  assert.equal(game.over,false)
  game.step(180)
  assert.equal(game.over,true)
  assert.equal(game.active,null)
  assert.equal(game.board[0][6],7)
  assert.equal(game.move(-1),false)
  assert.equal(game.rotate(-1),false)
  assert.equal(game.tapDown(),null)
  assert.equal(game.step(1000,true),null)
  assert.equal(game.score,23)
})

test('a late frame preserves the same gravity and entry timing as frame-by-frame play',()=>{
  for (const hz of [30,60,120,144]) {
    const game=beam(),preview=game.next
    for(let n=0;n<hz;n++)game.step(1000/hz,true)
    assert.equal(game.active,preview)
    assert.equal(game.score,23)
    game.step(513,true)
    assert.equal(game.active.y,1)
    game.step(1,true)
    assert.equal(game.active.y,2)
  }
})

test('holding down across another natural landing does not rearm acceleration',()=>{
  const game=beam()
  game.step(1000,true)
  while (game.active) game.step(100,true)
  game.step(400,true)
  assert.equal(game.active.y,1)
  assert.equal(game.score,23+8)
  game.tapDown()
  assert.equal(game.active.y,2)
})
