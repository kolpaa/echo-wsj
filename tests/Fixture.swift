// A moving window with a quiet right-only test signal for the native capture test.
import AppKit
import AVFoundation

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 410),
                    styleMask: [.titled, .closable], backing: .buffered, defer: false)
window.title = "Echo WSJ Test Pattern"
window.setFrameOrigin(NSPoint(x: 28, y: 120))
window.level = .normal
window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
let label = NSTextField(labelWithString: "")
label.font = NSFont.monospacedSystemFont(ofSize: 32, weight: .medium)
label.textColor = .white
label.frame = NSRect(x: 100,y: 180,width: 600,height: 56)
window.contentView?.addSubview(label)
window.makeKeyAndOrderFront(nil)
window.orderFrontRegardless()
var frame = 0
let refresh = Timer.scheduledTimer(withTimeInterval: 1.0/30, repeats: true) { _ in
    window.backgroundColor = NSColor(calibratedHue: CGFloat(frame % 600)/600, saturation: 0.6, brightness: 0.4, alpha: 1)
    label.stringValue = "Echo WSJ  •  Test  " + String(frame)
    if frame == 30 { window.orderFrontRegardless() }
    frame += 1
}
let engine = AVAudioEngine()
let player = AVAudioPlayerNode()
engine.attach(player)
let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
engine.connect(player,to:engine.mainMixerNode,format:format)
let tone = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:48000)!
tone.frameLength = 48000
for i in 0..<48000 {
    tone.floatChannelData![0][i] = 0
    tone.floatChannelData![1][i] = 0.001 * sin(Float(i) * .pi / 48)
}
player.scheduleBuffer(tone, at:nil, options:.loops)
try engine.start()
player.play()
let end = Timer.scheduledTimer(withTimeInterval: 30, repeats:false){ _ in app.terminate(nil) }
app.run()
