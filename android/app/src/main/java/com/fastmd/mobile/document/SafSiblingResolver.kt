package com.fastmd.mobile.document

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import com.fastmd.mobile.core.navigation.RelativeLinkClassifier
import com.fastmd.mobile.core.navigation.SafeCopyFilenamePolicy
import java.io.File
import java.io.IOException
import java.nio.file.Files

data class SafSourceIdentity(
    val uri: String,
    val authority: String?,
    val documentId: String?,
    val displayName: String?,
    val sizeBytes: Long,
    val contentSha256: String,
)

data class SafTreeNode(
    val uri: String,
    val authority: String?,
    val documentId: String?,
    val displayName: String,
    val isDirectory: Boolean,
    val isVirtual: Boolean = false,
    val sizeBytes: Long = 0L,
)

interface SafTreeDirectoryAdapter {
    fun listChildren(node: SafTreeNode): List<SafTreeNode>
    fun readBoundedBytes(node: SafTreeNode, maxBytes: Int): ByteArray?
}

data class VerifiedSafTreeGrant(
    val treeUri: String,
    val authority: String,
    val rootNode: SafTreeNode,
    val sourceBreadcrumbs: List<String>,
)

sealed interface SafSourceVerificationResult {
    data class Verified(val grant: VerifiedSafTreeGrant) : SafSourceVerificationResult
    data class Rejected(val reason: String) : SafSourceVerificationResult
}

sealed interface SafSiblingResolutionResult {
    data class Resolved(
        val node: SafTreeNode,
        val breadcrumbs: List<String>,
    ) : SafSiblingResolutionResult

    data class NeedsFolderGrant(val reason: String) : SafSiblingResolutionResult
    data class Failed(val reason: String) : SafSiblingResolutionResult
}

/**
 * Verifies SAF folder grants by matching source content digest (never filename alone)
 * and resolves relative `.md` siblings strictly within the verified tree ceiling.
 */
object SafSiblingResolver {
    const val MAX_DOCUMENT_BYTES: Int = 8 * 1024 * 1024
    const val DEFAULT_MAX_DEPTH: Int = 16
    const val DEFAULT_MAX_NODES: Int = 512

    fun verifySourceInTree(
        treeUri: String,
        rootNode: SafTreeNode,
        source: SafSourceIdentity,
        adapter: SafTreeDirectoryAdapter,
        maxDepth: Int = DEFAULT_MAX_DEPTH,
        maxVisitedNodes: Int = DEFAULT_MAX_NODES,
    ): SafSourceVerificationResult {
        if (!rootNode.isDirectory || rootNode.isVirtual) {
            return SafSourceVerificationResult.Rejected("Selected folder is not a readable directory.")
        }
        val expectedAuthority = rootNode.authority
        if (expectedAuthority.isNullOrBlank()) {
            return SafSourceVerificationResult.Rejected("Selected folder has no provider authority.")
        }
        if (source.authority != null && source.authority != expectedAuthority) {
            return SafSourceVerificationResult.Rejected("Selected folder belongs to a different provider.")
        }

        data class Frame(val node: SafTreeNode, val path: List<String>, val depth: Int)

        val queue = ArrayDeque<Frame>()
        queue.add(Frame(rootNode, emptyList(), 0))
        val matches = mutableListOf<List<String>>()
        var visited = 0

        while (queue.isNotEmpty() && visited < maxVisitedNodes) {
            val current = queue.removeFirst()
            visited += 1
            if (current.depth > maxDepth) {
                continue
            }

            val children = adapter.listChildren(current.node)
            for (child in children) {
                if (child.isVirtual || child.authority != expectedAuthority) {
                    continue
                }
                val childPath = current.path + child.displayName
                if (child.isDirectory) {
                    if (current.depth + 1 <= maxDepth) {
                        queue.add(Frame(child, childPath, current.depth + 1))
                    }
                    continue
                }

                // Exact documentId match still verifies digest so renamed/swapped targets cannot spoof.
                val idMatches = source.documentId != null && child.documentId == source.documentId
                val sizeCompatible = child.sizeBytes <= 0L || source.sizeBytes <= 0L || child.sizeBytes == source.sizeBytes
                val nameCompatible = source.displayName == null || child.displayName == source.displayName
                if (!idMatches && (!sizeCompatible || !nameCompatible)) {
                    continue
                }
                val bytes = adapter.readBoundedBytes(child, MAX_DOCUMENT_BYTES) ?: continue
                if (bytes.size.toLong() != source.sizeBytes && source.sizeBytes > 0L) {
                    continue
                }
                val digest = SafeCopyFilenamePolicy.sha256Hex(bytes)
                if (digest == source.contentSha256) {
                    matches.add(childPath)
                    if (idMatches) {
                        return SafSourceVerificationResult.Verified(
                            VerifiedSafTreeGrant(
                                treeUri = treeUri,
                                authority = expectedAuthority,
                                rootNode = rootNode,
                                sourceBreadcrumbs = childPath,
                            ),
                        )
                    }
                }
            }
        }

        return when (matches.size) {
            1 -> SafSourceVerificationResult.Verified(
                VerifiedSafTreeGrant(
                    treeUri = treeUri,
                    authority = expectedAuthority,
                    rootNode = rootNode,
                    sourceBreadcrumbs = matches.single(),
                ),
            )

            0 -> SafSourceVerificationResult.Rejected(
                "Selected folder does not contain the active Markdown document.",
            )

            else -> SafSourceVerificationResult.Rejected(
                "Multiple matching files found in folder. Re-open the document from this folder directly.",
            )
        }
    }

    fun resolveRelativeMarkdown(
        grant: VerifiedSafTreeGrant,
        currentBreadcrumbs: List<String>,
        relativeParts: List<String>,
        adapter: SafTreeDirectoryAdapter,
    ): SafSiblingResolutionResult {
        val targetPath = try {
            RelativeLinkClassifier.resolveSiblingPath(currentBreadcrumbs, relativeParts)
        } catch (_: IllegalArgumentException) {
            return SafSiblingResolutionResult.Failed("Linked file is outside the granted folder.")
        }

        var cursorNode = grant.rootNode
        for (index in targetPath.indices) {
            val segment = targetPath[index]
            val isLeaf = index == targetPath.lastIndex
            val matching = adapter.listChildren(cursorNode).filter { child ->
                child.displayName == segment &&
                    child.authority == grant.authority &&
                    !child.isVirtual
            }
            if (matching.isEmpty()) {
                return SafSiblingResolutionResult.Failed("Linked Markdown document was not found.")
            }
            if (matching.size > 1) {
                return SafSiblingResolutionResult.Failed("Ambiguous duplicate entry '$segment' in granted folder.")
            }
            val next = matching.single()
            if (isLeaf) {
                if (next.isDirectory || !next.displayName.endsWith(".md", ignoreCase = true)) {
                    return SafSiblingResolutionResult.Failed("Linked target is not a readable Markdown file.")
                }
                return SafSiblingResolutionResult.Resolved(node = next, breadcrumbs = targetPath)
            } else {
                if (!next.isDirectory) {
                    return SafSiblingResolutionResult.Failed("Intermediate path segment '$segment' is not a folder.")
                }
                cursorNode = next
            }
        }
        return SafSiblingResolutionResult.Failed("Linked Markdown document could not be resolved.")
    }

    /**
     * Resolves a relative `.md` target for a local `file://` root directory, rejecting
     * symlink escapes and any traversal outside `rootDirectory`.
     */
    fun resolveLocalFileSibling(
        rootDirectory: File,
        currentBreadcrumbs: List<String>,
        relativeParts: List<String>,
    ): File? {
        val targetPath = try {
            RelativeLinkClassifier.resolveSiblingPath(currentBreadcrumbs, relativeParts)
        } catch (_: IllegalArgumentException) {
            return null
        }

        return try {
            val canonicalRoot = rootDirectory.canonicalFile
            var current = canonicalRoot
            for (index in targetPath.indices) {
                val segment = targetPath[index]
                val next = File(current, segment)
                if (Files.isSymbolicLink(next.toPath())) {
                    return null
                }
                val canonicalNext = next.canonicalFile
                if (!isDescendantOf(canonicalNext, canonicalRoot)) {
                    return null
                }
                val isLeaf = index == targetPath.lastIndex
                if (isLeaf) {
                    if (!canonicalNext.isFile || !canonicalNext.name.endsWith(".md", ignoreCase = true)) {
                        return null
                    }
                    return canonicalNext
                } else {
                    if (!canonicalNext.isDirectory) {
                        return null
                    }
                    current = canonicalNext
                }
            }
            null
        } catch (_: IOException) {
            null
        } catch (_: SecurityException) {
            null
        }
    }

    private fun isDescendantOf(candidate: File, root: File): Boolean {
        var cursor: File? = candidate
        while (cursor != null) {
            if (cursor == root) {
                return true
            }
            cursor = cursor.parentFile
        }
        return false
    }
}

class AndroidContentResolverTreeAdapter(
    private val context: Context,
    private val treeUri: Uri,
) : SafTreeDirectoryAdapter {
    fun rootNode(): SafTreeNode? {
        val rootDocId = try {
            DocumentsContract.getTreeDocumentId(treeUri)
        } catch (_: IllegalArgumentException) {
            return null
        } ?: return null
        val rootUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)
        return SafTreeNode(
            uri = rootUri.toString(),
            authority = treeUri.authority,
            documentId = rootDocId,
            displayName = "",
            isDirectory = true,
            isVirtual = false,
            sizeBytes = 0L,
        )
    }

    override fun listChildren(node: SafTreeNode): List<SafTreeNode> {
        val parentDocId = node.documentId ?: return emptyList()
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_FLAGS,
            DocumentsContract.Document.COLUMN_SIZE,
        )
        val results = mutableListOf<SafTreeNode>()
        try {
            context.contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
                val idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val flagsIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
                val sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)

                while (cursor.moveToNext()) {
                    val docId = if (idIdx >= 0 && !cursor.isNull(idIdx)) cursor.getString(idIdx) else continue
                    val name = if (nameIdx >= 0 && !cursor.isNull(nameIdx)) cursor.getString(nameIdx) else continue
                    val mime = if (mimeIdx >= 0 && !cursor.isNull(mimeIdx)) cursor.getString(mimeIdx) else ""
                    val flags = if (flagsIdx >= 0 && !cursor.isNull(flagsIdx)) cursor.getInt(flagsIdx) else 0
                    val size = if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else 0L
                    val isVirtual = (flags and DocumentsContract.Document.FLAG_VIRTUAL_DOCUMENT) != 0
                    val childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                    results += SafTreeNode(
                        uri = childUri.toString(),
                        authority = treeUri.authority,
                        documentId = docId,
                        displayName = name,
                        isDirectory = mime == DocumentsContract.Document.MIME_TYPE_DIR,
                        isVirtual = isVirtual,
                        sizeBytes = size,
                    )
                }
            }
        } catch (_: SecurityException) {
            return emptyList()
        } catch (_: IllegalArgumentException) {
            return emptyList()
        }
        return results
    }

    override fun readBoundedBytes(node: SafTreeNode, maxBytes: Int): ByteArray? {
        val uri = Uri.parse(node.uri)
        return try {
            context.contentResolver.openInputStream(uri)?.use { stream ->
                readStreamBounded(stream, maxBytes)
            }
        } catch (_: Exception) {
            null
        }
    }
}

internal fun readStreamBounded(
    input: java.io.InputStream,
    maxBytes: Int,
): ByteArray? {
    val buffer = ByteArray(8192)
    val out = java.io.ByteArrayOutputStream()
    var total = 0
    while (true) {
        val read = input.read(buffer)
        if (read <= 0) break
        total += read
        if (total > maxBytes) {
            return null
        }
        out.write(buffer, 0, read)
    }
    return out.toByteArray()
}
