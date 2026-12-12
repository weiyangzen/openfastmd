package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.wire.JsonValue
import kotlin.math.ln

data class SearchDocumentInput(
    val id: String,
    val title: String,
    val body: String,
)

data class SearchHit(
    val id: String,
    val score: Double,
)

data class BM25Parameters(
    val k1: Double = 1.2,
    val b: Double = 0.75,
    val tieEpsilon: Double = 1e-9,
) {
    companion object {
        val Standard = BM25Parameters()
    }
}

/**
 * Deterministic offline BM25 + Trie prefix search index matching the cross-language ranking specification.
 */
class BM25SearchIndex private constructor(
    val parameters: BM25Parameters,
    private val documentIds: List<String>,
    private val documentLengths: Map<String, Int>,
    private val termFrequenciesByDoc: Map<String, Map<String, Int>>,
    private val documentFrequencies: Map<String, Int>,
    val trie: TriePrefixIndex,
    val averageDocumentLength: Double,
) {
    val documentCount: Int
        get() = documentIds.size

    val vocabularyCount: Int
        get() = trie.termCount

    fun score(term: String, documentId: String): Double {
        if (documentCount == 0 || averageDocumentLength <= 0.0) return 0.0
        val tf = termFrequenciesByDoc[documentId]?.get(term) ?: return 0.0
        if (tf <= 0) return 0.0
        val df = documentFrequencies[term] ?: return 0.0
        val dl = documentLengths[documentId] ?: return 0.0

        val n = documentCount.toDouble()
        val idf = ln(1.0 + (n - df + 0.5) / (df + 0.5))
        val tfDouble = tf.toDouble()
        val k1 = parameters.k1
        val b = parameters.b
        val denom = tfDouble + k1 * (1.0 - b + b * dl.toDouble() / averageDocumentLength)
        return idf * (tfDouble * (k1 + 1.0)) / denom
    }

    fun query(text: String, limit: Int = 5): List<SearchHit> {
        if (documentCount == 0 || averageDocumentLength <= 0.0 || limit <= 0) {
            return emptyList()
        }

        val parsed = SearchTokenizer.parseQuery(text)
        if (parsed.fullTerms.isEmpty() && parsed.prefix == null) {
            return emptyList()
        }

        val expandedPrefixTerms = parsed.prefix?.let { trie.termsWithPrefix(it) }.orEmpty()
        if (parsed.fullTerms.isEmpty() && expandedPrefixTerms.isEmpty()) {
            return emptyList()
        }

        val scored = ArrayList<SearchHit>(documentIds.size)
        for (docId in documentIds) {
            var total = 0.0
            for (term in parsed.fullTerms) {
                total += score(term, docId)
            }
            if (expandedPrefixTerms.isNotEmpty()) {
                var bestPrefix = 0.0
                for (candidate in expandedPrefixTerms) {
                    val s = score(candidate, docId)
                    if (s > bestPrefix) {
                        bestPrefix = s
                    }
                }
                total += bestPrefix
            }
            if (total > 0.0) {
                scored += SearchHit(id = docId, score = total)
            }
        }

        return rankedTopK(scored, limit = limit, epsilon = parameters.tieEpsilon)
    }

    fun toJsonValue(): JsonValue.ObjectValue {
        val docLengthsJson = linkedMapOf<String, JsonValue>()
        for (id in documentIds) {
            val len = documentLengths[id] ?: 0
            docLengthsJson[id] = JsonValue.NumberValue(len.toString(), len.toDouble())
        }

        val dfJson = linkedMapOf<String, JsonValue>()
        for ((term, df) in documentFrequencies) {
            dfJson[term] = JsonValue.NumberValue(df.toString(), df.toDouble())
        }

        val tfByDocJson = linkedMapOf<String, JsonValue>()
        for (id in documentIds) {
            val tfMap = linkedMapOf<String, JsonValue>()
            for ((term, count) in termFrequenciesByDoc[id].orEmpty()) {
                tfMap[term] = JsonValue.NumberValue(count.toString(), count.toDouble())
            }
            tfByDocJson[id] = JsonValue.ObjectValue(tfMap)
        }

        return JsonValue.ObjectValue(
            linkedMapOf(
                "schemaVersion" to JsonValue.NumberValue("1", 1.0),
                "k1" to JsonValue.NumberValue(parameters.k1.toString(), parameters.k1),
                "b" to JsonValue.NumberValue(parameters.b.toString(), parameters.b),
                "tieEpsilon" to JsonValue.NumberValue(parameters.tieEpsilon.toString(), parameters.tieEpsilon),
                "documentIds" to JsonValue.ArrayValue(documentIds.map { JsonValue.StringValue(it) }),
                "documentLengths" to JsonValue.ObjectValue(docLengthsJson),
                "documentFrequencies" to JsonValue.ObjectValue(dfJson),
                "termFrequenciesByDoc" to JsonValue.ObjectValue(tfByDocJson),
            ),
        )
    }

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is BM25SearchIndex) return false
        return parameters == other.parameters &&
            documentIds == other.documentIds &&
            documentLengths == other.documentLengths &&
            termFrequenciesByDoc == other.termFrequenciesByDoc &&
            documentFrequencies == other.documentFrequencies
    }

    override fun hashCode(): Int {
        var result = parameters.hashCode()
        result = 31 * result + documentIds.hashCode()
        result = 31 * result + documentLengths.hashCode()
        result = 31 * result + termFrequenciesByDoc.hashCode()
        result = 31 * result + documentFrequencies.hashCode()
        return result
    }

    companion object {
        operator fun invoke(
            documents: List<SearchDocumentInput> = emptyList(),
            parameters: BM25Parameters = BM25Parameters.Standard,
        ): BM25SearchIndex {
            val dedupedDocs = LinkedHashMap<String, SearchDocumentInput>()
            for (doc in documents) {
                dedupedDocs[doc.id] = doc
            }

            val orderedIds = dedupedDocs.keys.toList()
            val lengths = LinkedHashMap<String, Int>(orderedIds.size)
            val tfByDoc = LinkedHashMap<String, Map<String, Int>>(orderedIds.size)
            val df = LinkedHashMap<String, Int>()
            val trie = TriePrefixIndex()
            var totalLength = 0L

            for (docId in orderedIds) {
                val doc = dedupedDocs.getValue(docId)
                // Tokenize title and body separately so CJK boundaries never fuse across title/body.
                val tokens = SearchTokenizer.tokenize(doc.title) + SearchTokenizer.tokenize(doc.body)
                lengths[docId] = tokens.size
                totalLength += tokens.size

                val tf = LinkedHashMap<String, Int>()
                for (token in tokens) {
                    tf[token] = (tf[token] ?: 0) + 1
                }
                tfByDoc[docId] = tf

                for (term in tf.keys) {
                    df[term] = (df[term] ?: 0) + 1
                    trie.insert(term)
                }
            }

            val avgdl = if (orderedIds.isEmpty()) 0.0 else totalLength.toDouble() / orderedIds.size.toDouble()
            return BM25SearchIndex(
                parameters = parameters,
                documentIds = orderedIds,
                documentLengths = lengths,
                termFrequenciesByDoc = tfByDoc,
                documentFrequencies = df,
                trie = trie,
                averageDocumentLength = avgdl,
            )
        }

        fun fromJsonValue(value: JsonValue): BM25SearchIndex {
            val obj = value as? JsonValue.ObjectValue
                ?: throw IllegalArgumentException("Expected BM25SearchIndex JSON object.")
            val entries = obj.entries
            val k1 = (entries["k1"] as? JsonValue.NumberValue)?.doubleValue ?: 1.2
            val b = (entries["b"] as? JsonValue.NumberValue)?.doubleValue ?: 0.75
            val tieEpsilon = (entries["tieEpsilon"] as? JsonValue.NumberValue)?.doubleValue ?: 1e-9

            val ids = (entries["documentIds"] as? JsonValue.ArrayValue)?.items?.map { item ->
                (item as? JsonValue.StringValue)?.value
                    ?: throw IllegalArgumentException("Expected string document id.")
            }.orEmpty()

            val lengthsObj = (entries["documentLengths"] as? JsonValue.ObjectValue)?.entries.orEmpty()
            val lengths = LinkedHashMap<String, Int>(ids.size)
            var totalLength = 0L
            for (id in ids) {
                val len = (lengthsObj[id] as? JsonValue.NumberValue)?.exactLong?.toInt() ?: 0
                lengths[id] = len
                totalLength += len
            }

            val dfObj = (entries["documentFrequencies"] as? JsonValue.ObjectValue)?.entries.orEmpty()
            val df = LinkedHashMap<String, Int>(dfObj.size)
            val trie = TriePrefixIndex()
            for ((term, countVal) in dfObj) {
                val count = (countVal as? JsonValue.NumberValue)?.exactLong?.toInt() ?: continue
                df[term] = count
                trie.insert(term)
            }

            val tfRoot = (entries["termFrequenciesByDoc"] as? JsonValue.ObjectValue)?.entries.orEmpty()
            val tfByDoc = LinkedHashMap<String, Map<String, Int>>(ids.size)
            for (id in ids) {
                val rawTf = (tfRoot[id] as? JsonValue.ObjectValue)?.entries.orEmpty()
                val tf = LinkedHashMap<String, Int>(rawTf.size)
                for ((term, countVal) in rawTf) {
                    val count = (countVal as? JsonValue.NumberValue)?.exactLong?.toInt() ?: continue
                    tf[term] = count
                }
                tfByDoc[id] = tf
            }

            val avgdl = if (ids.isEmpty()) 0.0 else totalLength.toDouble() / ids.size.toDouble()
            return BM25SearchIndex(
                parameters = BM25Parameters(k1 = k1, b = b, tieEpsilon = tieEpsilon),
                documentIds = ids,
                documentLengths = lengths,
                termFrequenciesByDoc = tfByDoc,
                documentFrequencies = df,
                trie = trie,
                averageDocumentLength = avgdl,
            )
        }

        private fun rankedTopK(
            hits: List<SearchHit>,
            limit: Int,
            epsilon: Double,
        ): List<SearchHit> {
            if (hits.isEmpty()) return emptyList()

            val exactSorted = hits.sortedWith(
                compareByDescending<SearchHit> { it.score }.thenBy { it.id },
            )

            val result = ArrayList<SearchHit>(minOf(limit, exactSorted.size))
            var groupStart = 0
            while (groupStart < exactSorted.size) {
                val anchorScore = exactSorted[groupStart].score
                var groupEnd = groupStart + 1
                while (groupEnd < exactSorted.size && (anchorScore - exactSorted[groupEnd].score) <= epsilon) {
                    groupEnd += 1
                }
                if (groupEnd - groupStart == 1) {
                    result += exactSorted[groupStart]
                } else {
                    val tieSorted = exactSorted.subList(groupStart, groupEnd).sortedBy { it.id }
                    result.addAll(tieSorted)
                }
                groupStart = groupEnd
            }

            return if (result.size <= limit) result else result.subList(0, limit)
        }
    }
}
