import CoreAudio
import Foundation

@main
struct Tests {
    static func main() throws {
        let externalPID = getpid() + 1_000_000
        func source(_ name: String, _ bundle: String) -> Source? {
            Source(pid: externalPID, name: name, bundle: bundle, windows: [12, 73])
        }
        precondition(source("Browser", "org.example.browser")?.windows == [12, 73])
        precondition(source("Echo WSJ", "") == nil)
        precondition(source("Main", "app.kolpaa.echowsj") == nil)
        precondition(source("Echo WSJ Helper (Renderer)", "") == nil)
        precondition(source("Helper", "app.kolpaa.echowsj.helper.GPU") == nil)
        precondition(source("Dev", "com.github.Electron.helper") == nil)
        precondition(Source(pid: getppid(), name: "Main", bundle: "", windows: [12]) == nil)
        precondition(Source(pid: getpid(), name: "Audio", bundle: "", windows: [12]) == nil)
        precondition(Source(pid: externalPID, name: "Hidden", bundle: "", windows: []) == nil)

        let stereo: [Float] = [1, -1, 0.5, 0.25, 0, 0]
        let bytes = stereo.withUnsafeBytes { Data($0) }
        let planar = AudioBufferList.allocate(maximumBuffers: 2)
        let packed = AudioBufferList.allocate(maximumBuffers: 1)
        defer { planar.unsafeMutablePointer.deallocate(); packed.unsafeMutablePointer.deallocate() }
        var left: [Float] = [1, 0.5, 0]
        var right: [Float] = [-1, 0.25, 0]
        try left.withUnsafeMutableBytes { first in
            try right.withUnsafeMutableBytes { second in
                planar[0] = AudioBuffer(mNumberChannels: 1, mDataByteSize: 12, mData: first.baseAddress)
                planar[1] = AudioBuffer(mNumberChannels: 1, mDataByteSize: 12, mData: second.baseAddress)
                let output = try stereoPCM(planar, frames: 3)
                precondition(output == bytes)
                precondition((try? stereoPCM(planar, frames: 4)) == nil)
            }
        }
        var interleaved = stereo
        try interleaved.withUnsafeMutableBytes { buffer in
            packed[0] = AudioBuffer(mNumberChannels: 2, mDataByteSize: 24, mData: buffer.baseAddress)
            let output = try stereoPCM(packed, frames: 3)
            precondition(output == bytes)
            precondition((try? stereoPCM(packed, frames: 4)) == nil)
        }
        print("OK: source filtering, stereo interleaving, invalid buffer rejection")
    }
}
