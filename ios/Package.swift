// swift-tools-version: 5.7

import PackageDescription

let package = Package(
    name: "FastMDMobile",
    platforms: [
        .iOS(.v14),
        .macOS(.v10_15)
    ],
    products: [
        .library(
            name: "FastMDMobileCore",
            targets: ["FastMDMobileCore"]
        ),
        .library(
            name: "FastMDMobileHistory",
            targets: ["FastMDMobileHistory"]
        )
    ],
    targets: [
        .target(
            name: "FastMDMobileCore"
        ),
        .target(
            name: "FastMDMobileHistory",
            dependencies: ["FastMDMobileCore"]
        ),
        .testTarget(
            name: "FastMDMobileCoreTests",
            dependencies: ["FastMDMobileCore"]
        ),
        .testTarget(
            name: "FastMDMobileHistoryTests",
            dependencies: ["FastMDMobileHistory", "FastMDMobileCore"]
        )
    ]
)
