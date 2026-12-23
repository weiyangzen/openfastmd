package com.fastmd.mobile.document

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import com.fastmd.mobile.core.navigation.SafeCopyFilenamePolicy
import com.fastmd.mobile.core.navigation.SaveCopyTicket
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException

sealed interface SaveCopyWriteOutcome {
    data class Saved(
        val suggestedName: String,
        val byteCount: Int,
        val sha256: String,
        val displayLocation: String = suggestedName,
    ) : SaveCopyWriteOutcome

    data class Failed(
        val message: String,
        val cleanedUpPartialTarget: Boolean = false,
    ) : SaveCopyWriteOutcome
}

sealed interface ShareCopyPrepareOutcome {
    data class Ready(
        val shareIntent: Intent,
        val cachedFile: File,
        val suggestedName: String,
    ) : ShareCopyPrepareOutcome

    data class Failed(val message: String) : ShareCopyPrepareOutcome
}

/**
 * Neutral Open copy sink for Android:
 * - CreateDocument("text/html" / "application/pdf") with revision-scoped ticket & source overwrite protection.
 * - ACTION_SEND via private cache FileProvider URI with ClipData and temporary read grant.
 */
object AndroidSaveCopySink {
    private const val SHARE_CACHE_DIR = "shared_copies"
    private const val CACHE_EXPIRY_MILLIS = 5 * 60 * 1000L

    fun describeDestinationUri(context: Context, destinationUri: Uri, fallbackName: String): String {
        val docPath = runCatching {
            if (DocumentsContract.isDocumentUri(context, destinationUri)) {
                val docId = DocumentsContract.getDocumentId(destinationUri)
                docId.substringAfter(':', docId).trim('/').takeIf { it.isNotBlank() }
            } else {
                null
            }
        }.getOrNull()
        if (!docPath.isNullOrBlank()) return docPath

        val queriedName = runCatching {
            context.contentResolver.query(destinationUri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
        if (!queriedName.isNullOrBlank()) return queriedName

        return destinationUri.lastPathSegment?.substringAfter(':', "")?.takeIf { it.isNotBlank() } ?: fallbackName
    }

    fun renderDocumentPdfBytes(title: String, markdownSource: String): ByteArray {
        val pageWidth = 595
        val pageHeight = 842
        val margin = 44f
        val maxTextWidth = pageWidth - margin * 2
        val doc = PdfDocument()
        try {
            val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.BLACK
                textSize = 18f
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            }
            val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(24, 24, 24)
                textSize = 10.5f
                typeface = Typeface.MONOSPACE
            }

            val wrappedLines = buildList {
                for (rawLine in markdownSource.replace("\r\n", "\n").split('\n')) {
                    if (rawLine.isEmpty()) {
                        add("")
                        continue
                    }
                    var start = 0
                    while (start < rawLine.length) {
                        val count = bodyPaint.breakText(rawLine, start, rawLine.length, true, maxTextWidth, null)
                        val step = count.coerceAtLeast(1)
                        add(rawLine.substring(start, (start + step).coerceAtMost(rawLine.length)))
                        start += step
                    }
                }
            }

            var pageNumber = 1
            var page = doc.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNumber).create())
            var canvas = page.canvas
            var y = margin + 18f
            canvas.drawText(title.take(96), margin, y, titlePaint)
            y += 26f
            val lineHeight = 15f

            for (line in wrappedLines) {
                if (y > pageHeight - margin) {
                    doc.finishPage(page)
                    pageNumber += 1
                    page = doc.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNumber).create())
                    canvas = page.canvas
                    y = margin + lineHeight
                }
                if (line.isNotEmpty()) {
                    canvas.drawText(line, margin, y, bodyPaint)
                }
                y += lineHeight
            }
            doc.finishPage(page)

            val out = ByteArrayOutputStream()
            doc.writeTo(out)
            return out.toByteArray()
        } finally {
            doc.close()
        }
    }

    fun writeToCreatedDocument(
        context: Context,
        destinationUri: Uri,
        sourceUri: String?,
        ticket: SaveCopyTicket,
    ): SaveCopyWriteOutcome {
        if (SafeCopyFilenamePolicy.isSameTargetAsSource(destinationUri.toString(), sourceUri)) {
            return SaveCopyWriteOutcome.Failed("Copy destination cannot overwrite the active Markdown source.")
        }
        return try {
            val stream = context.contentResolver.openOutputStream(destinationUri, "w")
                ?: return SaveCopyWriteOutcome.Failed("Destination provider returned no writable stream.")
            stream.use { out ->
                out.write(ticket.bytes)
                out.flush()
            }
            val verifiedBytes = context.contentResolver.openInputStream(destinationUri)?.use { input ->
                readStreamBounded(input, SafeCopyFilenamePolicy.MAX_COPY_BYTES)
            }
            if (verifiedBytes != null && SafeCopyFilenamePolicy.sha256Hex(verifiedBytes) != ticket.sha256) {
                val cleaned = tryDeleteNewlyCreatedDocument(context, destinationUri)
                return SaveCopyWriteOutcome.Failed(
                    message = "Written copy verification failed.",
                    cleanedUpPartialTarget = cleaned,
                )
            }
            SaveCopyWriteOutcome.Saved(
                suggestedName = ticket.suggestedName,
                byteCount = ticket.bytes.size,
                sha256 = ticket.sha256,
                displayLocation = describeDestinationUri(context, destinationUri, ticket.suggestedName),
            )
        } catch (ex: SecurityException) {
            val cleaned = tryDeleteNewlyCreatedDocument(context, destinationUri)
            SaveCopyWriteOutcome.Failed(
                message = ex.message ?: "Permission denied while saving copy.",
                cleanedUpPartialTarget = cleaned,
            )
        } catch (ex: IOException) {
            val cleaned = tryDeleteNewlyCreatedDocument(context, destinationUri)
            SaveCopyWriteOutcome.Failed(
                message = ex.message ?: "Failed to save copy.",
                cleanedUpPartialTarget = cleaned,
            )
        }
    }

    fun prepareShareCopyIntent(
        context: Context,
        ticket: SaveCopyTicket,
        nowMillis: Long = System.currentTimeMillis(),
    ): ShareCopyPrepareOutcome {
        return try {
            val baseDir = File(context.cacheDir, SHARE_CACHE_DIR)
            cleanupExpiredCacheFiles(baseDir, nowMillis)
            val jobDir = File(baseDir, ticket.ticketId)
            if (!jobDir.exists() && !jobDir.mkdirs()) {
                return ShareCopyPrepareOutcome.Failed("Could not create private temporary share directory.")
            }
            val file = File(jobDir, ticket.suggestedName)
            file.writeBytes(ticket.bytes)

            val authority = "${context.packageName}.fileprovider"
            val contentUri = FileProvider.getUriForFile(context, authority, file)
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = ticket.mediaType
                putExtra(Intent.EXTRA_STREAM, contentUri)
                putExtra(Intent.EXTRA_SUBJECT, ticket.suggestedName)
                clipData = ClipData.newRawUri(ticket.suggestedName, contentUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(sendIntent, "Share Copy").apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            ShareCopyPrepareOutcome.Ready(
                shareIntent = chooser,
                cachedFile = file,
                suggestedName = ticket.suggestedName,
            )
        } catch (ex: Exception) {
            ShareCopyPrepareOutcome.Failed(ex.message ?: "Unable to prepare share copy.")
        }
    }

    fun cleanupExpiredCacheFiles(
        baseDir: File,
        nowMillis: Long = System.currentTimeMillis(),
    ) {
        if (!baseDir.exists()) return
        baseDir.listFiles()?.forEach { entry ->
            if (nowMillis - entry.lastModified() > CACHE_EXPIRY_MILLIS) {
                entry.deleteRecursively()
            }
        }
    }

    private fun tryDeleteNewlyCreatedDocument(context: Context, uri: Uri): Boolean =
        try {
            DocumentsContract.deleteDocument(context.contentResolver, uri)
        } catch (_: Exception) {
            false
        }
}
