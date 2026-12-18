// Audio-only ScreenCaptureKit output. No screen output is registered.
import Foundation
import ScreenCaptureKit
import CoreMedia

@available(macOS 13.0, *)
final class AudioOutput: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label: "ru.neshtat.openlife.output")
    var ready = false

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        exit(1)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
                of type: SCStreamOutputType) {
        guard ready, type == .audio, sample.isValid, sample.numSamples > 0 else { return }
        guard let format = sample.formatDescription?.audioStreamBasicDescription,
              format.mSampleRate == 48000, format.mChannelsPerFrame == 1,
              format.mFormatID == kAudioFormatLinearPCM,
              format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
              format.mBitsPerChannel == 32, let block = sample.dataBuffer else { exit(2) }
        let length = sample.numSamples * MemoryLayout<Float>.size
        var data = Data(count: length)
        let result = data.withUnsafeMutableBytes { bytes in
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length,
                                       destination: bytes.baseAddress!)
        }
        guard result == noErr else { exit(2) }
        FileHandle.standardOutput.write(data)
    }
}

@main
struct OpenLifeAudio {
    static func main() async {
        guard #available(macOS 13.0, *) else { exit(1) }
        do {
            try await capture()
        } catch { exit(1) }
    }

    @available(macOS 13.0, *)
    static func capture() async throws {
        let parent = getppid()
        let watch = DispatchSource.makeTimerSource(queue: .global())
        watch.schedule(deadline: .now() + 1, repeating: 1)
        watch.setEventHandler { if getppid() != parent || parent == 1 { exit(0) } }
        watch.resume()
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        guard let display = content.displays.first else { exit(1) }
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = SCStreamConfiguration()
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.channelCount = 1
        config.sampleRate = 48000
        let output = AudioOutput()
        let stream = SCStream(filter: filter, configuration: config, delegate: output)
        try stream.addStreamOutput(output, type: .audio, sampleHandlerQueue: output.queue)
        try await stream.startCapture()
        output.queue.sync {
            FileHandle.standardOutput.write(Data("OL01".utf8))
            output.ready = true
        }
        defer { withExtendedLifetime((stream, output, watch)) {} }
        while true { try await Task.sleep(nanoseconds: 1_000_000_000) }
    }
}
