'use strict'

const { contextBridge, ipcRenderer } = require('electron')

// Keep the event and the IPC transport inside the isolated world.
function subscribe(channel, callback) {
  const listener = (_event, data) => callback(data)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('echoWSJ', {
    sources: () => ipcRenderer.invoke('sources'),
    choose: id => ipcRenderer.invoke('choose', id),
    startAudio: pid => ipcRenderer.invoke('start-audio', pid),
    stopAudio: () => ipcRenderer.invoke('stop-audio'),
    onAudio: fn => subscribe('pcm', fn),
    onAudioError: fn => subscribe('audio-error', fn),
    onInvite(fn) {
      const unsubscribe = subscribe('invite', fn)
      ipcRenderer.invoke('listen-invites')
      return unsubscribe
    },
    setFullScreen: active => ipcRenderer.invoke('fullscreen', active),
    openPrivacy: name => ipcRenderer.invoke('privacy', name),
    signal: body => ipcRenderer.invoke('signal', body),
    room: body => ipcRenderer.invoke('room', body),
    inCall: active => ipcRenderer.invoke('in-call', active),
  })
}
