package com.fastmd.mobile.core.search

/**
 * Optional local-only semantic recall hook preserved for future phases; disabled by default under strict offline rules.
 */
interface SemanticRecallProvider {
    val isEnabled: Boolean
    val providerId: String
    fun recallCandidates(query: String, limit: Int): List<SearchHit>
}

data class SemanticRecallConfiguration(
    val isEnabled: Boolean = false,
) {
    // Offline policy forbids remote model downloads regardless of toggle.
    val allowsNetworkDownloads: Boolean
        get() = false

    constructor(
        isEnabled: Boolean = false,
        @Suppress("UNUSED_PARAMETER") allowsNetworkDownloads: Boolean = false,
    ) : this(isEnabled = isEnabled)

    companion object {
        val DisabledDefault = SemanticRecallConfiguration(isEnabled = false)
    }
}

class DisabledSemanticRecallProvider : SemanticRecallProvider {
    override val isEnabled: Boolean = false
    override val providerId: String = "disabled-offline-default"

    override fun recallCandidates(query: String, limit: Int): List<SearchHit> = emptyList()

    override fun equals(other: Any?): Boolean = other is DisabledSemanticRecallProvider

    override fun hashCode(): Int = providerId.hashCode()
}
