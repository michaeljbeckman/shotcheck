// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "shotcheck",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "shotcheck", targets: ["shotcheck"]),
        .library(name: "ShotCheckCore", targets: ["ShotCheckCore"]),
    ],
    targets: [
        // The rules. Foundation only, so they run and test anywhere.
        .target(name: "ShotCheckCore"),
        // Reads the text in an image with Apple's Vision framework (macOS).
        .target(name: "ShotCheckVision", dependencies: ["ShotCheckCore"]),
        .executableTarget(name: "shotcheck", dependencies: ["ShotCheckCore", "ShotCheckVision"]),
        .testTarget(name: "ShotCheckCoreTests", dependencies: ["ShotCheckCore"]),
    ]
)
