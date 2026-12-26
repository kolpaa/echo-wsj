import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RoomEvent, DisconnectReason, VideoQuality } from 'livekit-client'
import { Conference, linkStats, screenEncodings } from '../site/public/client/conference.js'

function track(kind) {
  return { kind,enabled:true,readyState:'live',contentHint:'',getSettings:()=>({width:1920,height:1080}) }
}

function setup(callbacks={}) {
  const people=[], states=[]
  const conference=new Conference({
    onPeople:list=>people.push(list), onState:(state,reason)=>states.push([state,reason]),...callbacks,
  })
  const {room}=conference
  const publications = new Map()
  const me=room.localParticipant
  me.identity='alice'
  me.name='Алиса'
  me.metadata='{"avatar":5,"host":true}'
  me.getTrackPublication=source=>publications.get(source)
  me.publishTrack=async (raw,options)=>{
    const publication={options,track:{
      mediaStreamTrack:raw, isMuted:false, isLocal:true,
      async mute(){ this.isMuted=true; this.mediaStreamTrack.enabled=false },
      async unmute(){ this.isMuted=false; this.mediaStreamTrack.enabled=true },
      async replaceTrack(other,{userProvidedTrack}) {
        assert.equal(userProvidedTrack,true)
        this.mediaStreamTrack=other
        other.enabled=!this.isMuted
      },
    }}
    Object.defineProperty(publication,'isMuted',{get:()=>publication.track.isMuted})
    publications.set(options.source,publication)
    return publication
  }
  me.unpublishTrack=async (current,stop)=>{
    assert.equal(stop,false)
    for (const [source,pub] of publications) if (pub.track===current) publications.delete(source)
  }
  room.connect=async()=>{}
  room.disconnect=async stop=>assert.equal(stop,false)
  return {conference,publications,people,states,room}
}

test('screen caps use the actual desktop aspect and preserve all simulcast layers',()=>{
  const sizes={width:1920,height:1080}
  const low=screenEncodings('540',sizes,3)
  assert.deepEqual(low.map(layer=>layer.scaleResolutionDownBy),[8,4,2])
  assert.equal(low.at(-1).maxFramerate,24)
  assert.equal(screenEncodings('720fast',sizes,1)[0].maxFramerate,60)
  assert.equal(screenEncodings('720',sizes,1)[0].maxFramerate,30)
  assert.equal(screenEncodings('1080',sizes,1)[0].maxFramerate,30)
  assert.equal(screenEncodings('auto',{width:2160,height:3840},1)[0].scaleResolutionDownBy,2)
  assert.equal(screenEncodings('auto',{width:240,height:160},1)[0].scaleResolutionDownBy,1)
  assert.equal(screenEncodings('auto',{width:3840,height:720},1)[0].scaleResolutionDownBy,2)
})

test('highest live video RID provides resolution, aggregate rate ignores paused RIDs',()=>{
  const previous=new Map(), current=new Map()
  for (const [id,size,delta] of [['q',270,20_000],['h',540,80_000],['f',1080,0]]) {
    previous.set(id,{bytesSent:10,timestamp:1000})
    current.set(id,{id,kind:'video',type:'outbound-rtp',bytesSent:10+delta,timestamp:3000,
      frameWidth:size*16/9,frameHeight:size,framesPerSecond:25,remoteId:'remote'})
  }
  current.set('remote',{fractionLost:0.012,roundTripTime:0.056})
  assert.deepEqual(linkStats(current,previous,true),
    {width:960,height:540,fps:25,bitrate:400,loss:1.2,rtt:56})
})

test('microphone mute survives replacement, unpublish and close leave capture to the UI',async t=>{
  const {conference,publications,people,states}=setup()
  t.after(()=>conference.close())
  const one=track('audio'),two=track('audio')
  await conference.setTrack('voice',one)
  await conference.connect({})
  assert.equal(people.at(-1)[0].tracks.voice,one)
  assert.equal(people.at(-1)[0].host,true)
  assert.equal(people.at(-1)[0].avatar,5)
  await conference.setMuted(true)
  await conference.setTrack('voice',two)
  assert.equal(two.enabled,false)
  assert.equal(people.at(-1)[0].tracks.voice,null)
  await conference.setMuted(false)
  assert.equal(people.at(-1)[0].tracks.voice,two)
  assert.equal(publications.get('microphone').options.audioPreset.priority,'high')
  await conference.setTrack('sound',track('audio'))
  const sound=publications.get('screen_share_audio').options
  assert.deepEqual([sound.forceStereo,sound.dtx,sound.red,sound.audioPreset.maxBitrate],[true,false,false,160000])
  await conference.setTrack('voice',null)
  assert.equal(people.at(-1)[0].tracks.voice,null)
  await conference.close()
  assert.deepEqual(states.map(s=>s[0]),['connecting','connected','closed'])
})

test('large rooms lower thumbnail subscriptions while chat attributes messages to RTC sender',async t=>{
  const messages=[]
  const {conference,room,people,states}=setup({onMessage:(value,sender)=>messages.push([value,sender])})
  t.after(()=>conference.close())
  const pub={track:{mediaStreamTrack:track('video')},setVideoQuality(value){this.value=value}}
  const remote={identity:'bob',name:'Боб',metadata:'{"avatar":99,"host":"true"}',
    getTrackPublication:source=>source==='camera'?pub:null}
  room.remoteParticipants.set(remote.identity,remote)
  await conference.connect({})
  assert.equal(pub.value,VideoQuality.HIGH)
  const thumbnail={...pub}
  for(const id of ['carol','dan','eve']) room.remoteParticipants.set(id,{...remote,identity:id,
    getTrackPublication:source=>source==='camera'?thumbnail:null})
  room.emit(RoomEvent.ParticipantConnected,remote)
  await Promise.resolve()
  assert.equal(pub.value,VideoQuality.MEDIUM)
  conference.setFocus('bob')
  assert.equal(pub.value,VideoQuality.HIGH)
  assert.equal(thumbnail.value,VideoQuality.LOW)
  conference.setFocus(null)
  assert.equal(pub.value,VideoQuality.MEDIUM)
  assert.equal(thumbnail.value,VideoQuality.MEDIUM)
  assert.equal(people.at(-1)[1].host,false)
  assert.equal(people.at(-1)[1].avatar,0)
  room.localParticipant.publishData=async(bytes,options)=>{
    assert.equal(options.reliable,true)
    room.emit(RoomEvent.DataReceived,bytes,remote,0,options.topic)
    room.emit(RoomEvent.DataReceived,bytes,null,0,options.topic)
    room.emit(RoomEvent.DataReceived,bytes,remote,0,'other')
  }
  await conference.send({name:'spoof',text:'Привет'})
  assert.deepEqual(messages,[[{name:'spoof',text:'Привет'},'bob']])
  await assert.rejects(conference.send({text:'x'.repeat(13000)}))
  room.emit(RoomEvent.Disconnected,DisconnectReason.PARTICIPANT_REMOVED)
  assert.deepEqual(states.at(-1),['closed','PARTICIPANT_REMOVED'])
})
