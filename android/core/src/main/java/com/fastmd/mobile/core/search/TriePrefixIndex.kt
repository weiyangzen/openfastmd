package com.fastmd.mobile.core.search

import java.util.TreeMap

/**
 * Deterministic offline prefix tree (Trie) storing indexed vocabulary terms.
 */
class TriePrefixIndex(terms: Iterable<String> = emptyList()) {
    private class Node {
        val children = TreeMap<Int, Int>()
        var isTerminal: Boolean = false
    }

    private val nodes = mutableListOf(Node())

    var termCount: Int = 0
        private set

    val isEmpty: Boolean
        get() = termCount == 0

    init {
        insertAll(terms)
    }

    fun insert(term: String) {
        if (term.isEmpty()) return
        var nodeIndex = 0
        var offset = 0
        while (offset < term.length) {
            val cp = term.codePointAt(offset)
            val charCount = Character.charCount(cp)
            val existing = nodes[nodeIndex].children[cp]
            nodeIndex = if (existing != null) {
                existing
            } else {
                val nextIndex = nodes.size
                nodes += Node()
                nodes[nodeIndex].children[cp] = nextIndex
                nextIndex
            }
            offset += charCount
        }
        if (!nodes[nodeIndex].isTerminal) {
            nodes[nodeIndex].isTerminal = true
            termCount += 1
        }
    }

    fun insertAll(terms: Iterable<String>) {
        for (term in terms) {
            insert(term)
        }
    }

    fun contains(term: String): Boolean {
        val nodeIndex = findNode(term) ?: return false
        return nodes[nodeIndex].isTerminal
    }

    fun termsWithPrefix(prefix: String): List<String> {
        if (prefix.isEmpty()) return emptyList()
        val nodeIndex = findNode(prefix) ?: return emptyList()
        val results = mutableListOf<String>()
        val buffer = StringBuilder(prefix)
        collectTerms(nodeIndex, buffer, results)
        return results
    }

    fun allTerms(): List<String> {
        val results = mutableListOf<String>()
        val buffer = StringBuilder()
        collectTerms(0, buffer, results)
        return results
    }

    private fun findNode(key: String): Int? {
        if (key.isEmpty()) return null
        var nodeIndex = 0
        var offset = 0
        while (offset < key.length) {
            val cp = key.codePointAt(offset)
            val charCount = Character.charCount(cp)
            nodeIndex = nodes[nodeIndex].children[cp] ?: return null
            offset += charCount
        }
        return nodeIndex
    }

    private fun collectTerms(
        nodeIndex: Int,
        buffer: StringBuilder,
        results: MutableList<String>,
    ) {
        val node = nodes[nodeIndex]
        if (node.isTerminal) {
            results += buffer.toString()
        }
        for ((cp, childIndex) in node.children) {
            val savedLength = buffer.length
            buffer.appendCodePoint(cp)
            collectTerms(childIndex, buffer, results)
            buffer.setLength(savedLength)
        }
    }

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is TriePrefixIndex) return false
        return termCount == other.termCount && allTerms() == other.allTerms()
    }

    override fun hashCode(): Int = allTerms().hashCode()
}
