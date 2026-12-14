package com.fastmd.mobile.core.navigation

import com.fastmd.mobile.core.link.LinkPolicy
import com.fastmd.mobile.core.link.LinkPolicyDecision
import com.fastmd.mobile.core.link.LinkTarget
import com.fastmd.mobile.core.markdown.StructuredMarkdownParser
import com.fastmd.mobile.core.wire.JsonCodec
import com.fastmd.mobile.core.wire.JsonValue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets

class AndroidDocumentNavStackTest {
    private fun doc(
        name: String,
        revision: String = "1",
        access: NavAccess = NavAccess.Read,
        grantRef: String? = null,
    ): NavDocument =
        NavDocument(
            documentKey = name,
            uri = "content://fastmd.test/$name.md",
            displayName = "$name.md",
            revision = revision,
            grantRef = grantRef,
            access = access,
        )

    @Test
    fun matchesCrossPlatformV1NavigationVectorsExactly() = runTest {
        val vectorsFile = locateVectorsFile()
        val parsed = JsonCodec.parse(vectorsFile.readText(StandardCharsets.UTF_8)) as JsonValue.ObjectValue
        assertEquals(1.0, (parsed.entries["version"] as JsonValue.NumberValue).doubleValue, 0.0)
        val steps = (parsed.entries["steps"] as JsonValue.ArrayValue).items

        var liveOffset = 0
        var conflict = false
        val stack = AndroidDocumentNavStack(
            guard = object : NavigationGuard {
                override fun isDirty(): Boolean = conflict
                override suspend fun prompt(): DirtyPromptDecision = DirtyPromptDecision.Save
                override suspend fun save(): Boolean = false
                override fun capture(): ScrollAnchor = ScrollAnchor(blockIndex = 0, offsetPx = liveOffset)
            },
        )

        for (rawStep in steps) {
            val step = (rawStep as JsonValue.ObjectValue).entries
            val intent = (step["intent"] as JsonValue.StringValue).value
            val targetName = (step["target"] as? JsonValue.StringValue)?.value
            val failure = (step["failure"] as? JsonValue.StringValue)?.value
            val scrollBefore = (step["scrollBefore"] as? JsonValue.NumberValue)?.doubleValue?.toInt()
            val scrollTo = (step["scrollTo"] as? JsonValue.NumberValue)?.doubleValue?.toInt()
            val expectedCursor = (step["cursor"] as JsonValue.NumberValue).doubleValue.toInt()
            val expectedKeys = (step["keys"] as JsonValue.ArrayValue).items.map {
                (it as JsonValue.StringValue).value
            }
            val expectedOffsets = (step["offsets"] as JsonValue.ArrayValue).items.map {
                (it as JsonValue.NumberValue).doubleValue.toInt()
            }

            if (scrollBefore != null) {
                liveOffset = scrollBefore
            }
            conflict = failure == "conflict"

            val loader: suspend () -> NavDocument = {
                if (failure == "denied") {
                    throw SecurityException("denied")
                }
                doc(targetName!!)
            }

            if (failure == "denied") {
                var threw = false
                try {
                    when (intent) {
                        "root" -> stack.openRoot(loader)
                        "nested" -> stack.navigateNested(loader)
                        else -> throw AssertionError("Unexpected denied intent: $intent")
                    }
                } catch (expected: SecurityException) {
                    threw = expected.message == "denied"
                }
                assertTrue("Expected denied exception for step $step", threw)
            } else {
                val ok = when (intent) {
                    "root" -> stack.openRoot(loader)
                    "nested" -> stack.navigateNested(loader)
                    "back" -> stack.goBack()
                    "forward" -> stack.goForward()
                    else -> throw AssertionError("Unknown intent: $intent")
                }
                assertEquals(failure == null, ok)
            }

            if (failure == null) {
                liveOffset = scrollTo ?: stack.current!!.anchor.offsetPx
            }
            assertEquals(expectedCursor, stack.cursor)
            assertEquals(expectedCursor > 0, stack.canGoBack)
            assertEquals(expectedCursor + 1 < expectedKeys.size, stack.canGoForward)
            assertEquals(expectedKeys, stack.entries.map { it.documentKey })
            assertEquals(
                expectedOffsets,
                stack.entries.mapIndexed { idx, entry ->
                    if (idx == stack.cursor) liveOffset else entry.anchor.offsetPx
                },
            )
        }
    }

    @Test
    fun preservesForwardBranchOnDirtyCancelAndFailedSaveAndTruncatesOnlyAfterSuccess() = runTest {
        var blockIndex = 0
        var offsetPx = 0
        var dirty = false
        var promptDecision = DirtyPromptDecision.Cancel
        var saveResult = false
        var targetInvocations = 0

        val stack = AndroidDocumentNavStack(
            guard = object : NavigationGuard {
                override fun isDirty(): Boolean = dirty
                override suspend fun prompt(): DirtyPromptDecision = promptDecision
                override suspend fun save(): Boolean = saveResult
                override fun capture(): ScrollAnchor = ScrollAnchor(blockIndex = blockIndex, offsetPx = offsetPx)
            },
        )

        assertFalse(stack.goBack())
        assertFalse(stack.goForward())

        assertTrue(stack.openRoot(doc("A")))
        blockIndex = 3
        offsetPx = 120
        assertTrue(stack.navigateNested(doc("B")))
        blockIndex = 7
        offsetPx = 480
        assertTrue(stack.goBack())
        assertEquals(ScrollAnchor(blockIndex = 3, offsetPx = 120), stack.current?.anchor)
        assertTrue(stack.canGoForward)

        // Dirty Cancel preserves forward branch
        dirty = true
        promptDecision = DirtyPromptDecision.Cancel
        assertFalse(stack.navigateNested { targetInvocations += 1; doc("C") })
        assertEquals(0, targetInvocations)
        assertEquals(listOf("A", "B"), stack.entries.map { it.documentKey })
        assertTrue(stack.canGoForward)

        // Dirty Save failure never invokes target load and preserves forward branch
        promptDecision = DirtyPromptDecision.Save
        saveResult = false
        assertFalse(stack.navigateNested { targetInvocations += 1; doc("C") })
        assertEquals(0, targetInvocations)
        assertEquals(listOf("A", "B"), stack.entries.map { it.documentKey })

        // Dirty Save success proceeds and truncates forward branch only after target resolves
        saveResult = true
        assertTrue(stack.navigateNested { targetInvocations += 1; doc("C") })
        assertEquals(1, targetInvocations)
        assertEquals(listOf("A", "C"), stack.entries.map { it.documentKey })
        assertFalse(stack.canGoForward)

        // Self-link creates a fresh distinct visitId
        dirty = false
        val firstVisitId = stack.current!!.visitId
        assertTrue(stack.navigateNested(doc("C")))
        assertNotEquals(firstVisitId, stack.current!!.visitId)
        assertEquals(3, stack.entries.size)

        // Close resets cleanly
        assertTrue(stack.closeReader())
        assertEquals(-1, stack.cursor)
        assertTrue(stack.entries.isEmpty())
    }

    @Test
    fun cancelPreventsStaleAsyncLoadFromCommitting() = runTest {
        val stack = AndroidDocumentNavStack()
        assertTrue(stack.openRoot(doc("A")))
        val gate = CompletableDeferred<NavDocument>()

        var result = true
        val job = launch {
            result = stack.navigateNested { gate.await() }
        }
        testScheduler.runCurrent()
        assertTrue(stack.busy)

        stack.cancel()
        assertFalse(stack.busy)
        gate.complete(doc("B"))
        job.join()

        assertFalse(result)
        assertEquals(listOf("A"), stack.entries.map { it.documentKey })
        assertEquals(0, stack.cursor)
    }

    @Test
    fun snapshotCacheEnforcesEightEntriesSixteenMiBAndMemoryTrim() {
        val cache = DocumentSnapshotCache<Int>()
        for (i in 0 until 8) {
            assertTrue(cache.put("k$i", i, 128L, documentKey = "doc$i"))
        }
        assertEquals(0, cache.get("k0")) // Promote k0 to MRU
        assertTrue(cache.put("k8", 8, 128L, documentKey = "doc8"))
        assertEquals(8, cache.size)
        assertNull(cache.get("k1")) // k1 evicted as LRU
        assertEquals(0, cache.get("k0"))

        // 16 MiB cap
        assertTrue(cache.put("exact", 99, 16L * 1024L * 1024L, documentKey = "exact"))
        assertEquals(1, cache.size)
        assertFalse(cache.put("tooBig", 100, 16L * 1024L * 1024L + 1L, documentKey = "tooBig"))

        // Snapshot key separates grant/access/revision
        val keyRead = DocumentSnapshotCache.snapshotKey(doc("A", access = NavAccess.Read, grantRef = "g1"))
        val keyWrite = DocumentSnapshotCache.snapshotKey(doc("A", access = NavAccess.Write, grantRef = "g1"))
        val keyGrant2 = DocumentSnapshotCache.snapshotKey(doc("A", access = NavAccess.Read, grantRef = "g2"))
        assertNotEquals(keyRead, keyWrite)
        assertNotEquals(keyRead, keyGrant2)

        // Trim running low keeps active key only
        cache.onLowMemory()
        assertEquals(0, cache.size)
        assertEquals(0L, cache.bytes)

        cache.put("active", 1, 1024L)
        cache.put("inactive", 2, 1024L)
        cache.onTrimMemory(DocumentSnapshotCache.TRIM_MEMORY_RUNNING_LOW, activeKey = "active")
        assertEquals(1, cache.size)
        assertEquals(1, cache.get("active"))
        assertNull(cache.get("inactive"))

        // Critical trim clears everything
        cache.onTrimMemory(DocumentSnapshotCache.TRIM_MEMORY_RUNNING_CRITICAL, activeKey = "active")
        assertEquals(0, cache.size)
        assertEquals(0L, cache.bytes)
    }

    @Test
    fun relativeLinkClassifierAndPolicyValidatePathsAnchorsAndBlockAttacks() {
        val blocked = listOf(
            "foo.exe",
            "/foo.md",
            "//a.md",
            "a%2fb.md",
            "%252e%252e/a.md",
            "%2e./a.md",
            "a%5cb.md",
            "a.md?x",
            "https://u:p@host",
            "file:a.md",
            "NUL.md",
            "a//b.md",
            "%ff.md",
        )
        val policy = LinkPolicy()
        for (target in blocked) {
            assertEquals("Expected blocked for $target", ClassifiedReaderLink.Blocked, RelativeLinkClassifier.classify(target))
            assertTrue("Expected LinkPolicy blocked for $target", policy.decide(LinkTarget(target)) is LinkPolicyDecision.Blocked)
        }

        val nested = RelativeLinkClassifier.classify("../foo%20bar.md#here")
        assertTrue(nested is ClassifiedReaderLink.NestedMarkdown)
        nested as ClassifiedReaderLink.NestedMarkdown
        assertEquals(listOf("..", "foo bar.md"), nested.parts)
        assertEquals("here", nested.fragment)
        assertTrue(policy.decide(LinkTarget("../foo%20bar.md#here")) is LinkPolicyDecision.Allowed)

        assertEquals(listOf("foo bar.md"), RelativeLinkClassifier.resolveSiblingPath(listOf("sub", "a.md"), nested.parts))
        var escaped = false
        try {
            RelativeLinkClassifier.resolveSiblingPath(listOf("a.md"), nested.parts)
        } catch (_: IllegalArgumentException) {
            escaped = true
        }
        assertTrue(escaped)

        assertEquals(ClassifiedReaderLink.Anchor("here"), RelativeLinkClassifier.classify("#here"))

        val model = StructuredMarkdownParser.parse("# Intro\n\nBody\n\n## Intro\n\nSecond")
        assertEquals(0, RelativeLinkClassifier.resolveAnchorBlockIndex(model.blocks, "intro"))
        assertEquals(2, RelativeLinkClassifier.resolveAnchorBlockIndex(model.blocks, "intro-2"))
    }

    @Test
    fun saveCopyFilenamePolicyAndTicketsEnforceSecurityBounds() {
        assertEquals("report.html", SafeCopyFilenamePolicy.normalizeFilename("notes/report.md"))
        assertEquals("document.html", SafeCopyFilenamePolicy.normalizeFilename("CON.md"))
        assertEquals("document.html", SafeCopyFilenamePolicy.normalizeFilename("   ...  "))
        assertEquals("safe.html", SafeCopyFilenamePolicy.normalizeFilename("sa\u202Efe.md"))

        val longUnicode = "\u4E2D".repeat(60) + ".md" // 180 UTF-8 bytes
        val normalized = SafeCopyFilenamePolicy.normalizeFilename(longUnicode)
        assertTrue(normalized.endsWith(".html"))
        val stemBytes = normalized.removeSuffix(".html").toByteArray(StandardCharsets.UTF_8).size
        assertTrue("Stem bytes ($stemBytes) must be <= 100", stemBytes <= 100)

        var now = 1_000L
        val store = SaveCopyTicketStore { now }
        val payload = NeutralCopyHtmlRenderer.renderDocumentHtml("Note", "# Hello <script>x</script>")
        val htmlText = String(payload, StandardCharsets.UTF_8)
        assertFalse(htmlText.contains("<script>"))
        assertTrue(htmlText.contains("default-src 'none'"))

        val staged = store.stage("Note.md", payload, documentKey = "docA", revision = "rev1")
        assertTrue(staged is SaveCopyTicketCheck.Valid)
        val ticket = (staged as SaveCopyTicketCheck.Valid).ticket
        assertEquals("Note.html", ticket.suggestedName)

        // Revision mismatch rejected
        assertTrue(store.consume(ticket.ticketId, "docA", "rev2") is SaveCopyTicketCheck.Rejected)

        // Single-use & expiry checks
        val staged2 = store.stage("Note.md", payload, documentKey = "docA", revision = "rev1") as SaveCopyTicketCheck.Valid
        assertTrue(store.consume(staged2.ticket.ticketId, "docA", "rev1") is SaveCopyTicketCheck.Valid)
        assertTrue(store.consume(staged2.ticket.ticketId, "docA", "rev1") is SaveCopyTicketCheck.Rejected)

        val staged3 = store.stage("Note.md", payload, documentKey = "docA", revision = "rev1") as SaveCopyTicketCheck.Valid
        now += 61_000L
        assertTrue(store.consume(staged3.ticket.ticketId, "docA", "rev1") is SaveCopyTicketCheck.Rejected)

        // Source overwrite guard
        assertTrue(SafeCopyFilenamePolicy.isSameTargetAsSource("content://doc/a.md", "content://doc/a.md"))
        assertFalse(SafeCopyFilenamePolicy.isSameTargetAsSource("content://doc/a.html", "content://doc/a.md"))
    }

    private fun locateVectorsFile(): File {
        var dir: File? = File(System.getProperty("user.dir") ?: ".").absoluteFile
        repeat(8) {
            val candidate = File(dir, "packages/platform/fastmd-diagram-port/src/navigation/vectors.v1.json")
            if (candidate.isFile) {
                return candidate
            }
            dir = dir?.parentFile
        }
        throw AssertionError("Could not locate cross-platform vectors.v1.json from ${System.getProperty("user.dir")}")
    }
}
