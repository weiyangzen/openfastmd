package com.fastmd.mobile.core.navigation

import java.util.UUID

enum class NavAccess {
    Read,
    Write,
}

data class ScrollAnchor(
    val blockIndex: Int = 0,
    val offsetPx: Int = 0,
    val blockId: String? = null,
    val occurrence: Int = 0,
    val layoutKey: String? = null,
    val fallbackY: Double = 0.0,
) {
    init {
        require(blockIndex >= 0) { "Scroll anchor blockIndex cannot be negative." }
        require(occurrence >= 0) { "Scroll anchor occurrence cannot be negative." }
        require(fallbackY.isFinite()) { "Scroll anchor fallbackY must be finite." }
    }

    companion object {
        val Origin = ScrollAnchor()
    }
}

data class NavDocument(
    val documentKey: String,
    val uri: String,
    val displayName: String,
    val revision: String,
    val grantRef: String? = null,
    val access: NavAccess = NavAccess.Read,
)

data class NavEntry(
    val visitId: String,
    val documentKey: String,
    val uri: String,
    val displayName: String,
    val revision: String,
    val grantRef: String? = null,
    val access: NavAccess = NavAccess.Read,
    val anchor: ScrollAnchor = ScrollAnchor.Origin,
) {
    fun toDocument(): NavDocument =
        NavDocument(
            documentKey = documentKey,
            uri = uri,
            displayName = displayName,
            revision = revision,
            grantRef = grantRef,
            access = access,
        )
}

enum class NavIntent {
    Root,
    Nested,
    Back,
    Forward,
    Close,
}

enum class DirtyPromptDecision {
    Save,
    Discard,
    Cancel,
}

interface NavigationGuard {
    fun isDirty(): Boolean
    fun isSaving(): Boolean = false
    suspend fun prompt(): DirtyPromptDecision
    suspend fun save(): Boolean
    fun capture(): ScrollAnchor
    suspend fun restore(entry: NavEntry): NavDocument = entry.toDocument()
}

object CleanNavigationGuard : NavigationGuard {
    override fun isDirty(): Boolean = false
    override suspend fun prompt(): DirtyPromptDecision = DirtyPromptDecision.Cancel
    override suspend fun save(): Boolean = false
    override fun capture(): ScrollAnchor = ScrollAnchor.Origin
}

data class NavStackSnapshot(
    val entries: List<NavEntry>,
    val cursor: Int,
    val epoch: Long,
    val busy: Boolean,
) {
    val current: NavEntry?
        get() = entries.getOrNull(cursor)

    val canGoBack: Boolean
        get() = cursor > 0

    val canGoForward: Boolean
        get() = cursor >= 0 && cursor + 1 < entries.size
}

/**
 * Browser-style document navigation stack matching cross-platform v1 navigation vectors.
 * Serialized single-writer transaction: forward branch is truncated ONLY after the new
 * nested target resolves and loads successfully.
 */
class AndroidDocumentNavStack(
    private val guard: NavigationGuard = CleanNavigationGuard,
    private val maxEntries: Int = DEFAULT_MAX_ENTRIES,
) {
    private var _entries: List<NavEntry> = emptyList()
    private var _cursor: Int = -1
    private var _epoch: Long = 0L
    private var _busy: Boolean = false

    val entries: List<NavEntry>
        get() = _entries

    val cursor: Int
        get() = _cursor

    val epoch: Long
        get() = _epoch

    val busy: Boolean
        get() = _busy

    val current: NavEntry?
        get() = _entries.getOrNull(_cursor)

    val canGoBack: Boolean
        get() = _cursor > 0

    val canGoForward: Boolean
        get() = _cursor >= 0 && _cursor + 1 < _entries.size

    fun snapshot(): NavStackSnapshot =
        NavStackSnapshot(
            entries = _entries,
            cursor = _cursor,
            epoch = _epoch,
            busy = _busy,
        )

    suspend fun openRoot(document: NavDocument): Boolean = openRoot { document }

    suspend fun openRoot(target: suspend () -> NavDocument): Boolean = move(NavIntent.Root, target)

    suspend fun navigateNested(document: NavDocument): Boolean = navigateNested { document }

    suspend fun navigateNested(target: suspend () -> NavDocument): Boolean = move(NavIntent.Nested, target)

    suspend fun goBack(): Boolean = move(NavIntent.Back, null)

    suspend fun goForward(): Boolean = move(NavIntent.Forward, null)

    suspend fun closeReader(): Boolean = move(NavIntent.Close, null)

    fun cancel() {
        _epoch += 1L
        _busy = false
    }

    fun updateCurrentAnchor(anchor: ScrollAnchor) {
        val currentIndex = _cursor
        if (currentIndex < 0 || currentIndex >= _entries.size) {
            return
        }
        val updated = _entries.toMutableList()
        updated[currentIndex] = updated[currentIndex].copy(anchor = anchor)
        _entries = updated.toList()
    }

    fun updateCurrentDocument(document: NavDocument) {
        val currentIndex = _cursor
        if (currentIndex < 0 || currentIndex >= _entries.size) {
            return
        }
        val existing = _entries[currentIndex]
        val updated = _entries.toMutableList()
        updated[currentIndex] = existing.copy(
            documentKey = document.documentKey,
            uri = document.uri,
            displayName = document.displayName,
            revision = document.revision,
            grantRef = document.grantRef,
            access = document.access,
        )
        _entries = updated.toList()
    }

    private suspend fun move(
        intent: NavIntent,
        target: (suspend () -> NavDocument)?,
    ): Boolean {
        if (
            _busy ||
            guard.isSaving() ||
            (current == null && intent != NavIntent.Root) ||
            (intent == NavIntent.Back && !canGoBack) ||
            (intent == NavIntent.Forward && !canGoForward)
        ) {
            return false
        }
        if (intent == NavIntent.Nested && _cursor >= maxEntries - 1) {
            throw IllegalStateException("History full. Open a new root.")
        }

        _busy = true
        val opEpoch = _epoch + 1L
        _epoch = opEpoch

        try {
            if (guard.isDirty()) {
                val decision = guard.prompt()
                if (_epoch != opEpoch || decision == DirtyPromptDecision.Cancel) {
                    return false
                }
                if (decision == DirtyPromptDecision.Save && !guard.save()) {
                    return false
                }
            }
            if (_epoch != opEpoch || guard.isSaving()) {
                return false
            }

            val next = _entries.toMutableList()
            var nextCursor = _cursor

            fun captureDeparture() {
                val active = current
                if (active != null && _cursor in next.indices) {
                    val captured = guard.capture()
                    next[_cursor] = active.copy(anchor = captured)
                }
            }

            when (intent) {
                NavIntent.Close -> {
                    next.clear()
                    nextCursor = -1
                }

                NavIntent.Root, NavIntent.Nested -> {
                    val loader = target ?: return false
                    val doc = loader()
                    if (_epoch != opEpoch || doc.documentKey.isBlank() || doc.revision.isBlank()) {
                        return false
                    }
                    captureDeparture()
                    val keepCount = if (intent == NavIntent.Root) 0 else nextCursor + 1
                    while (next.size > keepCount) {
                        next.removeAt(next.lastIndex)
                    }
                    nextCursor = next.size
                    next.add(
                        NavEntry(
                            visitId = UUID.randomUUID().toString(),
                            documentKey = doc.documentKey,
                            uri = doc.uri,
                            displayName = doc.displayName,
                            revision = doc.revision,
                            grantRef = doc.grantRef,
                            access = doc.access,
                            anchor = ScrollAnchor.Origin,
                        ),
                    )
                }

                NavIntent.Back, NavIntent.Forward -> {
                    nextCursor += if (intent == NavIntent.Back) -1 else 1
                    val visit = next.getOrNull(nextCursor) ?: return false
                    val verified = guard.restore(visit)
                    if (_epoch != opEpoch || verified.revision.isBlank() || verified.documentKey != visit.documentKey) {
                        return false
                    }
                    captureDeparture()
                    next[nextCursor] = visit.copy(
                        uri = verified.uri,
                        displayName = verified.displayName,
                        revision = verified.revision,
                        grantRef = verified.grantRef,
                        access = verified.access,
                    )
                }
            }

            if (_epoch != opEpoch) {
                return false
            }
            _entries = next.toList()
            _cursor = nextCursor
            return true
        } finally {
            if (_epoch == opEpoch) {
                _busy = false
            }
        }
    }

    companion object {
        const val DEFAULT_MAX_ENTRIES: Int = 256
    }
}
