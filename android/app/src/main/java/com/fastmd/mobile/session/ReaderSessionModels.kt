package com.fastmd.mobile.session

import com.fastmd.mobile.core.document.DocumentReferenceKind
import com.fastmd.mobile.core.document.MarkdownDocument
import com.fastmd.mobile.core.document.MarkdownFileMetadata
import com.fastmd.mobile.core.document.MarkdownLoadResult
import com.fastmd.mobile.core.document.MobileDocumentHandle
import com.fastmd.mobile.core.navigation.NavAccess
import com.fastmd.mobile.core.navigation.NavDocument
import com.fastmd.mobile.core.navigation.SafeCopyFilenamePolicy
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.core.render.MarkdownRenderModel
import com.fastmd.mobile.document.SafSourceIdentity
import com.fastmd.mobile.document.VerifiedSafTreeGrant
import com.fastmd.mobile.recovery.AndroidRecoveryDraft
import com.fastmd.mobile.recovery.AndroidRecoveryDraftBase
import com.fastmd.mobile.recovery.AndroidRecoveryDraftMode
import java.io.File
import java.nio.charset.StandardCharsets

enum class MobileAppDestination {
    Library,
    Reader,
    Settings,
}

data class PendingFolderGrantRequest(
    val rawHref: String,
    val relativeParts: List<String>,
    val fragment: String,
    val sourceIdentity: SafSourceIdentity,
)

data class CachedAndroidDocumentSnapshot(
    val document: MarkdownDocument,
    val handle: MobileDocumentHandle,
    val metadata: MarkdownFileMetadata,
    val renderModel: MarkdownRenderModel,
    val contentSha256: String,
    val safGrant: VerifiedSafTreeGrant? = null,
    val breadcrumbs: List<String> = emptyList(),
    val localRootDir: File? = null,
) {
    val accountedBytes: Long
        get() {
            val sourceBytes = document.source.toByteArray(StandardCharsets.UTF_8).size.toLong()
            val blockEstimate = renderModel.blocks.sumOf { block ->
                128L + block.plainText.length * 2L + block.inlineSpans.size * 64L
            }
            return (sourceBytes + blockEstimate).coerceAtLeast(1L)
        }
}

internal fun buildNavDocumentForLoad(
    loaded: MarkdownLoadResult.Loaded,
    safGrant: VerifiedSafTreeGrant?,
): NavDocument {
    val digest = SafeCopyFilenamePolicy.sha256Hex(
        loaded.document.source.toByteArray(StandardCharsets.UTF_8),
    )
    return NavDocument(
        documentKey = loaded.handle.reference.rawReference,
        uri = loaded.handle.reference.rawReference,
        displayName = loaded.document.title,
        revision = digest,
        grantRef = safGrant?.treeUri,
        access = if (loaded.document.isWritable) NavAccess.Write else NavAccess.Read,
    )
}

internal fun buildRecoveryDraftFromState(
    handle: MobileDocumentHandle?,
    metadata: MarkdownFileMetadata?,
    state: ReaderUiState,
): AndroidRecoveryDraft? {
    if (handle == null || metadata == null) return null
    val recoverable = handle.reference.kind == DocumentReferenceKind.AndroidContentUri ||
        handle.reference.kind == DocumentReferenceKind.AndroidFileUri
    if (!recoverable) return null

    return when (state) {
        is ReaderUiState.EditingSource -> {
            if (!state.isDirty) return null
            AndroidRecoveryDraft.Source(
                AndroidRecoveryDraftBase(
                    mode = AndroidRecoveryDraftMode.Source,
                    savedAtEpochMillis = System.currentTimeMillis(),
                    title = state.document.title,
                    origin = state.document.origin,
                    fontTier = state.fontTier,
                    handle = handle,
                    metadata = metadata,
                    draftSource = state.draftSource,
                ),
            )
        }

        is ReaderUiState.EditingBlock -> {
            if (!state.isDirty) return null
            AndroidRecoveryDraft.Block(
                base = AndroidRecoveryDraftBase(
                    mode = AndroidRecoveryDraftMode.Block,
                    savedAtEpochMillis = System.currentTimeMillis(),
                    title = state.document.title,
                    origin = state.document.origin,
                    fontTier = state.fontTier,
                    handle = handle,
                    metadata = metadata,
                    draftSource = state.draftSource,
                ),
                blockId = state.blockId,
                originalSourceRange = state.originalSourceRange,
                originalBlockSource = state.originalBlockSource,
            )
        }

        else -> null
    }
}
