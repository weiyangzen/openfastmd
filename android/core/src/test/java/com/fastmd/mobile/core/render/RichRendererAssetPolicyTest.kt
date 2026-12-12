package com.fastmd.mobile.core.render

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.MessageDigest

class RichRendererAssetPolicyTest {
    @Test
    fun nativeFallbackSurfacesUseNoVendoredAssetsButStayLockedDown() {
        RichRendererSurface.entries.forEach { surface ->
            val policy = RichRendererAssetPolicy.nativeFallback(surface)
            assertFalse("Native fallback should not package renderer assets for $surface.", policy.usesVendoredAssets)
            assertTrue("Network requests must stay blocked for $surface.", policy.networkRequestsBlocked)
            assertTrue("External navigation must stay blocked for $surface.", policy.externalNavigationBlocked)
            assertTrue("javascript: URLs must stay blocked for $surface.", policy.javascriptUrlsBlocked)
            assertTrue("data: URLs must stay blocked for $surface.", policy.dataUrlsBlocked)
            assertTrue("iframes must stay blocked for $surface.", policy.iframesBlocked)
            assertTrue("Remote subresources must stay blocked for $surface.", policy.remoteSubresourcesBlocked)
        }
    }

    @Test
    fun vendoredAssetsMustLiveUnderLocalRendererRoot() {
        LocalRendererAssetPath("fastmd-renderers/math/mathjax-lite.js")
        listOf(
            "math/mathjax-lite.js",
            "fastmd-renderers/",
            "/fastmd-renderers/math/mathjax-lite.js",
            "fastmd-renderers/../secret.js",
            "fastmd-renderers/./mathjax-lite.js",
            "fastmd-renderers/math//mathjax-lite.js",
            "fastmd-renderers/%2e%2e/secret.js",
            "fastmd-renderers/math\\mathjax-lite.js",
            "fastmd-renderers/math/mathjax-lite.js?remote=https://cdn.example/math.js",
            "fastmd-renderers/math/mathjax-lite.js#https://cdn.example/math.js",
            "fastmd-renderers/math/mathjax-lite.js\nhttps://cdn.example/math.js",
            "https://cdn.example/math.js",
            "file:///android_asset/fastmd-renderers/math.js",
            "content://com.fastmd.mobile/math.js",
            "data:text/javascript,alert(1)",
        ).forEach { invalid -> assertIllegalArgument { LocalRendererAssetPath(invalid) } }
    }

    @Test
    fun vendoredAssetHashesMustBeLowercaseSha256() {
        LocalRendererAsset(
            kind = RichRendererAssetKind.JavaScript,
            path = LocalRendererAssetPath("fastmd-renderers/math/mathjax-lite.js"),
            sha256 = "a".repeat(64),
        )
        assertIllegalArgument {
            LocalRendererAsset(RichRendererAssetKind.StyleSheet, LocalRendererAssetPath("fastmd-renderers/math/math.css"), "A".repeat(64))
        }
        assertIllegalArgument {
            LocalRendererAsset(RichRendererAssetKind.Font, LocalRendererAssetPath("fastmd-renderers/math/math.woff2"), "a".repeat(63))
        }
    }

    @Test
    fun rendererAssetManifestParsesAndVerifiesPackagedHashes() {
        val h1 = "a".repeat(64)
        val h2 = "b".repeat(64)
        val h3 = "c".repeat(64)
        val lock = "d".repeat(64)
        val manifest = "$h1  math/math.js\n$h2 *math/math.css\n$h3  math/fonts/math.woff2\n$lock  renderer-assets.lock"
        LocalRendererAssetManifest.parse(manifest).verifyPackagedAssetHashes(
            mapOf("math/math.js" to h1, "math/math.css" to h2, "math/fonts/math.woff2" to h3, "renderer-assets.lock" to lock),
        )
    }

    @Test
    fun localRendererPackageVerifierComputesPackagedHashesAndLocksMetadataOffline() {
        val js = "renderMermaidOffline();".encodeToByteArray()
        val css = ".fastmd-mermaid{display:block}".encodeToByteArray()
        val lock = "# path|upstream name|upstream version|license notes|sha256\n" +
            "mermaid/renderer.js|FastMD offline fixture|test-fixture|Test-only local fixture|${js.sha256Hex()}\n" +
            "mermaid/renderer.css|FastMD offline fixture|test-fixture|Test-only local fixture|${css.sha256Hex()}"
        val manifest = "${js.sha256Hex()}  mermaid/renderer.js\n${css.sha256Hex()}  mermaid/renderer.css\n" +
            "${lock.encodeToByteArray().sha256Hex()}  renderer-assets.lock"
        LocalRendererAssetPackageVerifier.verifyOfflinePackage(
            manifestText = manifest,
            metadataLockText = lock,
            packagedAssetBytes = mapOf(
                "mermaid/renderer.js" to js,
                "mermaid/renderer.css" to css,
                "renderer-assets.lock" to lock.encodeToByteArray(),
            ),
        )
    }

    @Test
    fun localRendererPackageVerifierRejectsRemoteNavigationAndNetworkApiMarkers() {
        val safe = "renderMathOffline();".encodeToByteArray()
        val remote = "const remote = \"https://cdn.example/math.js\";".encodeToByteArray()
        val api = "const load = (path) => fetch(path);".encodeToByteArray()
        val lock = "math/renderer.js|FastMD offline fixture|test-fixture|Test-only local fixture|${safe.sha256Hex()}\n" +
            "math/blocked-remote.js|FastMD offline fixture|test-fixture|Test-only local fixture|${remote.sha256Hex()}\n" +
            "math/blocked-network-api.js|FastMD offline fixture|test-fixture|Test-only local fixture|${api.sha256Hex()}"
        val manifest = "${safe.sha256Hex()}  math/renderer.js\n${remote.sha256Hex()}  math/blocked-remote.js\n" +
            "${api.sha256Hex()}  math/blocked-network-api.js\n${lock.encodeToByteArray().sha256Hex()}  renderer-assets.lock"
        assertIllegalArgument {
            LocalRendererAssetPackageVerifier.verifyOfflinePackage(
                manifest,
                lock,
                mapOf(
                    "math/renderer.js" to safe,
                    "math/blocked-remote.js" to remote,
                    "math/blocked-network-api.js" to api,
                    "renderer-assets.lock" to lock.encodeToByteArray(),
                ),
            )
        }
    }

    @Test
    fun localRendererPackageVerifierRejectsEncodedDangerousMarkers() {
        listOf(
            "math/escaped-url.js" to "const remote = \"\\u0068\\u0074\\u0074\\u0070\\u0073\\u003a//cdn.example/math.js\";",
            "math/module-renderer.mjs" to "export const load = (path) => fetch(path);",
            "math/braced-escaped-url.js" to "const remote = \"\\u{68}\\u{74}\\u{74}\\u{70}\\u{73}\\u{3a}//cdn.example/math.js\";",
            "math/hex-escaped-api.js" to "const loader = \\x66\\x65\\x74\\x63\\x68('/renderer-helper.js');",
            "math/entity-url.html" to "<a href=\"javascript&#x3a;alert(1)\">ok</a>",
            "math/double-percent-url.css" to ".math{background:url(https%253a%252f%252fcdn.example%252fmath.css)}",
        ).forEach { (path, body) -> assertOfflinePackageRejectsAsset(path, body) }
    }

    @Test
    fun localRendererPackageVerifierRejectsDynamicCodeExecutionMarkers() {
        listOf(
            "math/eval.js" to "eval('renderMathOffline()');",
            "math/function-constructor.js" to "const run = Function('return renderMathOffline()');",
            "math/new-function-constructor.js" to "const run = new Function('return renderMathOffline()');",
            "math/string-timeout.js" to "setTimeout('renderMathOffline()', 0);",
            "math/escaped-eval.js" to "\\u0065\\u0076\\u0061\\u006c('renderMathOffline()');",
        ).forEach { (path, body) -> assertOfflinePackageRejectsAsset(path, body) }
    }

    @Test
    fun localRendererPackageVerifierRejectsSvgActiveContentAndRemoteReferences() {
        val windowNav = "window." + "op" + "en('fastmd://unexpected')"
        listOf(
            "mermaid/diagram.svg" to "<svg><script>alert(1)</script></svg>",
            "mermaid/remote-image.svg" to "<svg><image href=\"https://cdn.example/diagram.png\"/></svg>",
            "mermaid/onload.svg" to "<svg onload=\"$windowNav\"></svg>",
        ).forEach { (path, body) -> assertOfflinePackageRejectsAsset(path, body) }
    }

    @Test
    fun localRendererPackageVerifierRejectsMissingMismatchedAndUnlistedPackagedAssets() {
        val js = "renderMathOffline();".encodeToByteArray()
        val css = ".fastmd-math{display:inline}".encodeToByteArray()
        val lock = "math/renderer.js|FastMD offline fixture|test-fixture|Test-only local fixture|${js.sha256Hex()}\n" +
            "math/renderer.css|FastMD offline fixture|test-fixture|Test-only local fixture|${css.sha256Hex()}"
        val manifest = "${js.sha256Hex()}  math/renderer.js\n${css.sha256Hex()}  math/renderer.css\n" +
            "${lock.encodeToByteArray().sha256Hex()}  renderer-assets.lock"
        val lockBytes = lock.encodeToByteArray()
        listOf(
            mapOf("math/renderer.js" to js, "renderer-assets.lock" to lockBytes),
            mapOf("math/renderer.js" to "tampered".encodeToByteArray(), "math/renderer.css" to css, "renderer-assets.lock" to lockBytes),
            mapOf("math/renderer.js" to js, "math/renderer.css" to css, "math/extra.js" to "extra".encodeToByteArray(), "renderer-assets.lock" to lockBytes),
        ).forEach { pkg ->
            assertIllegalArgument { LocalRendererAssetPackageVerifier.verifyOfflinePackage(manifest, lock, pkg) }
        }
    }

    @Test
    fun rendererAssetMetadataLockParsesAndVerifiesManifestHashes() {
        val h1 = "a".repeat(64)
        val h2 = "b".repeat(64)
        val h3 = "c".repeat(64)
        val lock = "d".repeat(64)
        val manifest = LocalRendererAssetManifest.parse("$h1  math/math.js\n$h2  math/math.css\n$h3  math/fonts/math.woff2\n$lock  renderer-assets.lock")
        val metadataLock = "# path|upstream name|upstream version|license notes|sha256\n" +
            "math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h1\n" +
            "math/math.css|FastMD offline fixture|test-fixture|Test-only local fixture|$h2\n" +
            "math/fonts/math.woff2|FastMD offline fixture|test-fixture|Test-only local fixture|$h3"
        LocalRendererAssetMetadataLock.parse(metadataLock).verifyMatchesManifest(manifest)
    }

    @Test
    fun rendererAssetManifestRequiresMetadataLockAndRejectsSelfHashing() {
        assertIllegalArgument { LocalRendererAssetManifest.parse("${"a".repeat(64)}  math/math.js") }
        assertIllegalArgument {
            LocalRendererAssetManifest.parse("${"a".repeat(64)}  renderer-assets.sha256\n${"b".repeat(64)}  renderer-assets.lock")
        }
    }

    @Test
    fun rendererAssetManifestRejectsMalformedDuplicateAndEscapingPaths() {
        val h = "a".repeat(64)
        val lock = "${"b".repeat(64)}  renderer-assets.lock"
        listOf(
            "not-a-sha  math/math.js",
            "$h  math/math.js\n${"b".repeat(64)}  math/math.js\n${"c".repeat(64)}  renderer-assets.lock",
            "$h  ../math.js\n$lock",
            "$h  math/%2e%2e/secret.js\n$lock",
            "$h  fastmd-renderers/math/math.js\n$lock",
            "$h  math/math.js \n$lock",
            "$h  math/config.json\n$lock",
            "$h  math/renderer.wasm\n$lock",
        ).forEach { raw -> assertIllegalArgument { LocalRendererAssetManifest.parse(raw) } }
    }

    @Test
    fun rendererAssetMetadataLockRejectsMalformedDuplicateAndEscapingPaths() {
        val h = "a".repeat(64)
        listOf(
            "math/math.js|missing-fields",
            "math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h\nmath/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|${"b".repeat(64)}",
            "../math.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "math/%2e%2e/secret.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "fastmd-renderers/math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "math/math.js |FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "math/config.json|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "math/renderer.wasm|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
        ).forEach { raw -> assertIllegalArgument { LocalRendererAssetMetadataLock.parse(raw) } }
    }

    @Test
    fun rendererAssetMetadataLockRejectsMissingFieldsAndManifestFiles() {
        val h = "a".repeat(64)
        listOf(
            "math/math.js||test-fixture|Test-only local fixture|$h",
            "math/math.js| FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "math/math.js|FastMD offline fixture|test-fixture|Apache-2.0|extra|$h",
            "renderer-assets.sha256|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "renderer-assets.lock|FastMD offline fixture|test-fixture|Test-only local fixture|$h",
            "math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|${"A".repeat(64)}",
            "math/math.js|FastMD offline fixture\nhttps://cdn.example/math.js|test-fixture|Test-only local fixture|$h",
            "math/math.js|FastMD offline fixture|https://cdn.example/math.js|Test-only local fixture|$h",
            "math/math.js|FastMD offline fixture|test-fixture|See https%3A%2F%2Fcdn.example%2Fmath.js|$h",
            "math/math.js|FastMD offline fixture|test-fixture|See https%253A%252F%252Fcdn.example%252Fmath.js|$h",
            "math/math.js|FastMD offline fixture|test-fixture|See https&#58;//cdn.example/math.js|$h",
            "math/math.js|FastMD offline fixture|test-fixture|See \\u0068\\u0074\\u0074\\u0070\\u0073\\u003a//cdn.example/math.js|$h",
            "math/math.js|FastMD offline fixture|test-fixture|See //cdn.example/math.js|$h",
            "math/math.js|FastMD offline fixture|test-fixture|javascript:alert(1)|$h",
        ).forEach { raw -> assertIllegalArgument { LocalRendererAssetMetadataLock.parse(raw) } }
    }

    @Test
    fun rendererAssetMetadataLockRejectsMissingUnlistedAndMismatchedManifestHashes() {
        val h1 = "a".repeat(64)
        val h2 = "b".repeat(64)
        val manifest = LocalRendererAssetManifest.parse("$h1  math/math.js\n$h2  math/math.css\n${"c".repeat(64)}  renderer-assets.lock")
        listOf(
            "math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h1",
            "math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|$h1\nmath/math.css|FastMD offline fixture|test-fixture|Test-only local fixture|$h2\nmath/extra.js|FastMD offline fixture|test-fixture|Test-only local fixture|${"d".repeat(64)}",
            "math/math.js|FastMD offline fixture|test-fixture|Test-only local fixture|${"f".repeat(64)}\nmath/math.css|FastMD offline fixture|test-fixture|Test-only local fixture|$h2",
        ).forEach { lock ->
            assertIllegalArgument { LocalRendererAssetMetadataLock.parse(lock).verifyMatchesManifest(manifest) }
        }
    }

    @Test
    fun rendererAssetManifestRejectsMissingUnlistedAndMismatchedPackagedHashes() {
        val h1 = "a".repeat(64)
        val h2 = "b".repeat(64)
        val manifest = LocalRendererAssetManifest.parse("$h1  math/math.js\n$h2  renderer-assets.lock")
        listOf(
            mapOf("renderer-assets.lock" to h2),
            mapOf("math/math.js" to h1, "math/extra.js" to "c".repeat(64), "renderer-assets.lock" to h2),
            mapOf("math/math.js" to "f".repeat(64), "renderer-assets.lock" to h2),
            mapOf("math/math.js" to h1, "renderer-assets.lock" to h2, "renderer-assets.sha256" to "c".repeat(64)),
        ).forEach { hashes -> assertIllegalArgument { manifest.verifyPackagedAssetHashes(hashes) } }
    }

    @Test
    fun localRendererPackageVerifierRejectsUnsupportedPackagedAssetTypes() {
        val jsonBytes = """{"remote":"https://cdn.example/math.js"}""".encodeToByteArray()
        val lock = "math/config.json|FastMD offline fixture|test-fixture|Test-only local fixture|${jsonBytes.sha256Hex()}"
        val manifest = "${jsonBytes.sha256Hex()}  math/config.json\n${lock.encodeToByteArray().sha256Hex()}  renderer-assets.lock"
        assertIllegalArgument {
            LocalRendererAssetPackageVerifier.verifyOfflinePackage(
                manifest,
                lock,
                mapOf("math/config.json" to jsonBytes, "renderer-assets.lock" to lock.encodeToByteArray()),
            )
        }
    }

    @Test
    fun rendererSurfaceCannotOptOutOfRequestAndNavigationBlocking() {
        val asset = LocalRendererAsset(
            RichRendererAssetKind.JavaScript,
            LocalRendererAssetPath("fastmd-renderers/mermaid/mermaid-lite.js"),
            "b".repeat(64),
        )
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(asset), networkRequestsBlocked = false) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(asset), externalNavigationBlocked = false) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(asset), javascriptUrlsBlocked = false) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(asset), dataUrlsBlocked = false) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(asset), iframesBlocked = false) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(asset), remoteSubresourcesBlocked = false) }
    }

    @Test
    fun rendererSurfaceRejectsDuplicateVendoredAssetPaths() {
        val script = LocalRendererAsset(
            RichRendererAssetKind.JavaScript,
            LocalRendererAssetPath("fastmd-renderers/mermaid/renderer.js"),
            "c".repeat(64),
        )
        val css = LocalRendererAsset(
            RichRendererAssetKind.StyleSheet,
            LocalRendererAssetPath("fastmd-renderers/mermaid/renderer.css"),
            "d".repeat(64),
        )
        val policy = RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(script, css))
        assertTrue("Distinct vendored renderer assets should be accepted.", policy.usesVendoredAssets)
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(script, script.copy())) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(script, script.copy(sha256 = "e".repeat(64)))) }
        assertIllegalArgument { RichRendererAssetPolicy(RichRendererSurface.Mermaid, listOf(script, script.copy(kind = RichRendererAssetKind.StyleSheet))) }
    }

    @Test
    fun requestPolicyAllowsOnlyBundledRendererAssets() {
        listOf(
            "file:///android_asset/fastmd-renderers/math/math.js" to RichRendererRequestKind.InitialDocument,
            "file:///android_asset/fastmd-renderers/math/math.css" to RichRendererRequestKind.RendererAsset,
            "file:///android_asset/fastmd-renderers/math/fonts/math.woff2" to RichRendererRequestKind.Subresource,
            "file:///android_asset/fastmd-renderers/math/renderer.mjs" to RichRendererRequestKind.RendererAsset,
        ).forEach { (url, kind) -> assertAllowed(url, kind) }

        listOf(
            "file:///android_asset/fastmd-renderers/",
            "file:///android_asset/fastmd-renderers/../secret.js",
            "file:///android_asset/fastmd-renderers/%2e%2e/secret.js",
            "file:///android_asset/fastmd-renderers/math/%2f/secret.js",
            "file:///android_asset/fastmd-renderers/math%2fsecret.js",
            "file:///android_asset/fastmd-renderers/math\\secret.js",
            "file:///android_asset/fastmd-renderers/math/math.js?remote=https://cdn.example/math.js",
            "file:///android_asset/fastmd-renderers/math/math.js#https://cdn.example/math.js",
            "file:///android_asset/fastmd-renderers/math/math.js\nhttps://cdn.example/math.js",
            "file:///android_asset/fastmd-renderers/math/https://cdn.example/math.js",
            "file:///android_asset/fastmd-renderers/renderer-assets.sha256",
            "file:///android_asset/fastmd-renderers/renderer-assets.lock",
            "file:///android_asset/fastmd-renderers/math/config.json",
            "file:///android_asset/fastmd-renderers/math/renderer",
            "file:///android_asset/fastmd-renderers/math/.secret",
            "file:///android_asset/fastmd-renderers/math/renderer.",
            "file:///android_asset/public/image.png",
        ).forEach { url ->
            assertBlocked(url, RichRendererRequestKind.RendererAsset, RichRendererRequestBlockReason.NonRendererFile)
        }
    }

    @Test
    fun requestPolicyBlocksRemoteAndDangerousRendererRequests() {
        listOf(
            Triple("https://cdn.example/mermaid.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.NetworkRequest),
            Triple("http://example.com/math.css", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.NetworkRequest),
            Triple("//example.com/math.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.NetworkRequest),
            Triple("javascript:alert(1)", RichRendererRequestKind.Navigation, RichRendererRequestBlockReason.JavascriptUrl),
            Triple("JAVASCRIPT:alert(1)", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.JavascriptUrl),
            Triple("data:text/html;base64,PGgxPkJhZDwvaDE+", RichRendererRequestKind.InitialDocument, RichRendererRequestBlockReason.DataUrl),
            Triple("blob:https://cdn.example/renderer-fragment", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.BlobUrl),
            Triple("filesystem:https://cdn.example/temporary/renderer.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.FileSystemUrl),
            Triple("content://com.fastmd.mobile/private.js", RichRendererRequestKind.RendererAsset, RichRendererRequestBlockReason.ContentUri),
        ).forEach { (url, kind, reason) -> assertBlocked(url, kind, reason) }
    }

    @Test
    fun requestPolicyClassifiesPercentEncodedDangerousRendererRequests() {
        listOf(
            Triple("https%3A%2F%2Fcdn.example%2Fmermaid.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.NetworkRequest),
            Triple("JaVaScRiPt%3Aalert(1)", RichRendererRequestKind.Navigation, RichRendererRequestBlockReason.JavascriptUrl),
            Triple("data%3Atext/html;base64,PGgxPkJhZDwvaDE%2B", RichRendererRequestKind.InitialDocument, RichRendererRequestBlockReason.DataUrl),
            Triple("blob%3Ahttps%3A%2F%2Fcdn.example%2Frenderer-fragment", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.BlobUrl),
            Triple("filesystem%3Ahttps%3A%2F%2Fcdn.example%2Ftemporary%2Frenderer.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.FileSystemUrl),
            Triple("content%3A%2F%2Fcom.fastmd.mobile%2Fprivate.js", RichRendererRequestKind.RendererAsset, RichRendererRequestBlockReason.ContentUri),
            Triple("file%3A%2F%2F%2Fandroid_asset%2Ffastmd-renderers%2Fmath%2Fmath.js", RichRendererRequestKind.RendererAsset, RichRendererRequestBlockReason.NonRendererFile),
            Triple("file:///android_asset/fastmd-renderers/math/%2e%2e/secret.js", RichRendererRequestKind.RendererAsset, RichRendererRequestBlockReason.NonRendererFile),
            Triple("https%253A%252F%252Fcdn.example%252Fmermaid.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.NetworkRequest),
            Triple("javascript%253Aalert(1)", RichRendererRequestKind.InitialDocument, RichRendererRequestBlockReason.JavascriptUrl),
            Triple("data%253Atext/html;base64,PGgxPkJhZDwvaDE%252B", RichRendererRequestKind.InitialDocument, RichRendererRequestBlockReason.DataUrl),
            Triple("blob%253Ahttps%253A%252F%252Fcdn.example%252Frenderer-fragment", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.BlobUrl),
            Triple("filesystem%253Ahttps%253A%252F%252Fcdn.example%252Ftemporary%252Frenderer.js", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.FileSystemUrl),
            Triple("content%253A%252F%252Fcom.fastmd.mobile%252Fprivate.js", RichRendererRequestKind.RendererAsset, RichRendererRequestBlockReason.ContentUri),
        ).forEach { (url, kind, reason) -> assertBlocked(url, kind, reason) }
    }

    @Test
    fun requestPolicyBlocksExternalNavigationAndIframes() {
        listOf(
            Triple("file:///android_asset/fastmd-renderers/math/math.js", RichRendererRequestKind.Navigation, RichRendererRequestBlockReason.ExternalNavigation),
            Triple("fastmd://unexpected", RichRendererRequestKind.Navigation, RichRendererRequestBlockReason.ExternalNavigation),
            Triple("file:///android_asset/fastmd-renderers/math/frame.html", RichRendererRequestKind.Iframe, RichRendererRequestBlockReason.Iframe),
            Triple("mailto:security@example.com", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.UnknownScheme),
            Triple("   ", RichRendererRequestKind.Subresource, RichRendererRequestBlockReason.BlankUrl),
        ).forEach { (url, kind, reason) -> assertBlocked(url, kind, reason) }
    }

    private fun assertIllegalArgument(block: () -> Unit) {
        try {
            block()
        } catch (_: IllegalArgumentException) {
            return
        }
        throw AssertionError("Expected IllegalArgumentException.")
    }

    private fun assertAllowed(rawUrl: String, kind: RichRendererRequestKind) {
        val decision = RichRendererRequestPolicy.decide(rawUrl, kind)
        assertTrue("Expected renderer request to be allowed: $rawUrl", decision.allowed)
        assertNull("Allowed renderer request should not carry a block reason.", decision.blockReason)
    }

    private fun assertBlocked(rawUrl: String, kind: RichRendererRequestKind, expectedReason: RichRendererRequestBlockReason) {
        val decision = RichRendererRequestPolicy.decide(rawUrl, kind)
        assertFalse("Expected renderer request to be blocked: $rawUrl", decision.allowed)
        assertSame(expectedReason, decision.blockReason)
    }

    private fun assertOfflinePackageRejectsAsset(path: String, assetText: String) {
        val bytes = assetText.encodeToByteArray()
        val lock = "$path|FastMD offline fixture|test-fixture|Test-only local fixture|${bytes.sha256Hex()}"
        val manifest = "${bytes.sha256Hex()}  $path\n${lock.encodeToByteArray().sha256Hex()}  renderer-assets.lock"
        assertIllegalArgument {
            LocalRendererAssetPackageVerifier.verifyOfflinePackage(
                manifest,
                lock,
                mapOf(path to bytes, "renderer-assets.lock" to lock.encodeToByteArray()),
            )
        }
    }

    private fun ByteArray.sha256Hex(): String =
        MessageDigest.getInstance("SHA-256")
            .digest(this)
            .joinToString(separator = "") { byte -> (byte.toInt() and 0xff).toString(radix = 16).padStart(2, '0') }
}
