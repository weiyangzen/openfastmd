package com.fastmd.mobile.core.wire

enum class WireKind(val wireValue: String) {
    SourcePatch("sourcePatch"),
    Fingerprint("fingerprint"),
    DocumentEdit("documentEdit"),
    SaveRequest("saveRequest"),
    SaveResult("saveResult"),
    DocumentOpened("documentOpened"),
    AppDataRequest("appDataRequest"),
    RecentLedger("recentLedger"),
    BridgeMessage("bridgeMessage");

    companion object {
        fun fromWire(value: String): WireKind? = entries.firstOrNull { it.wireValue == value }
    }
}

data class WireValidationResult(
    val ok: Boolean,
    val errors: List<String>,
)

class WireCodecException(val errors: List<String>) :
    IllegalArgumentException(errors.joinToString("; "))

data class WireFingerprint(
    val mtimeMs: Double,
    val byteSize: Long,
)

data class WireDocumentEdit(
    val startLine: Int,
    val endLine: Int,
    val lines: List<String>,
)

data class WireSaveRequest(
    val documentId: String,
    val expectedFingerprint: WireFingerprint,
    val edit: WireDocumentEdit,
)

enum class WireSaveStatus(val wireValue: String) {
    Saved("saved"),
    Conflict("conflict"),
    Rejected("rejected");

    companion object {
        fun fromWire(value: String): WireSaveStatus? = entries.firstOrNull { it.wireValue == value }
    }
}

data class WireSaveResult(
    val documentId: String,
    val status: WireSaveStatus,
    val fingerprint: WireFingerprint? = null,
    val message: String? = null,
)

enum class WireOpenVia(val wireValue: String) {
    Space("space"),
    OpenWith("open-with"),
    Picker("picker"),
    Share("share"),
    ExplicitPath("explicit-path");

    companion object {
        fun fromWire(value: String): WireOpenVia? = entries.firstOrNull { it.wireValue == value }
    }
}

data class WireDocumentOpened(
    val documentId: String,
    val displayName: String,
    val redactedPath: String,
    val openedAt: String,
    val via: WireOpenVia,
)

enum class WireAppDataOp(val wireValue: String) {
    Get("get"),
    Put("put"),
    Delete("delete"),
    Clear("clear");

    companion object {
        fun fromWire(value: String): WireAppDataOp? = entries.firstOrNull { it.wireValue == value }
    }
}

data class WireAppDataRequest(
    val op: WireAppDataOp,
    val key: String? = null,
    val value: String? = null,
)

data class WireRecentLedgerEntry(
    val entryId: String,
    val displayName: String,
    val redactedPath: String,
    val lastOpenedAt: String,
    val missing: Boolean,
)

data class WireRecentLedger(
    val entries: List<WireRecentLedgerEntry>,
)

enum class WireBridgeMessageKind(val wireValue: String) {
    Request("request"),
    Response("response"),
    Event("event");

    companion object {
        fun fromWire(value: String): WireBridgeMessageKind? = entries.firstOrNull { it.wireValue == value }
    }
}

data class WireBridgeMessage(
    val v: Int = 1,
    val id: String,
    val kind: WireBridgeMessageKind,
    val type: String,
    val payload: JsonValue.ObjectValue,
)

object WireFormatCodec {
    private val SAVE_STATUSES = setOf("saved", "conflict", "rejected")
    private val OPEN_VIAS = setOf("space", "open-with", "picker", "share", "explicit-path")
    private val APPDATA_OPS = setOf("get", "put", "delete", "clear")
    private val BRIDGE_KINDS = setOf("request", "response", "event")
    private val APPDATA_KEY_RE = Regex("^[a-z0-9][a-z0-9._-]{0,63}$")
    private val ISO_UTC_RE = Regex("^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(?:\\.\\d{1,9})?Z$")

    fun validate(kind: WireKind, value: JsonValue): WireValidationResult =
        validate(kind.wireValue, value)

    fun validate(kind: String, value: JsonValue): WireValidationResult {
        val wireKind = WireKind.fromWire(kind)
            ?: return WireValidationResult(ok = false, errors = listOf("unknown wire kind: $kind"))
        val errors = mutableListOf<String>()
        when (wireKind) {
            WireKind.SourcePatch -> validateSourcePatch(value, kind, errors)
            WireKind.Fingerprint -> validateFingerprint(value, kind, errors)
            WireKind.DocumentEdit -> validateDocumentEdit(value, kind, errors)
            WireKind.SaveRequest -> validateSaveRequest(value, kind, errors)
            WireKind.SaveResult -> validateSaveResult(value, kind, errors)
            WireKind.DocumentOpened -> validateDocumentOpened(value, kind, errors)
            WireKind.AppDataRequest -> validateAppDataRequest(value, kind, errors)
            WireKind.RecentLedger -> validateRecentLedger(value, kind, errors)
            WireKind.BridgeMessage -> validateBridgeMessage(value, kind, errors)
        }
        return WireValidationResult(ok = errors.isEmpty(), errors = errors)
    }

    fun validateJson(kind: WireKind, json: String): WireValidationResult =
        validateJson(kind.wireValue, json)

    fun validateJson(kind: String, json: String): WireValidationResult {
        val parsed = try {
            JsonCodec.parse(json)
        } catch (e: JsonParseException) {
            return WireValidationResult(ok = false, errors = listOf("invalid JSON: ${e.message}"))
        }
        return validate(kind, parsed)
    }

    fun encodeSaveResult(result: WireSaveResult): String {
        val map = linkedMapOf<String, JsonValue>(
            "documentId" to JsonValue.StringValue(result.documentId),
            "status" to JsonValue.StringValue(result.status.wireValue),
        )
        result.fingerprint?.let { fp ->
            map["fingerprint"] = JsonValue.ObjectValue(
                linkedMapOf(
                    "mtimeMs" to JsonValue.NumberValue(formatNumber(fp.mtimeMs), fp.mtimeMs),
                    "byteSize" to JsonValue.NumberValue(fp.byteSize.toString(), fp.byteSize.toDouble()),
                ),
            )
        }
        result.message?.let { map["message"] = JsonValue.StringValue(it) }
        val jsonObj = JsonValue.ObjectValue(map)
        val check = validate(WireKind.SaveResult, jsonObj)
        if (!check.ok) throw WireCodecException(check.errors)
        return JsonCodec.stringify(jsonObj)
    }

    fun decodeSaveResult(json: String): WireSaveResult {
        val parsed = JsonCodec.parse(json)
        val check = validate(WireKind.SaveResult, parsed)
        if (!check.ok) throw WireCodecException(check.errors)
        val entries = (parsed as JsonValue.ObjectValue).entries
        val fp = (entries["fingerprint"] as? JsonValue.ObjectValue)?.let { fpObj ->
            WireFingerprint(
                mtimeMs = (fpObj.entries["mtimeMs"] as JsonValue.NumberValue).doubleValue,
                byteSize = (fpObj.entries["byteSize"] as JsonValue.NumberValue).exactLong!!,
            )
        }
        return WireSaveResult(
            documentId = (entries["documentId"] as JsonValue.StringValue).value,
            status = WireSaveStatus.fromWire((entries["status"] as JsonValue.StringValue).value)!!,
            fingerprint = fp,
            message = (entries["message"] as? JsonValue.StringValue)?.value,
        )
    }

    fun encodeBridgeMessage(message: WireBridgeMessage): String {
        val jsonObj = JsonValue.ObjectValue(
            linkedMapOf(
                "v" to JsonValue.NumberValue(message.v.toString(), message.v.toDouble()),
                "id" to JsonValue.StringValue(message.id),
                "kind" to JsonValue.StringValue(message.kind.wireValue),
                "type" to JsonValue.StringValue(message.type),
                "payload" to message.payload,
            ),
        )
        val check = validate(WireKind.BridgeMessage, jsonObj)
        if (!check.ok) throw WireCodecException(check.errors)
        return JsonCodec.stringify(jsonObj)
    }

    fun decodeBridgeMessage(json: String): WireBridgeMessage {
        val parsed = JsonCodec.parse(json)
        val check = validate(WireKind.BridgeMessage, parsed)
        if (!check.ok) throw WireCodecException(check.errors)
        val entries = (parsed as JsonValue.ObjectValue).entries
        return WireBridgeMessage(
            v = (entries["v"] as JsonValue.NumberValue).exactLong!!.toInt(),
            id = (entries["id"] as JsonValue.StringValue).value,
            kind = WireBridgeMessageKind.fromWire((entries["kind"] as JsonValue.StringValue).value)!!,
            type = (entries["type"] as JsonValue.StringValue).value,
            payload = entries["payload"] as JsonValue.ObjectValue,
        )
    }

    private fun formatNumber(value: Double): String =
        if (value % 1.0 == 0.0 && value >= -9_007_199_254_740_991.0 && value <= 9_007_199_254_740_991.0) {
            value.toLong().toString()
        } else {
            value.toString()
        }

    private fun expectObject(
        value: JsonValue,
        allowedKeys: Set<String>,
        path: String,
        errors: MutableList<String>,
    ): Map<String, JsonValue>? {
        val obj = value as? JsonValue.ObjectValue ?: run {
            errors += "$path: expected plain object"
            return null
        }
        for (key in obj.entries.keys) {
            if (key !in allowedKeys) {
                errors += "$path: unknown key \"$key\""
            }
        }
        return obj.entries
    }

    private fun checkNonEmptyString(
        obj: Map<String, JsonValue>,
        key: String,
        path: String,
        errors: MutableList<String>,
    ) {
        val str = (obj[key] as? JsonValue.StringValue)?.value
        if (str.isNullOrEmpty()) {
            errors += "$path.$key: expected non-empty string"
        }
    }

    private fun checkIntMin(
        obj: Map<String, JsonValue>,
        key: String,
        min: Long,
        path: String,
        errors: MutableList<String>,
    ): Long? {
        val num = (obj[key] as? JsonValue.NumberValue)?.exactLong
        if (num == null || num < min) {
            errors += "$path.$key: expected integer >= $min"
            return null
        }
        return num
    }

    private fun checkNumberMin(
        obj: Map<String, JsonValue>,
        key: String,
        min: Double,
        path: String,
        errors: MutableList<String>,
    ) {
        val num = (obj[key] as? JsonValue.NumberValue)?.doubleValue
        if (num == null || !num.isFinite() || num < min) {
            errors += "$path.$key: expected finite number >= $min"
        }
    }

    private fun checkEnum(
        obj: Map<String, JsonValue>,
        key: String,
        allowed: Set<String>,
        path: String,
        errors: MutableList<String>,
    ): String? {
        val value = (obj[key] as? JsonValue.StringValue)?.value
        if (value == null || value !in allowed) {
            errors += "$path.$key: invalid enum"
            return null
        }
        return value
    }

    private fun checkRedactedPath(
        obj: Map<String, JsonValue>,
        path: String,
        errors: MutableList<String>,
    ) {
        val value = (obj["redactedPath"] as? JsonValue.StringValue)?.value
        if (value.isNullOrEmpty()) {
            errors += "$path.redactedPath: expected non-empty string"
            return
        }
        val hasDrivePrefix = value.length >= 2 &&
            ((value[0] in 'A'..'Z') || (value[0] in 'a'..'z')) &&
            value[1] == ':'
        if (value.startsWith('/') || value.startsWith('\\') || hasDrivePrefix) {
            errors += "$path.redactedPath: must be relative"
        }
    }

    private fun checkIsoUtc(
        obj: Map<String, JsonValue>,
        key: String,
        path: String,
        errors: MutableList<String>,
    ) {
        val value = (obj[key] as? JsonValue.StringValue)?.value ?: run {
            errors += "$path.$key: expected ISO-8601 UTC string"
            return
        }
        val match = ISO_UTC_RE.matchEntire(value) ?: run {
            errors += "$path.$key: must match ISO-8601 UTC"
            return
        }
        val year = match.groupValues[1].toInt()
        val month = match.groupValues[2].toInt()
        val day = match.groupValues[3].toInt()
        val hour = match.groupValues[4].toInt()
        val minute = match.groupValues[5].toInt()
        val second = match.groupValues[6].toInt()
        val isLeap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
        val daysInMonth = intArrayOf(31, if (isLeap) 29 else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
        if (month !in 1..12 || day !in 1..daysInMonth[month - 1] || hour !in 0..23 || minute !in 0..59 || second !in 0..59) {
            errors += "$path.$key: invalid calendar timestamp"
        }
    }

    private fun validateFingerprint(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("mtimeMs", "byteSize"), path, errors) ?: return
        checkNumberMin(obj, "mtimeMs", 0.0, path, errors)
        checkIntMin(obj, "byteSize", 0L, path, errors)
    }

    private fun validateDocumentEdit(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("startLine", "endLine", "lines"), path, errors) ?: return
        val start = checkIntMin(obj, "startLine", 1L, path, errors)
        val end = checkIntMin(obj, "endLine", 1L, path, errors)
        if (start != null && end != null && end < start) {
            errors += "$path.endLine: must be >= startLine"
        }
        val lines = obj["lines"] as? JsonValue.ArrayValue
        if (lines == null || lines.items.any { it !is JsonValue.StringValue }) {
            errors += "$path.lines: expected string[]"
        }
    }

    private fun validateSourcePatch(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("fenceIndex", "mallard", "source"), path, errors) ?: return
        checkIntMin(obj, "fenceIndex", 0L, path, errors)
        val mallard = obj["mallard"]
        val source = obj["source"]
        if (mallard == null && source == null) {
            errors += "$path: requires mallard or source"
        }
        if (mallard != null && mallard !is JsonValue.ObjectValue) {
            errors += "$path.mallard: expected plain object"
        }
        if (source != null) {
            validateDocumentEdit(source, "$path.source", errors)
        }
    }

    private fun validateSaveRequest(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("documentId", "expectedFingerprint", "edit"), path, errors) ?: return
        checkNonEmptyString(obj, "documentId", path, errors)
        val fp = obj["expectedFingerprint"]
        if (fp == null) {
            errors += "$path.expectedFingerprint: required"
        } else {
            validateFingerprint(fp, "$path.expectedFingerprint", errors)
        }
        val edit = obj["edit"]
        if (edit == null) {
            errors += "$path.edit: required"
        } else {
            validateDocumentEdit(edit, "$path.edit", errors)
        }
    }

    private fun validateSaveResult(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("documentId", "status", "fingerprint", "message"), path, errors) ?: return
        checkNonEmptyString(obj, "documentId", path, errors)
        val status = checkEnum(obj, "status", SAVE_STATUSES, path, errors)
        val fp = obj["fingerprint"]
        if (fp != null) {
            validateFingerprint(fp, "$path.fingerprint", errors)
        } else if (status == "saved") {
            errors += "$path.fingerprint: required when saved"
        }
        val msg = obj["message"]
        if (msg != null && msg !is JsonValue.StringValue) {
            errors += "$path.message: expected string"
        }
    }

    private fun validateDocumentOpened(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("documentId", "displayName", "redactedPath", "openedAt", "via"), path, errors) ?: return
        checkNonEmptyString(obj, "documentId", path, errors)
        checkNonEmptyString(obj, "displayName", path, errors)
        checkRedactedPath(obj, path, errors)
        checkIsoUtc(obj, "openedAt", path, errors)
        checkEnum(obj, "via", OPEN_VIAS, path, errors)
    }

    private fun validateAppDataRequest(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("op", "key", "value"), path, errors) ?: return
        val op = checkEnum(obj, "op", APPDATA_OPS, path, errors)
        val key = obj["key"]
        if (key != null) {
            val s = (key as? JsonValue.StringValue)?.value
            if (s == null || !APPDATA_KEY_RE.matches(s)) {
                errors += "$path.key: invalid key format"
            }
        } else if (op != "clear") {
            errors += "$path.key: required"
        }
        val rawVal = obj["value"]
        if (rawVal != null) {
            if (rawVal !is JsonValue.StringValue) {
                errors += "$path.value: expected string"
            }
        } else if (op == "put") {
            errors += "$path.value: required for put"
        }
    }

    private fun validateRecentLedger(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("entries"), path, errors) ?: return
        val entries = obj["entries"] as? JsonValue.ArrayValue ?: run {
            errors += "$path.entries: expected array"
            return
        }
        entries.items.forEachIndexed { idx, item ->
            val ePath = "$path.entries[$idx]"
            val entry = expectObject(item, setOf("entryId", "displayName", "redactedPath", "lastOpenedAt", "missing"), ePath, errors)
                ?: return@forEachIndexed
            checkNonEmptyString(entry, "entryId", ePath, errors)
            checkNonEmptyString(entry, "displayName", ePath, errors)
            checkRedactedPath(entry, ePath, errors)
            checkIsoUtc(entry, "lastOpenedAt", ePath, errors)
            if (entry["missing"] !is JsonValue.BooleanValue) {
                errors += "$ePath.missing: required boolean"
            }
        }
    }

    private fun validateBridgeMessage(value: JsonValue, path: String, errors: MutableList<String>) {
        val obj = expectObject(value, setOf("v", "id", "kind", "type", "payload"), path, errors) ?: return
        val v = (obj["v"] as? JsonValue.NumberValue)?.exactLong
        if (v != 1L) {
            errors += "$path.v: expected integer 1"
        }
        checkNonEmptyString(obj, "id", path, errors)
        checkEnum(obj, "kind", BRIDGE_KINDS, path, errors)
        checkNonEmptyString(obj, "type", path, errors)
        if (obj["payload"] !is JsonValue.ObjectValue) {
            errors += "$path.payload: expected object"
        }
    }
}
