package com.fastmd.mobile

import androidx.compose.ui.graphics.Color
import com.fastmd.mobile.core.document.DocumentHandleId
import com.fastmd.mobile.core.document.DocumentOrigin
import com.fastmd.mobile.core.document.DocumentPermissionGrant
import com.fastmd.mobile.core.document.DocumentWriteCapability
import com.fastmd.mobile.core.document.MarkdownDocument
import com.fastmd.mobile.core.document.MarkdownEncoding
import com.fastmd.mobile.core.document.MarkdownFileMetadata
import com.fastmd.mobile.core.document.MarkdownLineEnding
import com.fastmd.mobile.core.document.MarkdownLoadResult
import com.fastmd.mobile.core.document.MobileDocumentHandle
import com.fastmd.mobile.core.document.MobilePlatform
import com.fastmd.mobile.core.document.PlatformDocumentReference
import com.fastmd.mobile.core.markdown.StructuredMarkdownParser
import com.fastmd.mobile.core.navigation.SafeCopyFilenamePolicy
import com.fastmd.mobile.core.navigation.SaveCopyTicketCheck
import com.fastmd.mobile.core.navigation.ScrollAnchor
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.document.SafSiblingResolutionResult
import com.fastmd.mobile.document.SafSiblingResolver
import com.fastmd.mobile.document.SafSourceIdentity
import com.fastmd.mobile.document.SafSourceVerificationResult
import com.fastmd.mobile.document.SafTreeDirectoryAdapter
import com.fastmd.mobile.document.SafTreeNode
import com.fastmd.mobile.session.FastMdReaderSessionViewModel
import com.fastmd.mobile.theme.fastMdColorSchemeFor
import com.fastmd.mobile.theme.fastMdSemanticColorsFor
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.Files

class MobileV2DeliverablesTest {
    @Test
    fun fastMdThemeHasStrictZeroChromaInBothLightAndDarkPolarities() {
        for (mode in ReaderThemeMode.entries) {
            val scheme = fastMdColorSchemeFor(mode)
            val schemeColors = mapOf(
                "primary" to scheme.primary,
                "onPrimary" to scheme.onPrimary,
                "primaryContainer" to scheme.primaryContainer,
                "onPrimaryContainer" to scheme.onPrimaryContainer,
                "secondary" to scheme.secondary,
                "onSecondary" to scheme.onSecondary,
                "secondaryContainer" to scheme.secondaryContainer,
                "onSecondaryContainer" to scheme.onSecondaryContainer,
                "tertiary" to scheme.tertiary,
                "onTertiary" to scheme.onTertiary,
                "tertiaryContainer" to scheme.tertiaryContainer,
                "onTertiaryContainer" to scheme.onTertiaryContainer,
                "background" to scheme.background,
                "onBackground" to scheme.onBackground,
                "surface" to scheme.surface,
                "onSurface" to scheme.onSurface,
                "surfaceVariant" to scheme.surfaceVariant,
                "onSurfaceVariant" to scheme.onSurfaceVariant,
                "surfaceTint" to scheme.surfaceTint,
                "inverseSurface" to scheme.inverseSurface,
                "inverseOnSurface" to scheme.inverseOnSurface,
                "inversePrimary" to scheme.inversePrimary,
                "outline" to scheme.outline,
                "outlineVariant" to scheme.outlineVariant,
                "scrim" to scheme.scrim,
                "error" to scheme.error,
                "onError" to scheme.onError,
                "errorContainer" to scheme.errorContainer,
                "onErrorContainer" to scheme.onErrorContainer,
            )
            schemeColors.forEach { (slot, color) ->
                assertZeroChroma("$mode.ColorScheme.$slot", color)
            }

            val semantic = fastMdSemanticColorsFor(mode)
            val semanticColors = mapOf(
                "background" to semantic.background,
                "foreground" to semantic.foreground,
                "muted" to semantic.muted,
                "border" to semantic.border,
                "codeBackground" to semantic.codeBackground,
                "quoteBorder" to semantic.quoteBorder,
                "link" to semantic.link,
                "danger" to semantic.danger,
                "success" to semantic.success,
            )
            semanticColors.forEach { (slot, color) ->
                assertZeroChroma("$mode.SemanticColors.$slot", color)
            }
        }
    }

    @Test
    fun safSiblingIdentityVerificationRequiresContentDigestNotFilenameAlone() {
        val authority = "com.android.externalstorage.documents"
        val sourceBytes = "# Root Doc\n\nSee [child](sub/child.md)".toByteArray(StandardCharsets.UTF_8)
        val decoyBytes = "# Different file with same name".toByteArray(StandardCharsets.UTF_8)
        val childBytes = "# Child Doc\n\nBack [root](../note.md)".toByteArray(StandardCharsets.UTF_8)

        val root = SafTreeNode("content://$authority/tree/root", authority, "root", "", isDirectory = true)
        val subDir = SafTreeNode("content://$authority/tree/root/document/sub", authority, "sub", "sub", isDirectory = true)
        val wrongDir = SafTreeNode("content://$authority/tree/root/document/wrong", authority, "wrong", "wrong", isDirectory = true)
        val realSource = SafTreeNode("content://$authority/tree/root/document/note", authority, "doc-real", "note.md", isDirectory = false, sizeBytes = sourceBytes.size.toLong())
        val decoySource = SafTreeNode("content://$authority/tree/root/document/decoy", authority, "doc-decoy", "note.md", isDirectory = false, sizeBytes = decoyBytes.size.toLong())
        val childNode = SafTreeNode("content://$authority/tree/root/document/child", authority, "doc-child", "child.md", isDirectory = false, sizeBytes = childBytes.size.toLong())
        val virtualNode = SafTreeNode("content://$authority/tree/root/document/virt", authority, "doc-virt", "virt.md", isDirectory = false, isVirtual = true, sizeBytes = 10L)

        val identity = SafSourceIdentity(
            uri = "content://$authority/document/single-note",
            authority = authority,
            documentId = null,
            displayName = "note.md",
            sizeBytes = sourceBytes.size.toLong(),
            contentSha256 = SafeCopyFilenamePolicy.sha256Hex(sourceBytes),
        )

        // Decoy-only folder with matching filename MUST be rejected
        val decoyAdapter = FakeSafAdapter(
            children = mapOf("root" to listOf(decoySource)),
            contents = mapOf("doc-decoy" to decoyBytes),
        )
        val decoyCheck = SafSiblingResolver.verifySourceInTree(root.uri, root, identity, decoyAdapter)
        assertTrue(decoyCheck is SafSourceVerificationResult.Rejected)

        // Mixed folder with both decoy and real file verifies ONLY the digest-matched file
        val validAdapter = FakeSafAdapter(
            children = mapOf(
                "root" to listOf(realSource, subDir, wrongDir, virtualNode),
                "sub" to listOf(childNode),
                "wrong" to listOf(decoySource),
            ),
            contents = mapOf(
                "doc-real" to sourceBytes,
                "doc-decoy" to decoyBytes,
                "doc-child" to childBytes,
            ),
        )
        val verified = SafSiblingResolver.verifySourceInTree(root.uri, root, identity, validAdapter)
        assertTrue(verified is SafSourceVerificationResult.Verified)
        val grant = (verified as SafSourceVerificationResult.Verified).grant
        assertEquals(listOf("note.md"), grant.sourceBreadcrumbs)

        // Valid relative traversal succeeds
        val resolvedChild = SafSiblingResolver.resolveRelativeMarkdown(
            grant = grant,
            currentBreadcrumbs = listOf("note.md"),
            relativeParts = listOf("sub", "child.md"),
            adapter = validAdapter,
        )
        assertTrue(resolvedChild is SafSiblingResolutionResult.Resolved)
        assertEquals(childNode, (resolvedChild as SafSiblingResolutionResult.Resolved).node)
        assertEquals(listOf("sub", "child.md"), resolvedChild.breadcrumbs)

        // Parent traversal back to note.md stays inside tree ceiling
        val resolvedParent = SafSiblingResolver.resolveRelativeMarkdown(
            grant = grant,
            currentBreadcrumbs = listOf("sub", "child.md"),
            relativeParts = listOf("..", "note.md"),
            adapter = validAdapter,
        )
        assertTrue(resolvedParent is SafSiblingResolutionResult.Resolved)
        assertEquals(realSource, (resolvedParent as SafSiblingResolutionResult.Resolved).node)

        // Escape past tree ceiling fails
        val escaped = SafSiblingResolver.resolveRelativeMarkdown(
            grant = grant,
            currentBreadcrumbs = listOf("note.md"),
            relativeParts = listOf("..", "secret.md"),
            adapter = validAdapter,
        )
        assertTrue(escaped is SafSiblingResolutionResult.Failed)

        // Virtual document rejected
        val virtualAttempt = SafSiblingResolver.resolveRelativeMarkdown(
            grant = grant,
            currentBreadcrumbs = listOf("note.md"),
            relativeParts = listOf("virt.md"),
            adapter = validAdapter,
        )
        assertTrue(virtualAttempt is SafSiblingResolutionResult.Failed)
    }

    @Test
    fun localFileSiblingResolverRejectsSymlinksAndParentEscapes() {
        val tempRoot = Files.createTempDirectory("fastmd-mobile-sibling-").toFile()
        val outside = Files.createTempDirectory("fastmd-mobile-outside-").toFile()
        try {
            val sub = File(tempRoot, "sub").apply { mkdirs() }
            val a = File(tempRoot, "a.md").apply { writeText("# A") }
            val b = File(sub, "b.md").apply { writeText("# B") }
            val secret = File(outside, "secret.md").apply { writeText("# Secret") }
            val link = File(tempRoot, "escape.md")
            Files.createSymbolicLink(link.toPath(), secret.toPath())

            assertEquals(b.canonicalFile, SafSiblingResolver.resolveLocalFileSibling(tempRoot, listOf("a.md"), listOf("sub", "b.md")))
            assertEquals(a.canonicalFile, SafSiblingResolver.resolveLocalFileSibling(tempRoot, listOf("sub", "b.md"), listOf("..", "a.md")))
            assertNull(SafSiblingResolver.resolveLocalFileSibling(tempRoot, listOf("a.md"), listOf("escape.md")))
            assertNull(SafSiblingResolver.resolveLocalFileSibling(tempRoot, listOf("a.md"), listOf("..", "secret.md")))
        } finally {
            tempRoot.deleteRecursively()
            outside.deleteRecursively()
        }
    }

    @Test
    fun viewModelPreservesReadOnlyScrollOffsetsForwardHistoryAndHandlesMemoryTrim() = runTest {
        val vm = FastMdReaderSessionViewModel()
        val docA = loadedDoc("a.md", "# A\n\nLine 1\n\nLine 2\n\nLine 3", writable = false)
        val docB = loadedDoc("b.md", "# B\n\nChild 1\n\nChild 2", writable = false)

        assertTrue(vm.openRootLoaded(docA, StructuredMarkdownParser.parse(docA.document.source)))
        assertTrue(vm.readerState.value is ReaderUiState.ReadOnly)
        vm.updateScrollAnchor(ScrollAnchor(blockIndex = 2, offsetPx = 140, blockId = "paragraph-2"))

        assertTrue(vm.openNestedLoaded(docB, StructuredMarkdownParser.parse(docB.document.source)))
        assertTrue(vm.readerState.value is ReaderUiState.ReadOnly)
        vm.updateScrollAnchor(ScrollAnchor(blockIndex = 1, offsetPx = 310, blockId = "paragraph-1"))
        assertTrue(vm.navStack.canGoBack)
        assertFalse(vm.navStack.canGoForward)

        // Back restores A as ReadOnly with exact scroll offset and preserves forward branch
        assertTrue(vm.navigateBack())
        val restoredA = vm.readerState.value as ReaderUiState.ReadOnly
        assertEquals("a.md", restoredA.ready.document.title)
        assertEquals(ScrollAnchor(blockIndex = 2, offsetPx = 140, blockId = "paragraph-2"), restoredA.ready.scrollAnchor)
        assertTrue(vm.navStack.canGoForward)

        // Low memory evicts cache while keeping nav entries & offsets; cold reload restores B at exact offset
        vm.onLowMemory()
        assertEquals(0, vm.snapshotCache.size)
        assertEquals(2, vm.navStack.entries.size)

        assertTrue(vm.navigateForward(coldReload = { docB }))
        val restoredB = vm.readerState.value as ReaderUiState.ReadOnly
        assertEquals("b.md", restoredB.ready.document.title)
        assertEquals(ScrollAnchor(blockIndex = 1, offsetPx = 310, blockId = "paragraph-1"), restoredB.ready.scrollAnchor)

        // Neutral saveCopy stages valid revision-bound HTML ticket
        val staged = vm.stageNeutralSaveCopy()
        assertTrue(staged is SaveCopyTicketCheck.Valid)
        val ticket = (staged as SaveCopyTicketCheck.Valid).ticket
        assertEquals("b.html", ticket.suggestedName)
        assertEquals("text/html", ticket.mediaType)
        assertNotNull(vm.pendingSaveCopyTicketId)
    }

    private fun assertZeroChroma(label: String, color: Color) {
        assertEquals("$label red must equal green (zero chroma)", color.red, color.green, 0.0001f)
        assertEquals("$label green must equal blue (zero chroma)", color.green, color.blue, 0.0001f)
    }

    private fun loadedDoc(name: String, source: String, writable: Boolean): MarkdownLoadResult.Loaded =
        MarkdownLoadResult.Loaded(
            document = MarkdownDocument(
                title = name,
                source = source,
                origin = DocumentOrigin.StorageAccessFramework,
                isWritable = writable,
            ),
            handle = MobileDocumentHandle(
                id = DocumentHandleId("content:$name"),
                platform = MobilePlatform.Android,
                reference = PlatformDocumentReference.androidContentUri("content://fastmd.test/$name", "fastmd.test"),
                displayName = name,
                permissionGrant = if (writable) DocumentPermissionGrant.PersistedReadWrite else DocumentPermissionGrant.PersistedRead,
            ),
            metadata = MarkdownFileMetadata(
                displayName = name,
                mimeType = "text/markdown",
                sizeBytes = source.toByteArray(StandardCharsets.UTF_8).size.toLong(),
                lastModifiedEpochMillis = null,
                encoding = MarkdownEncoding.Utf8,
                lineEnding = MarkdownLineEnding.Lf,
            ),
            writeCapability = if (writable) DocumentWriteCapability.Writable else DocumentWriteCapability.ReadOnly,
            origin = DocumentOrigin.StorageAccessFramework,
        )

    private class FakeSafAdapter(
        private val children: Map<String, List<SafTreeNode>>,
        private val contents: Map<String, ByteArray>,
    ) : SafTreeDirectoryAdapter {
        override fun listChildren(node: SafTreeNode): List<SafTreeNode> =
            children[node.documentId].orEmpty()

        override fun readBoundedBytes(node: SafTreeNode, maxBytes: Int): ByteArray? =
            contents[node.documentId]?.takeIf { it.size <= maxBytes }
    }
}
