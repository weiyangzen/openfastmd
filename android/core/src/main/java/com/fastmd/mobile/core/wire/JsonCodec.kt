package com.fastmd.mobile.core.wire

sealed interface JsonValue {
    data class ObjectValue(val entries: Map<String, JsonValue>) : JsonValue
    data class ArrayValue(val items: List<JsonValue>) : JsonValue
    data class StringValue(val value: String) : JsonValue
    data class NumberValue(val raw: String, val doubleValue: Double) : JsonValue {
        val exactLong: Long?
            get() {
                if (!doubleValue.isFinite() || doubleValue % 1.0 != 0.0) {
                    return null
                }
                if ('.' !in raw && 'e' !in raw && 'E' !in raw) {
                    return raw.toLongOrNull()
                }
                return if (doubleValue >= -9_007_199_254_740_991.0 && doubleValue <= 9_007_199_254_740_991.0) {
                    doubleValue.toLong()
                } else {
                    null
                }
            }
    }

    data class BooleanValue(val value: Boolean) : JsonValue
    data object NullValue : JsonValue
}

class JsonParseException(message: String) : IllegalArgumentException(message)

object JsonCodec {
    fun parse(text: String): JsonValue {
        val parser = Parser(text)
        val value = parser.parseValue()
        parser.skipWhitespace()
        if (!parser.isAtEnd) {
            throw JsonParseException("Unexpected trailing JSON content at index ${parser.index}.")
        }
        return value
    }

    fun stringify(value: JsonValue): String = buildString {
        appendJson(value, this)
    }

    private fun appendJson(value: JsonValue, out: StringBuilder) {
        when (value) {
            is JsonValue.ObjectValue -> {
                out.append('{')
                var first = true
                for ((k, v) in value.entries) {
                    if (!first) out.append(',')
                    first = false
                    appendEscapedString(k, out)
                    out.append(':')
                    appendJson(v, out)
                }
                out.append('}')
            }
            is JsonValue.ArrayValue -> {
                out.append('[')
                value.items.forEachIndexed { idx, item ->
                    if (idx > 0) out.append(',')
                    appendJson(item, out)
                }
                out.append(']')
            }
            is JsonValue.StringValue -> appendEscapedString(value.value, out)
            is JsonValue.NumberValue -> out.append(value.raw)
            is JsonValue.BooleanValue -> out.append(if (value.value) "true" else "false")
            JsonValue.NullValue -> out.append("null")
        }
    }

    private fun appendEscapedString(s: String, out: StringBuilder) {
        out.append('"')
        for (ch in s) {
            when (ch) {
                '"' -> out.append("\\\"")
                '\\' -> out.append("\\\\")
                '\b' -> out.append("\\b")
                '\u000C' -> out.append("\\f")
                '\n' -> out.append("\\n")
                '\r' -> out.append("\\r")
                '\t' -> out.append("\\t")
                else -> if (ch.code < 0x20) {
                    out.append("\\u")
                    out.append(ch.code.toString(16).padStart(4, '0'))
                } else {
                    out.append(ch)
                }
            }
        }
        out.append('"')
    }

    private class Parser(private val input: String) {
        var index: Int = 0
            private set

        val isAtEnd: Boolean
            get() = index >= input.length

        fun skipWhitespace() {
            while (index < input.length && input[index].isJsonWhitespace()) {
                index += 1
            }
        }

        fun parseValue(): JsonValue {
            skipWhitespace()
            if (isAtEnd) {
                throw JsonParseException("Unexpected end of JSON input.")
            }
            return when (input[index]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> JsonValue.StringValue(parseString())
                't' -> parseLiteral("true", JsonValue.BooleanValue(true))
                'f' -> parseLiteral("false", JsonValue.BooleanValue(false))
                'n' -> parseLiteral("null", JsonValue.NullValue)
                '-', in '0'..'9' -> parseNumber()
                else -> throw JsonParseException("Unexpected character '${input[index]}' at index $index.")
            }
        }

        private fun parseObject(): JsonValue.ObjectValue {
            index += 1 // '{'
            skipWhitespace()
            val map = linkedMapOf<String, JsonValue>()
            if (!isAtEnd && input[index] == '}') {
                index += 1
                return JsonValue.ObjectValue(map)
            }
            while (true) {
                skipWhitespace()
                if (isAtEnd || input[index] != '"') {
                    throw JsonParseException("Expected object key string at index $index.")
                }
                val key = parseString()
                skipWhitespace()
                if (isAtEnd || input[index] != ':') {
                    throw JsonParseException("Expected ':' after object key at index $index.")
                }
                index += 1
                map[key] = parseValue()
                skipWhitespace()
                if (isAtEnd) {
                    throw JsonParseException("Unterminated JSON object.")
                }
                when (input[index]) {
                    ',' -> index += 1
                    '}' -> {
                        index += 1
                        return JsonValue.ObjectValue(map)
                    }
                    else -> throw JsonParseException("Expected ',' or '}' in object at index $index.")
                }
            }
        }

        private fun parseArray(): JsonValue.ArrayValue {
            index += 1 // '['
            skipWhitespace()
            val items = mutableListOf<JsonValue>()
            if (!isAtEnd && input[index] == ']') {
                index += 1
                return JsonValue.ArrayValue(items)
            }
            while (true) {
                items += parseValue()
                skipWhitespace()
                if (isAtEnd) {
                    throw JsonParseException("Unterminated JSON array.")
                }
                when (input[index]) {
                    ',' -> index += 1
                    ']' -> {
                        index += 1
                        return JsonValue.ArrayValue(items)
                    }
                    else -> throw JsonParseException("Expected ',' or ']' in array at index $index.")
                }
            }
        }

        private fun parseString(): String {
            index += 1 // '"'
            val out = StringBuilder()
            while (index < input.length) {
                val ch = input[index]
                if (ch == '"') {
                    index += 1
                    return out.toString()
                }
                if (ch.code < 0x20) {
                    throw JsonParseException("Unescaped control char in JSON string at index $index.")
                }
                if (ch == '\\') {
                    index += 1
                    if (isAtEnd) {
                        throw JsonParseException("Unterminated escape sequence in JSON string.")
                    }
                    val esc = input[index]
                    index += 1
                    when (esc) {
                        '"', '\\', '/' -> out.append(esc)
                        'b' -> out.append('\b')
                        'f' -> out.append('\u000C')
                        'n' -> out.append('\n')
                        'r' -> out.append('\r')
                        't' -> out.append('\t')
                        'u' -> {
                            if (index + 4 > input.length) {
                                throw JsonParseException("Incomplete \\u escape at index $index.")
                            }
                            val hex = input.substring(index, index + 4)
                            val code = hex.toIntOrNull(16)
                                ?: throw JsonParseException("Invalid \\u hex '$hex' at index $index.")
                            out.append(code.toChar())
                            index += 4
                        }
                        else -> throw JsonParseException("Invalid JSON escape '\\$esc' at index ${index - 1}.")
                    }
                } else {
                    out.append(ch)
                    index += 1
                }
            }
            throw JsonParseException("Unterminated JSON string.")
        }

        private fun parseLiteral(literal: String, value: JsonValue): JsonValue {
            if (!input.regionMatches(index, literal, 0, literal.length)) {
                throw JsonParseException("Invalid literal at index $index.")
            }
            index += literal.length
            return value
        }

        private fun parseNumber(): JsonValue.NumberValue {
            val start = index
            if (input[index] == '-') {
                index += 1
            }
            if (isAtEnd || input[index] !in '0'..'9') {
                throw JsonParseException("Invalid JSON number at index $start.")
            }
            if (input[index] == '0') {
                index += 1
                if (!isAtEnd && input[index] in '0'..'9') {
                    throw JsonParseException("Leading zero in JSON number at index $start.")
                }
            } else {
                while (!isAtEnd && input[index] in '0'..'9') {
                    index += 1
                }
            }
            if (!isAtEnd && input[index] == '.') {
                index += 1
                if (isAtEnd || input[index] !in '0'..'9') {
                    throw JsonParseException("Invalid fraction in JSON number at index $start.")
                }
                while (!isAtEnd && input[index] in '0'..'9') {
                    index += 1
                }
            }
            if (!isAtEnd && (input[index] == 'e' || input[index] == 'E')) {
                index += 1
                if (!isAtEnd && (input[index] == '+' || input[index] == '-')) {
                    index += 1
                }
                if (isAtEnd || input[index] !in '0'..'9') {
                    throw JsonParseException("Invalid exponent in JSON number at index $start.")
                }
                while (!isAtEnd && input[index] in '0'..'9') {
                    index += 1
                }
            }
            val raw = input.substring(start, index)
            val d = raw.toDoubleOrNull()
                ?.takeIf { it.isFinite() }
                ?: throw JsonParseException("Non-finite JSON number '$raw'.")
            return JsonValue.NumberValue(raw, d)
        }

        private fun Char.isJsonWhitespace(): Boolean =
            this == ' ' || this == '\t' || this == '\n' || this == '\r'
    }
}
