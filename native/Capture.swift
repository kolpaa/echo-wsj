import Foundation
import ScreenCaptureKit

private func log(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

private func fail(_ error: Error) -> Never {
    log(error.localizedDescription)
    exit(1)
}

private final class Sink: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label: "app.kolpaa.echowsj.audio")
    private var ready = false

    func started() {
        queue.sync {
            log("READY")
            ready = true
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        fail(error)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
                of type: SCStreamOutputType) {
        guard ready, type == .audio, sample.isValid, sample.dataReadiness == .ready,
              sample.numSamples > 0 else { return }
        guard let format = sample.formatDescription?.audioStreamBasicDescription,
              format.mFormatID == kAudioFormatLinearPCM,
              format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
              format.mFormatFlags & kAudioFormatFlagIsBigEndian == 0,
              format.mSampleRate == 48_000, format.mChannelsPerFrame == 2,
              format.mBitsPerChannel == 32 else { fail(AudioError.format) }
        do {
            let pcm = try sample.withAudioBufferList { buffers, _ in
                try stereoPCM(buffers, frames: sample.numSamples)
            }
            try FileHandle.standardOutput.write(contentsOf: pcm)
        } catch { fail(error) }
    }
}

@main
struct Capture {
    static func main() async {
        do {
            let args = Array(CommandLine.arguments.dropFirst())
            let pid: pid_t?
            if args == ["list"] {
                pid = nil
            } else if args.count == 2, args[0] == "capture", let id = pid_t(args[1]),
                      id > 1, id != getppid(), id != getpid() {
                pid = id
            } else {
                throw AudioError.usage
            }

            let content = try await SCShareableContent.excludingDesktopWindows(
                true, onScreenWindowsOnly: false)
            let windows = Dictionary(grouping: content.windows.filter { $0.windowLayer == 0 },
                                     by: { $0.owningApplication?.processID })
            let sources = content.applications.compactMap { app in
                Source(pid: app.processID, name: app.applicationName, bundle: app.bundleIdentifier,
                       windows: windows[app.processID]?.map(\.windowID) ?? [])
            }
            guard let pid else {
                let sorted = sources.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
                try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(sorted))
                return
            }
            guard sources.contains(where: { $0.pid == pid }),
                  let app = content.applications.first(where: { $0.processID == pid }),
                  let display = content.displays.first(where: { display in
                      windows[pid]?.contains(where: { display.frame.intersects($0.frame) }) == true
                  }) ?? content.displays.first else { throw AudioError.unavailable }
            try await capture(app, display: display)
        } catch { fail(error) }
    }

    private static func capture(_ app: SCRunningApplication, display: SCDisplay) async throws {
        // This is an allowlist of exactly one application, even during full-screen sharing.
        // Never fall back to display-wide audio if the source disappears.
        let filter = SCContentFilter(display: display, including: [app], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48_000
        config.channelCount = 2
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)

        let sink = Sink()
        let stream = SCStream(filter: filter, configuration: config, delegate: sink)
        try stream.addStreamOutput(sink, type: .audio, sampleHandlerQueue: sink.queue)
        try await stream.startCapture()
        sink.started()

        let (stop, continuation) = AsyncStream<Void>.makeStream()
        let signals = [SIGTERM, SIGINT].map { number in
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
            source.setEventHandler { continuation.finish() }
            source.resume()
            return source
        }
        let parent = DispatchSource.makeProcessSource(identifier: getppid(), eventMask: .exit,
                                                      queue: .global())
        let source = DispatchSource.makeProcessSource(identifier: app.processID, eventMask: .exit,
                                                      queue: .global())
        parent.setEventHandler { continuation.finish() }
        source.setEventHandler { continuation.finish() }
        parent.resume()
        source.resume()
        defer {
            signals.forEach { $0.cancel() }
            parent.cancel()
            source.cancel()
        }
        if getppid() == 1 || kill(app.processID, 0) != 0 { continuation.finish() }
        for await _ in stop {}
        try await stream.stopCapture()
        withExtendedLifetime(sink) {}
        if kill(app.processID, 0) != 0 { throw AudioError.closed }
    }
}
