import Foundation
import ShotCheckCore
import ShotCheckVision

let usage = """
shotcheck: read App Store screenshots and flag what App Review rejects.

Usage: shotcheck [options] <image or folder>...

Options:
  --strict              Fail on warnings too, not only errors.
  --disable <rule>      Skip a rule. Repeatable. See --list-rules.
  --allow <words>       Words that are fine for this app, such as a product name. Repeatable.
  --languages <list>    Recognition languages, e.g. en-US,de-DE. Default: detect.
  --format <f>          text, json or github. Default: github inside GitHub Actions, else text.
  --text <file.json>    Check text that was already recognized: {"name": ["line", ...]}. Works on any OS.
  --dump                Print the text read from each image.
  --list-rules          Print every rule with its guideline and level, then exit.
  --config <file>       Settings file. Default: .shotcheck.json in the current folder, if present.

Exit status: 0 nothing to fix, 1 something to fix, 2 bad usage or unreadable input.
"""

struct Config: Decodable { var disable: [String]?; var allow: [String]?; var strict: Bool?; var languages: [String]? }

var args = Array(CommandLine.arguments.dropFirst())
var strict = false, dump = false
var disabled: Set<String> = [], allowed: [String] = [], languages: [String] = []
var format = ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" ? "github" : "text"
var textFile: String? = nil, configPath: String? = nil
var paths: [String] = []

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(2)
}
func value(_ flag: String) -> String {
    guard !args.isEmpty else { fail("\(flag) needs a value.\n\n\(usage)") }
    return args.removeFirst()
}

while !args.isEmpty {
    let a = args.removeFirst()
    switch a {
    case "-h", "--help": print(usage); exit(0)
    case "--list-rules":
        for r in Rules.all { print("\(r.id)\t\(r.guideline)\t\(r.severity.rawValue)\t\(r.message)") }
        for r in Rules.frames { print("\(r.id)\t\(r.guideline)\t\(r.severity.rawValue)\t\(r.message)") }
        exit(0)
    case "--strict": strict = true
    case "--dump": dump = true
    case "--disable": disabled.insert(value(a))
    case "--allow": allowed.append(value(a))
    case "--languages": languages = value(a).split(separator: ",").map(String.init)
    case "--format": format = value(a)
    case "--text": textFile = value(a)
    case "--config": configPath = value(a)
    default:
        if a.hasPrefix("--") { fail("Unknown option \(a).\n\n\(usage)") }
        paths.append(a)
    }
}

let configURL = URL(fileURLWithPath: configPath ?? ".shotcheck.json")
if let data = try? Data(contentsOf: configURL) {
    do {
        let config = try JSONDecoder().decode(Config.self, from: data)
        disabled.formUnion(config.disable ?? [])
        allowed += config.allow ?? []
        strict = strict || (config.strict ?? false)
        if languages.isEmpty { languages = config.languages ?? [] }
    } catch { fail("Couldn't read \(configURL.path): \(error)") }
} else if configPath != nil { fail("No config file at \(configURL.path).") }

let known = Set(Rules.ids)
for id in disabled where !known.contains(id) { fail("No rule called \(id). Rules: \(known.sorted().joined(separator: ", ")).") }
guard ["text", "json", "github"].contains(format) else { fail("Format must be text, json or github.") }

// What to check: name -> lines of text.
var inputs: [(name: String, lines: [TextLine])] = []
var unreadable = 0

if let textFile {
    guard let data = FileManager.default.contents(atPath: textFile),
          let object = try? JSONDecoder().decode([String: [String]].self, from: data) else {
        fail("\(textFile) should be JSON like {\"01.png\": [\"line one\", \"line two\"]}.")
    }
    for name in object.keys.sorted() { inputs.append((name, object[name]!.map { TextLine($0) })) }
}

let imageTypes: Set<String> = ["png", "jpg", "jpeg", "heic", "tif", "tiff", "webp"]
func images(at path: String) -> [URL] {
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: path, isDirectory: &isDir) else { fail("Nothing at \(path).") }
    let url = URL(fileURLWithPath: path)
    if !isDir.boolValue { return [url] }
    let walker = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
    return (walker?.allObjects as? [URL] ?? [])
        .filter { imageTypes.contains($0.pathExtension.lowercased()) }
        .sorted { $0.path < $1.path }
}

let files = paths.flatMap(images(at:))
if paths.isEmpty && textFile == nil { fail(usage) }
if !files.isEmpty && !TextReader.isAvailable { fail(ReadError.noVision.description) }
for file in files {
    do {
        let lines = try TextReader.read(file, languages: languages)
        inputs.append((file.path.replacingOccurrences(of: FileManager.default.currentDirectoryPath + "/", with: ""), lines))
    } catch {
        FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
        unreadable += 1
    }
}

let checker = Checker(disabled: disabled, allowed: allowed)
struct Report: Encodable { var file: String; var findings: [Finding]; var text: [String]? }
var reports: [Report] = []
for input in inputs {
    reports.append(Report(file: input.name, findings: checker.check(input.lines), text: dump ? input.lines.map(\.text) : nil))
}

let errors = reports.flatMap(\.findings).filter { $0.severity == .error }.count
let warnings = reports.flatMap(\.findings).filter { $0.severity == .warning }.count

switch format {
case "json":
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    print(String(data: try! encoder.encode(reports), encoding: .utf8)!)
case "github":
    for r in reports {
        if let text = r.text { print("::group::Text in \(r.file)\n" + text.joined(separator: "\n") + "\n::endgroup::") }
        for f in r.findings {
            print("::\(f.severity == .error ? "error" : "warning") file=\(r.file),title=\(f.rule) (guideline \(f.guideline))::\"\(f.match)\": \(f.message)")
        }
    }
    print("shotcheck: \(reports.count) screenshot(s), \(errors) error(s), \(warnings) warning(s).")
default:
    for r in reports {
        if let text = r.text { print("\(r.file) reads:\n  " + text.joined(separator: "\n  ")) }
        for f in r.findings {
            print("\(r.file): \(f.severity.rawValue) [\(f.rule), \(f.guideline)] \"\(f.match)\" in \"\(f.line)\". \(f.message)")
        }
    }
    let clean = reports.filter { $0.findings.isEmpty }.count
    print("\(reports.count) screenshot(s): \(clean) clean, \(errors) error(s), \(warnings) warning(s).")
}

if unreadable > 0 { exit(2) }
exit(errors > 0 || (strict && warnings > 0) ? 1 : 0)
