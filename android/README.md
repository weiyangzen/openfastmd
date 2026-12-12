# FastMD Android

本目录承载 FastMD Android 实现：

```kotlin
minSdk = 27
targetSdk = 35
compileSdk = 35
```

- **版本与发行版身份**：由根目录 `VERSION` 与 `release/identity.json`（经 `tools/fm_release/fm_release`）派生。`:app` 定义 `edition` 维度的 `open`（`io.github.weiyangzen.openfastmd.android` / `OpenFastMD`）与 `closed`（`ai.zenkit.fastmd.android` / `FastMD`）两个 flavor，只切换 `res/` 资源与标识符，共用同一套 Kotlin/Compose 源码，面向 `arm64-v8a` 与 `x86_64` 出 `.apk` 与 `.aab`。
- **文档与图表**：`StructuredMarkdownParser` 与 `DiagramFenceCodec` 统一识别 `mermaid` 与 `mallard` 围栏（反引号与波浪号），保留精确 1-based 行区间与 `mallard:` 元数据；图表区通过只读离线 `WebView` 桥（`DiagramWebViewBridge` + `RichRendererRequestPolicy`）阻断全部网络请求与外部导航。
- **跨语言线格式**：`WireFormatCodec` 实现全部 9 类线格式校验，并通过 `com.fastmd.mobile.core.ProbeTest` 接入共享接受探针。

## Local Commands

Run from `android/` with JDK 17 and `ANDROID_HOME`:

```bash
./gradlew --offline --console=plain testOpenDebugUnitTest testClosedDebugUnitTest
./gradlew --offline --console=plain :core:testDebugUnitTest --tests com.fastmd.mobile.core.ProbeTest --rerun
./gradlew --offline --console=plain assembleOpenRelease assembleClosedRelease bundleOpenRelease bundleClosedRelease
```
