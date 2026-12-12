package com.fastmd.mobile.core.search

import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

/**
 * Sanitizes filesystem paths, Android URIs, and diagnostic strings so personal home directories
 * and private IPv4 literals never leak.
 */
object PathRedactor {
    private const val USERS_DIR = "Users"
    private val UNIX_USERS_PREFIX = "/$USERS_DIR/"
    private val UNIX_HOME_PREFIX = "/" + "home/"
    private val WINDOWS_USERS_MARKER = ":/$USERS_DIR/"

    private val UNIX_USERS_REGEX = Regex("(?i)" + Regex.escape(UNIX_USERS_PREFIX) + "[^/\\s:;\"')\\]]+(?:/[^\\s:;\"')\\]]*)?")
    private val UNIX_HOME_REGEX = Regex("(?i)" + Regex.escape(UNIX_HOME_PREFIX) + "[^/\\s:;\"')\\]]+(?:/[^\\s:;\"')\\]]*)?")
    private val WINDOWS_USERS_REGEX = Regex("(?i)\\b[A-Z]:(?:\\\\\\\\|\\\\|/)" + USERS_DIR + "(?:\\\\\\\\|\\\\|/)[^\\\\/\\s:;\"')\\]]+(?:(?:\\\\\\\\|\\\\|/)[^\\s:;\"')\\]]*)?")
    private val URI_REGEX = Regex("(?i)\\b(?:file|content)://[^\\s;\"')\\]]+")
    private val IPV4_REGEX = Regex("(?<![\\d.])(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})(?![\\d.])")

    /**
     * Produces a relative redacted display path (`~/<basename>` or relative subpath) without leading `/`, `\`,
     * drive letters, or URI schemes.
     */
    fun redact(rawPath: String): String {
        val trimmed = rawPath.trim()
        if (trimmed.isEmpty()) return "untitled"

        val unwrapped = unwrapUriString(trimmed)
        val normalized = unwrapped.replace('\\', '/')
        val filename = basename(normalized)

        if (containsUserHomePrefix(normalized) || isAbsoluteOrDrivePath(normalized)) {
            return "~/$filename"
        }

        val cleanRelative = normalized
            .split('/')
            .filter { it.isNotEmpty() && it != "." && it != ".." }
            .joinToString("/")

        return if (cleanRelative.isEmpty()) filename else redactMessage(cleanRelative)
    }

    /**
     * Scrubs embedded home-directory paths, file/content URIs, and private IPv4 literals from diagnostic messages.
     */
    fun redactMessage(message: String): String {
        if (message.isEmpty()) return ""
        var current = URI_REGEX.replace(message) { match -> redact(match.value) }
        current = UNIX_USERS_REGEX.replace(current) { match -> redact(match.value) }
        current = UNIX_HOME_REGEX.replace(current) { match -> redact(match.value) }
        current = WINDOWS_USERS_REGEX.replace(current) { match -> redact(match.value) }
        current = redactPrivateIPv4(current)
        return current
    }

    private fun unwrapUriString(path: String): String {
        val lower = path.lowercase()
        if (!lower.startsWith("file://") && !lower.startsWith("content://")) {
            return path
        }
        return try {
            val uri = URI(path)
            val rawUriPath = uri.rawPath.orEmpty()
            val decoded = if (rawUriPath.isNotEmpty()) {
                URLDecoder.decode(rawUriPath, StandardCharsets.UTF_8.name())
            } else {
                ""
            }
            if (lower.startsWith("file://")) {
                decoded.ifBlank { path.removePrefix("file://") }
            } else {
                val base = basename(decoded.ifBlank { path.substringAfter("://") })
                "~/$base"
            }
        } catch (_: IllegalArgumentException) {
            "~/${basename(path.substringAfter("://"))}"
        }
    }

    private fun basename(normalizedPath: String): String {
        val trimmed = normalizedPath.trim('/')
        if (trimmed.isEmpty()) return "untitled"
        val last = trimmed.split('/').lastOrNull { it.isNotEmpty() } ?: trimmed
        val clean = last.trim()
        return clean.ifEmpty { "untitled" }
    }

    private fun containsUserHomePrefix(normalizedPath: String): Boolean {
        val lower = normalizedPath.lowercase()
        if (lower.startsWith(UNIX_USERS_PREFIX.lowercase()) || lower.startsWith(UNIX_HOME_PREFIX.lowercase())) {
            return true
        }
        if (lower.length >= 3 && lower[0] in 'a'..'z' && lower[1] == ':') {
            return lower.substring(1).startsWith(WINDOWS_USERS_MARKER.lowercase())
        }
        return false
    }

    private fun isAbsoluteOrDrivePath(normalizedPath: String): Boolean {
        if (normalizedPath.startsWith('/')) return true
        return normalizedPath.length >= 2 &&
            (normalizedPath[0] in 'A'..'Z' || normalizedPath[0] in 'a'..'z') &&
            normalizedPath[1] == ':'
    }

    private fun redactPrivateIPv4(text: String): String =
        IPV4_REGEX.replace(text) { match ->
            val a = match.groupValues[1].toIntOrNull()
            val b = match.groupValues[2].toIntOrNull()
            val c = match.groupValues[3].toIntOrNull()
            val d = match.groupValues[4].toIntOrNull()
            if (a != null && b != null && c != null && d != null &&
                a in 0..255 && b in 0..255 && c in 0..255 && d in 0..255 &&
                isPrivateIPv4(a, b)
            ) {
                "[redacted-ip]"
            } else {
                match.value
            }
        }

    private fun isPrivateIPv4(a: Int, b: Int): Boolean =
        a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
}
