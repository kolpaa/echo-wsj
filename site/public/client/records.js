// One high-water mark per authenticated participant for the lifetime of the call.
// Only the owner's device can publish its entry. Never accept names or ids from a packet.
export class Records {
  peers=new Set()
  best=new Map()
  constructor(me,send,paint){
    this.me=me
    this.send=send
    this.paint=paint
  }
  update(people){
    const peers=new Set(people.filter(p=>!p.local).map(p=>p.id))
    const joined=[...peers].some(id=>!this.peers.has(id))
    for(const id of this.peers)if(!peers.has(id))this.best.delete(id)
    this.peers=peers
    if(joined)this.queue()
  }
  sync(){
    // Also ask after a reconnect, when the roster can be unchanged.
    clearTimeout(this.ask)
    this.ask=setTimeout(()=>{
      if(!this.peers.size)return
      this.queue()
      this.send({type:'junkAsk'}).catch(()=>{})
    },450)
  }
  queue(){
    if(!this.peers.size || !this.best.has(this.me) || this.pending)return
    this.pending=setTimeout(()=>{
      this.pending=null
      if(!this.peers.size)return
      this.send({type:'junkBest',score:this.best.get(this.me)}).catch(()=>{})
    },350)
  }
  receive(msg,id){
    if (!this.peers.has(id))return
    if(msg.type==='junkAsk')this.queue()
    if(msg.type==='junkBest')this.record(id,msg.score)
  }
  record(id,score){
    if(!Number.isSafeInteger(score)||score<=0||score>99999999||score<=(this.best.get(id)||0))return
    this.best.set(id,score)
    this.paint(id,score)
    if(id===this.me)this.queue()
  }
  destroy(){
    clearTimeout(this.ask)
    clearTimeout(this.pending)
    this.best.clear()
    this.peers.clear()
  }
}
