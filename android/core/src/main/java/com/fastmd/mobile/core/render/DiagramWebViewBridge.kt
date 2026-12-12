package com.fastmd.mobile.core.render

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import com.fastmd.mobile.core.diagram.DiagramFenceCodec
import com.fastmd.mobile.core.wire.JsonCodec
import com.fastmd.mobile.core.wire.JsonParseException
import com.fastmd.mobile.core.wire.JsonValue
import com.fastmd.mobile.core.wire.WireFormatCodec
import com.fastmd.mobile.core.wire.WireKind
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.util.Locale

enum class DiagramDualViewMode(val wireValue: String) {
    Graph("graph"),
    Matrix("matrix");

    companion object {
        fun fromWire(value: String): DiagramDualViewMode? =
            entries.firstOrNull { it.wireValue == value }
    }
}

sealed interface DiagramBridgeAction {
    data class PinchZoom(val scale: Double) : DiagramBridgeAction
    data class TreeFold(val nodeId: String, val collapsed: Boolean? = null) : DiagramBridgeAction
    data class DualViewToggle(val mode: DiagramDualViewMode? = null) : DiagramBridgeAction
}

enum class DiagramBridgeDispatchStatus {
    Handled,
    RejectedReadOnly,
    RejectedInvalidWire,
}

data class DiagramBridgeSession(
    val isReadOnly: Boolean = true,
    val zoomScale: Double = 1.0,
    val collapsedNodeIds: List<String> = emptyList(),
    val dualViewMode: DiagramDualViewMode = DiagramDualViewMode.Graph,
    val blockedRequestCount: Int = 0,
    val networkRequestCount: Int = 0,
) {
    fun apply(action: DiagramBridgeAction): DiagramBridgeSession =
        when (action) {
            is DiagramBridgeAction.PinchZoom ->
                if (action.scale.isFinite()) {
                    copy(zoomScale = action.scale.coerceIn(MIN_ZOOM_SCALE, MAX_ZOOM_SCALE))
                } else {
                    this
                }
            is DiagramBridgeAction.TreeFold -> {
                val id = action.nodeId.trim()
                if (id.isEmpty()) {
                    this
                } else {
                    val next = collapsedNodeIds.toMutableSet()
                    val collapse = action.collapsed ?: !next.contains(id)
                    if (collapse) next.add(id) else next.remove(id)
                    copy(collapsedNodeIds = next.sorted())
                }
            }
            is DiagramBridgeAction.DualViewToggle ->
                copy(
                    dualViewMode = action.mode ?: if (dualViewMode == DiagramDualViewMode.Graph) {
                        DiagramDualViewMode.Matrix
                    } else {
                        DiagramDualViewMode.Graph
                    },
                )
        }

    fun recordBlockedRequest(): DiagramBridgeSession =
        copy(blockedRequestCount = blockedRequestCount + 1)

    fun canDispatchBridgeMessage(message: JsonValue.ObjectValue): DiagramBridgeDispatchStatus {
        if (!WireFormatCodec.validate(WireKind.BridgeMessage, message).ok) {
            return DiagramBridgeDispatchStatus.RejectedInvalidWire
        }
        val kind = (message.entries["kind"] as? JsonValue.StringValue)?.value.orEmpty()
        val type = (message.entries["type"] as? JsonValue.StringValue)?.value.orEmpty()
        if (isReadOnly && ((kind == "request" && type == "saveDocument") || (kind == "event" && type == "sourcePatch"))) {
            return DiagramBridgeDispatchStatus.RejectedReadOnly
        }
        return DiagramBridgeDispatchStatus.Handled
    }

    fun dispatchBridgeJson(rawJson: String): Pair<DiagramBridgeSession, DiagramBridgeDispatchStatus> {
        val parsed = try {
            JsonCodec.parse(rawJson)
        } catch (_: JsonParseException) {
            return this to DiagramBridgeDispatchStatus.RejectedInvalidWire
        }
        val obj = parsed as? JsonValue.ObjectValue
            ?: return this to DiagramBridgeDispatchStatus.RejectedInvalidWire
        val status = canDispatchBridgeMessage(obj)
        if (status != DiagramBridgeDispatchStatus.Handled) {
            return this to status
        }
        val type = (obj.entries["type"] as? JsonValue.StringValue)?.value
        val payload = obj.entries["payload"] as? JsonValue.ObjectValue
        if (type == "diagramAction" && payload != null) {
            val actionName = (payload.entries["action"] as? JsonValue.StringValue)?.value
            val updated = when (actionName) {
                "pinchZoom" -> {
                    val scale = (payload.entries["scale"] as? JsonValue.NumberValue)?.doubleValue
                    if (scale != null) apply(DiagramBridgeAction.PinchZoom(scale)) else this
                }
                "treeFold" -> {
                    val nodeId = (payload.entries["nodeId"] as? JsonValue.StringValue)?.value
                    val collapsed = (payload.entries["collapsed"] as? JsonValue.BooleanValue)?.value
                    if (nodeId != null) apply(DiagramBridgeAction.TreeFold(nodeId, collapsed)) else this
                }
                "dualViewToggle" -> {
                    val modeRaw = (payload.entries["mode"] as? JsonValue.StringValue)?.value
                    val mode = modeRaw?.let(DiagramDualViewMode::fromWire)
                    apply(DiagramBridgeAction.DualViewToggle(mode))
                }
                else -> this
            }
            return updated to DiagramBridgeDispatchStatus.Handled
        }
        return this to DiagramBridgeDispatchStatus.Handled
    }

    companion object {
        const val MIN_ZOOM_SCALE = 0.5
        const val MAX_ZOOM_SCALE = 4.0
    }
}

object DiagramOfflineShellPolicy {
    const val HOST_KIND = "android-webview"
    const val INTERFACE_NAME = "FastMDBridge"
    const val LOCAL_SCHEME = "fastmd-local"
    const val BASE_URL = "file:///android_asset/fastmd-renderers/diagram-shell.html"
    const val ASSET_PREFIX = "file:///android_asset/"
    const val OFFLINE_CSP =
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob: fastmd-local:; media-src 'self' data: blob: fastmd-local:; " +
            "font-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

    fun allowsRequest(rawUrl: String?, kind: RichRendererRequestKind): RichRendererRequestDecision =
        RichRendererRequestPolicy.decide(rawUrl, kind)

    fun renderOfflineDiagramHtml(
        source: String,
        language: String,
        session: DiagramBridgeSession = DiagramBridgeSession(),
    ): String {
        val body = DiagramFenceCodec.splitFrontmatter(source).bodySource
        val lines = body.lines().map { it.trimEnd() }.filter { it.isNotBlank() }
        val escapedLang = escapeHtml(language.ifBlank { "mermaid" })
        val contentHtml = when (session.dualViewMode) {
            DiagramDualViewMode.Matrix -> renderMatrixTableHtml(lines, session.collapsedNodeIds)
            DiagramDualViewMode.Graph -> renderMonochromeSvgHtml(lines, session.collapsedNodeIds)
        }
        val escapedCsp = escapeAttr(OFFLINE_CSP)
        return buildString {
            append("<!doctype html><html lang=\"en\"><head>")
            append("<meta charset=\"utf-8\">")
            append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0, maximum-scale=4.0, user-scalable=yes\">")
            append("<meta http-equiv=\"Content-Security-Policy\" content=\"").append(escapedCsp).append("\">")
            append("<title>FastMD ").append(escapedLang).append(" diagram</title>")
            append("<style>")
            append("body{margin:0;padding:12px;background:#ffffff;color:#000000;font-family:monospace;font-size:12px;}")
            append("table{border-collapse:collapse;width:100%;}th,td{border:1px solid #000000;padding:4px 6px;text-align:left;}")
            append("th{background:#f2f2f2;}")
            append("</style></head><body>")
            append("<main id=\"diagram-root\" data-readonly=\"true\" data-lang=\"").append(escapedLang)
            append("\" data-view=\"").append(session.dualViewMode.wireValue).append("\">")
            append(contentHtml)
            append("</main></body></html>")
        }
    }

    private fun renderMonochromeSvgHtml(lines: List<String>, collapsedIds: List<String>): String {
        val visible = lines.filterNot { line -> collapsedIds.any { id -> line.contains(id) } }.take(24)
        val height = (visible.size.coerceAtLeast(1) * 26) + 24
        return buildString {
            append("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"100%\" viewBox=\"0 0 560 ")
            append(height).append("\" role=\"img\" aria-label=\"Offline monochrome diagram\">")
            append("<rect x=\"0\" y=\"0\" width=\"560\" height=\"").append(height)
            append("\" fill=\"#ffffff\" stroke=\"#000000\" stroke-width=\"1\"/>")
            visible.forEachIndexed { idx, line ->
                val y = 14 + idx * 26
                append("<rect x=\"12\" y=\"").append(y).append("\" width=\"536\" height=\"20\" fill=\"#f5f5f5\" stroke=\"#000000\" stroke-width=\"1\"/>")
                append("<text x=\"18\" y=\"").append(y + 14).append("\" fill=\"#000000\" font-family=\"monospace\" font-size=\"11\">")
                append(escapeHtml(line.take(72)))
                append("</text>")
            }
            append("</svg>")
        }
    }

    private fun renderMatrixTableHtml(lines: List<String>, collapsedIds: List<String>): String {
        val visible = lines.filterNot { line -> collapsedIds.any { id -> line.contains(id) } }.take(32)
        return buildString {
            append("<table><thead><tr><th>#</th><th>Statement</th></tr></thead><tbody>")
            visible.forEachIndexed { idx, line ->
                append("<tr><td>").append(idx + 1).append("</td><td>")
                append(escapeHtml(line))
                append("</td></tr>")
            }
            append("</tbody></table>")
        }
    }

    private fun escapeAttr(text: String): String =
        text.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")

    private fun escapeHtml(text: String): String =
        escapeAttr(text).replace("'", "&#39;")
}

class DiagramWebViewBridgeObject(
    private val onMessage: (String) -> DiagramBridgeDispatchStatus,
) {
    @JavascriptInterface
    fun postMessage(json: String) {
        onMessage(json)
    }
}

class DiagramWebViewClient(
    private val assetOpener: (String) -> InputStream? = { null },
    private val onBlockedRequest: (String, RichRendererRequestBlockReason) -> Unit = { _, _ -> },
) : WebViewClient() {
    fun evaluateRequest(
        url: String?,
        isForMainFrame: Boolean,
        requestHeaders: Map<String, String> = emptyMap(),
    ): RichRendererRequestDecision {
        val isIframe = requestHeaders.entries.any { (k, v) ->
            k.equals("Sec-Fetch-Dest", ignoreCase = true) && v.equals("iframe", ignoreCase = true)
        }
        val kind = when {
            isIframe -> RichRendererRequestKind.Iframe
            isForMainFrame -> RichRendererRequestKind.InitialDocument
            else -> RichRendererRequestKind.RendererAsset
        }
        val decision = RichRendererRequestPolicy.decide(url, kind)
        if (!decision.allowed && decision.blockReason != null) {
            onBlockedRequest(url.orEmpty(), decision.blockReason)
        }
        return decision
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val url = request?.url?.toString()
        val decision = RichRendererRequestPolicy.decide(url, RichRendererRequestKind.Navigation)
        if (!decision.allowed && decision.blockReason != null) {
            onBlockedRequest(url.orEmpty(), decision.blockReason)
        }
        return true
    }

    @Deprecated("Deprecated in Java")
    override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
        val decision = RichRendererRequestPolicy.decide(url, RichRendererRequestKind.Navigation)
        if (!decision.allowed && decision.blockReason != null) {
            onBlockedRequest(url.orEmpty(), decision.blockReason)
        }
        return true
    }

    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?,
    ): WebResourceResponse {
        val rawUrl = request?.url?.toString()
        val decision = evaluateRequest(
            url = rawUrl,
            isForMainFrame = request?.isForMainFrame ?: false,
            requestHeaders = request?.requestHeaders.orEmpty(),
        )
        if (!decision.allowed) {
            return blockedResponse()
        }
        val assetPath = rawUrl.orEmpty().removePrefix(DiagramOfflineShellPolicy.ASSET_PREFIX)
        val stream = try {
            assetOpener(assetPath)
        } catch (_: Exception) {
            null
        } ?: return WebResourceResponse(
            "text/plain",
            "utf-8",
            404,
            "Not Found",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0)),
        )
        return WebResourceResponse(mimeTypeFor(assetPath), "utf-8", stream)
    }

    private fun blockedResponse(): WebResourceResponse =
        WebResourceResponse(
            "text/plain",
            "utf-8",
            403,
            "Blocked",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0)),
        )

    private fun mimeTypeFor(path: String): String =
        when (path.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "woff2" -> "font/woff2"
            else -> "application/octet-stream"
        }
}

object DiagramWebViewConfigurator {
    @SuppressLint("SetJavaScriptEnabled")
    fun configure(
        webView: WebView,
        client: DiagramWebViewClient,
        bridgeObject: DiagramWebViewBridgeObject,
    ) {
        webView.webViewClient = client
        webView.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            blockNetworkImage = true
            blockNetworkLoads = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
        }
        webView.addJavascriptInterface(bridgeObject, DiagramOfflineShellPolicy.INTERFACE_NAME)
    }

    fun androidAssetOpener(context: Context): (String) -> InputStream? = { path ->
        context.assets.open(path)
    }
}
