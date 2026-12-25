import CoreGraphics
import CoreAudio
import Foundation

struct Source: Encodable {
    let pid: pid_t
    let name: String
    let windows: [CGWindowID]

    // Use the same filter when starting capture as when building the picker.
    init?(pid: pid_t, name: String, bundle: String, windows: [CGWindowID]) {
        guard pid > 1, pid != getpid(), pid != getppid(), !name.isEmpty, !windows.isEmpty,
              !bundle.lowercased().hasPrefix("app.kolpaa.echowsj"),
              !bundle.lowercased().hasPrefix("com.github.electron"),
              !["echo wsj", "echowsj", "electron"].contains(where: {
                  name.lowercased() == $0 || name.lowercased().hasPrefix($0 + " helper")
              }) else { return nil }
        self.pid = pid
        self.name = name
        self.windows = windows
    }
}

enum AudioError: LocalizedError {
    case usage, unavailable, format, closed

    var errorDescription: String? {
        switch self {
        case .usage: "Usage: echo-audio list | capture <pid>"
        case .unavailable: "Не найдено доступное окно выбранного приложения."
        case .format: "Не удалось получить стереозвук 48 кГц."
        case .closed: "Приложение с выбранным звуком закрылось."
        }
    }
}

// ScreenCaptureKit normally delivers two planar buffers. Accept already
// interleaved buffers too, but never reinterpret arbitrary data as samples.
func stereoPCM(_ buffers: UnsafeMutableAudioBufferListPointer, frames: Int) throws -> Data {
    let bytes = frames * MemoryLayout<Float>.size
    if buffers.count == 1, buffers[0].mNumberChannels == 2,
       buffers[0].mDataByteSize >= 2 * bytes, let data = buffers[0].mData {
        return Data(bytes: data, count: 2 * bytes)
    }
    guard buffers.count == 2,
          buffers.allSatisfy({ $0.mNumberChannels == 1 && $0.mDataByteSize >= bytes }),
          let left = buffers[0].mData?.assumingMemoryBound(to: Float.self),
          let right = buffers[1].mData?.assumingMemoryBound(to: Float.self)
    else { throw AudioError.format }
    var pcm = Data(count: 2 * bytes)
    pcm.withUnsafeMutableBytes { raw in
        let out = raw.bindMemory(to: Float.self)
        for i in 0..<frames {
            out[2 * i] = left[i]
            out[2 * i + 1] = right[i]
        }
    }
    return pcm
}
