package com.fastmd.mobile.feature.reader

import android.webkit.WebView
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.fastmd.mobile.core.diagram.DiagramFenceCodec
import com.fastmd.mobile.core.performance.LocalAndroidPerformanceProfile
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.render.DiagramBridgeAction
import com.fastmd.mobile.core.render.DiagramBridgeSession
import com.fastmd.mobile.core.render.DiagramDualViewMode
import com.fastmd.mobile.core.render.DiagramOfflineShellPolicy
import com.fastmd.mobile.core.render.DiagramWebViewBridgeObject
import com.fastmd.mobile.core.render.DiagramWebViewClient
import com.fastmd.mobile.core.render.DiagramWebViewConfigurator
import com.fastmd.mobile.core.render.MarkdownBlockId
import com.fastmd.mobile.core.render.MarkdownRenderBlock
import com.fastmd.mobile.core.theme.LocalFastMdSemanticColors

@Composable
internal fun DiagramBlockCard(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    isEditable: Boolean = false,
    onEditBlock: ((MarkdownBlockId) -> Unit)? = null,
) {
    val clipboardManager = LocalClipboardManager.current
    val semanticColors = LocalFastMdSemanticColors.current
    val performanceProfile = LocalAndroidPerformanceProfile.current
    val language = block.diagramLanguage ?: "mermaid"
    val split = remember(block.plainText) { DiagramFenceCodec.splitFrontmatter(block.plainText) }
    var session by remember(block.id, block.plainText) { mutableStateOf(DiagramBridgeSession()) }
    var showPreview by remember(block.id, performanceProfile) {
        mutableStateOf(!performanceProfile.preferPlainFallbackForHeavyRichBlocks)
    }

    val titlePrefix = if (language == "mallard") "Mallard diagram" else "Mermaid diagram"
    val titleSuffix = when {
        isEditable && split.hasMallardMetadata -> " · Double-tap to edit"
        isEditable -> " · Double-tap to edit"
        split.hasMallardMetadata -> " · Read-only"
        else -> " · Read-only"
    }
    val label = "$titlePrefix$titleSuffix"

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .testTag("reader-diagram-card-${block.id.value}")
            .pointerInput(block.id, isEditable, onEditBlock) {
                if (isEditable && onEditBlock != null) {
                    detectTapGestures(onDoubleTap = { onEditBlock(block.id) })
                }
            },
        tonalElevation = 2.dp,
        shape = MaterialTheme.shapes.small,
        color = semanticColors.codeBackground,
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(onClick = { showPreview = !showPreview }) {
                    Text(text = if (showPreview) "Source" else "Preview")
                }
                if (isEditable && onEditBlock != null) {
                    OutlinedButton(
                        modifier = Modifier.testTag("reader-diagram-edit-${block.id.value}"),
                        onClick = { onEditBlock(block.id) },
                    ) {
                        Text(text = "Edit")
                    }
                }
                OutlinedButton(
                    onClick = {
                        session = session.apply(DiagramBridgeAction.DualViewToggle())
                        showPreview = true
                    },
                ) {
                    Text(text = if (session.dualViewMode == DiagramDualViewMode.Graph) "Matrix" else "Graph")
                }
                OutlinedButton(onClick = { clipboardManager.setText(AnnotatedString(block.plainText)) }) {
                    Text(text = "Copy")
                }
            }
            if (showPreview) {
                val html = remember(block.plainText, language, session) {
                    DiagramOfflineShellPolicy.renderOfflineDiagramHtml(
                        source = block.plainText,
                        language = language,
                        session = session,
                    )
                }
                AndroidView(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 140.dp, max = 280.dp),
                    factory = { context ->
                        WebView(context).apply {
                            val client = DiagramWebViewClient(
                                assetOpener = DiagramWebViewConfigurator.androidAssetOpener(context),
                                onBlockedRequest = { _, _ ->
                                    session = session.recordBlockedRequest()
                                },
                            )
                            val bridgeObject = DiagramWebViewBridgeObject { json ->
                                val (nextSession, status) = session.dispatchBridgeJson(json)
                                session = nextSession
                                status
                            }
                            DiagramWebViewConfigurator.configure(this, client, bridgeObject)
                        }
                    },
                    update = { webView ->
                        webView.loadDataWithBaseURL(
                            DiagramOfflineShellPolicy.BASE_URL,
                            html,
                            "text/html",
                            "utf-8",
                            null,
                        )
                    },
                )
            } else {
                val palette = rememberAnnotatedPalette()
                Box(modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    Text(
                        text = toAnnotatedString(
                            plainText = block.plainText,
                            inlineSpans = emptyList(),
                            palette = palette,
                            searchHighlight = searchHighlight,
                        ),
                        style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, code = true),
                        fontFamily = FontFamily.Monospace,
                    )
                }
            }
        }
    }
}
