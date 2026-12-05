import Foundation
import ShotCheckCore

#if canImport(Vision) && canImport(ImageIO)
import Vision
import ImageIO

/// Reads the text in a screenshot on the Mac with Apple's Vision framework. Nothing leaves the machine.
public enum TextReader {
    public static let isAvailable = true

    public static func read(_ url: URL, languages: [String] = []) throws -> [TextLine] {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw ReadError.unreadable(url.path)
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        // Language correction "fixes" prices and odd words into ordinary ones; read what's there.
        request.usesLanguageCorrection = false
        request.minimumTextHeight = 0.008
        if languages.isEmpty {
            if #available(macOS 13.0, *) { request.automaticallyDetectsLanguage = true }
        } else {
            request.recognitionLanguages = languages
        }
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        let observations = request.results ?? []
        // Vision's boxes have the origin at the bottom left; flip so lines read top to bottom.
        return observations
            .compactMap { obs -> TextLine? in
                guard let best = obs.topCandidates(1).first else { return nil }
                let b = obs.boundingBox
                return TextLine(best.string, box: .init(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height))
            }
            .sorted { ($0.box?.y ?? 0, $0.box?.x ?? 0) < ($1.box?.y ?? 0, $1.box?.x ?? 0) }
    }
}
#else
public enum TextReader {
    public static let isAvailable = false
    public static func read(_ url: URL, languages: [String] = []) throws -> [TextLine] {
        throw ReadError.noVision
    }
}
#endif

public enum ReadError: Error, CustomStringConvertible {
    case unreadable(String)
    case noVision
    public var description: String {
        switch self {
        case .unreadable(let path): return "Couldn't open \(path) as an image."
        case .noVision: return "Reading images needs macOS (Apple's Vision framework). Use --text with recognized text elsewhere."
        }
    }
}
