package com.fastmd.mobile.core.navigation

/**
 * Unified per-session LRU snapshot cache bounded to 8 document versions and 16 MiB total.
 * Evicting snapshots never discards logical navigation entries or saved scroll anchors.
 */
class DocumentSnapshotCache<T>(
    val maxEntries: Int = DEFAULT_MAX_ENTRIES,
    val maxBytes: Long = DEFAULT_MAX_BYTES,
) {
    private data class Entry<T>(
        val documentKey: String,
        val value: T,
        val accountedBytes: Long,
    )

    private val lru = LinkedHashMap<String, Entry<T>>(maxEntries + 1, 0.75f, false)
    private var totalBytes: Long = 0L

    val size: Int
        get() = lru.size

    val bytes: Long
        get() = totalBytes

    fun get(key: String): T? {
        val hit = lru.remove(key) ?: return null
        lru[key] = hit
        return hit.value
    }

    fun put(
        key: String,
        value: T,
        accountedBytes: Long,
        documentKey: String = key,
    ): Boolean {
        require(accountedBytes > 0L) { "Snapshot accountedBytes must be positive." }
        delete(key)
        if (accountedBytes > maxBytes) {
            return false
        }
        while (lru.size >= maxEntries || totalBytes + accountedBytes > maxBytes) {
            val oldestKey = lru.keys.firstOrNull() ?: break
            delete(oldestKey)
        }
        lru[key] = Entry(
            documentKey = documentKey,
            value = value,
            accountedBytes = accountedBytes,
        )
        totalBytes += accountedBytes
        return true
    }

    fun delete(key: String) {
        val removed = lru.remove(key) ?: return
        totalBytes = (totalBytes - removed.accountedBytes).coerceAtLeast(0L)
    }

    fun invalidateDocument(documentKey: String) {
        val matchingKeys = lru.entries
            .filter { it.value.documentKey == documentKey }
            .map { it.key }
        matchingKeys.forEach(::delete)
    }

    fun onMemoryPressure() {
        lru.clear()
        totalBytes = 0L
    }

    fun onLowMemory() {
        onMemoryPressure()
    }

    /**
     * Handles Android ComponentCallbacks2 trim levels without importing framework types in :core.
     * Moderate pressure evicts inactive entries; severe/background/critical clears all entries.
     */
    fun onTrimMemory(
        level: Int,
        activeKey: String? = null,
    ) {
        when {
            level >= TRIM_MEMORY_RUNNING_CRITICAL || level >= TRIM_MEMORY_UI_HIDDEN -> {
                onMemoryPressure()
            }

            level >= TRIM_MEMORY_RUNNING_LOW -> {
                val keysToDrop = lru.keys.filter { it != activeKey }
                keysToDrop.forEach(::delete)
            }

            level >= TRIM_MEMORY_RUNNING_MODERATE -> {
                val targetEntries = (maxEntries / 2).coerceAtLeast(1)
                while (lru.size > targetEntries) {
                    val candidate = lru.keys.firstOrNull { it != activeKey } ?: break
                    delete(candidate)
                }
            }
        }
    }

    companion object {
        const val DEFAULT_MAX_ENTRIES: Int = 8
        const val DEFAULT_MAX_BYTES: Long = 16L * 1024L * 1024L

        const val TRIM_MEMORY_RUNNING_MODERATE: Int = 5
        const val TRIM_MEMORY_RUNNING_LOW: Int = 10
        const val TRIM_MEMORY_RUNNING_CRITICAL: Int = 15
        const val TRIM_MEMORY_UI_HIDDEN: Int = 20
        const val TRIM_MEMORY_BACKGROUND: Int = 40
        const val TRIM_MEMORY_MODERATE: Int = 60
        const val TRIM_MEMORY_COMPLETE: Int = 80

        fun snapshotKey(
            doc: NavDocument,
            parserVersion: String = "v2",
            metricsVersion: String = "v2",
        ): String =
            listOf(
                doc.documentKey,
                doc.grantRef.orEmpty(),
                doc.access.name,
                doc.revision,
                parserVersion,
                metricsVersion,
            ).joinToString(separator = "\u001F")
    }
}
