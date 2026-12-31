package com.bakenative

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CharacterCodingException

/**
 * What a `file:` address means, and the address of a path: WHATWG URL, but an address that could reach another file
 * than the one it was made for is refused, with an [IllegalArgumentException] that says what to write. Native modules
 * read and write their addresses here. `tests/conformance/file-address/cases.json` has the cases of every host; the Rust hosts have the same
 * in `bake-services/src/file_address.rs`.
 */
object BakeFileAddress {
    internal class Refused(override val message: String) : IllegalArgumentException(message)

    /** Whether [text] starts with the scheme `file:`. [path] says whether it is a good address. */
    fun isAddress(text: String): Boolean = hasAt(text, start(text), "file:")

    /** Whether [word], in small letters, stands in [text] at [at]. Ignores case in ASCII only: `ignoreCase` takes `ı` for an `i`. */
    private fun hasAt(text: String, at: Int, word: String): Boolean = text.length >= at + word.length &&
        word.indices.all { text[at + it] == word[it] || (text[at + it] in 'A'..'Z' && text[at + it] + 32 == word[it]) }

    /** The URL parser drops spaces and control characters before an address. No other file can be meant by them. */
    private fun start(address: String): Int {
        var i = 0
        while (i < address.length && address[i] <= ' ') i += 1
        return i
    }

    /** The URL standard reads half of a surrogate pair as U+FFFD. `toByteArray` would write `?`, which is another name. */
    private fun wholeLetters(address: String): String {
        if (address.none(Char::isSurrogate)) return address
        val text = StringBuilder(address)
        var i = 0
        while (i < text.length) {
            if (i + 1 < text.length && Character.isSurrogatePair(text[i], text[i + 1])) {
                i += 2
                continue
            }
            if (text[i].isSurrogate()) text.setCharAt(i, '\uFFFD')
            i += 1
        }
        return text.toString()
    }

    /** The path that the `file:` address [source] names. One without `%` and dot segments is only cut. */
    fun path(source: String): String {
        if (!isAddress(source)) throw Refused("not a file: address")
        val address = wholeLetters(source.substring(start(source)))
        for (i in 5 until address.length) {
            when (address[i]) {
                '#', '?' -> throw Refused("write # as %23, ? as %3F")
                '\\' -> throw Refused("write \\ as %5C")
                // The URL parser drops these without a word.
                '\t' -> throw Refused("write a tab as %09")
                '\n' -> throw Refused("write a line break as %0A")
                '\r' -> throw Refused("write a line break as %0D")
                '\u0000' -> throw Refused("a name cannot have a NUL (%00)")
            }
        }
        if (address.length > 5 && address.last() <= ' ') throw Refused("write a space at the end as %20")

        val path = address.substring(pathStart(address))
        if ('%' !in path && "/." !in path && '|' !in path) return path
        val names = ArrayList<String>()
        var drive = false
        val segments = path.substring(1).split('/')
        segments.forEachIndexed { i, segment ->
            // The URL standard finds the dots before it decodes a name.
            val dots = if ('%' in segment) segment.replace("%2E", ".", ignoreCase = true) else segment
            when {
                dots == "." || dots == ".." -> {
                    val keeps = if (drive) 1 else 0
                    if (dots.length == 2 && names.size > keeps) names.removeAt(names.lastIndex)
                    if (i == segments.lastIndex) names.add("")
                }
                names.isEmpty() && isDrive(segment) -> {
                    names.add("${segment[0]}:")
                    drive = true
                }
                else -> names.add(decode(segment))
            }
        }
        return names.joinToString("/", prefix = "/")
    }

    /** The `file:` address of [path], or an [IllegalArgumentException] that says why there is none. */
    fun address(path: String): String {
        if (!path.startsWith('/')) throw Refused("write an absolute path")
        if ('\u0000' in path) throw Refused("a name cannot have a NUL")
        if ("/." in path && path.split('/').any { it == "." || it == ".." }) {
            throw Refused("write the path without . or .. in it")
        }
        val bytes = try {
            Charsets.UTF_8.newEncoder().encode(CharBuffer.wrap(path))
        } catch (_: CharacterCodingException) {
            throw Refused("$NOT_TEXT: $path")
        }
        val address = StringBuilder(path.length + 16).append("file://")
        while (bytes.hasRemaining()) {
            val byte = bytes.get().toInt() and 0xFF
            if (byte in 0x21..0x7E && byte.toChar() !in ENCODED) {
                address.append(byte.toChar())
            } else {
                address.append('%').append(HEX[byte shr 4]).append(HEX[byte and 15])
            }
        }
        return address.toString()
    }

    /**
     * What a native module gives to an app for [path]: its address, or the path itself when it has none, as one with
     * `..`, where a link can lead elsewhere. Every reader here takes both. A name that is no text has neither.
     */
    fun addressOrPath(path: String): String = try {
        address(path)
    } catch (refused: Refused) {
        if (refused.message.startsWith(NOT_TEXT)) throw refused
        path
    }

    private const val NOT_TEXT = "the path is not UTF-8 text"

    /**
     * What the URL standard encodes in a path, and five signs that it leaves: `%` starts a code, `\` is a `/` there,
     * it reads a first name `C|` as the drive `C:`, and a `[` or `]` is not valid: `java.net.URI` refuses it.
     */
    private const val ENCODED = "\"#%<>?[\\]^`{|}"
    private const val HEX = "0123456789ABCDEF"

    /** Why [source] is refused, or null when it is taken or no `file:` address. */
    internal fun refusal(source: String): String? = try {
        if (isAddress(source)) path(source)
        null
    } catch (refused: Refused) {
        "${refused.message}: $source"
    }

    /** Where the path starts: behind the host, which can only be this device. */
    private fun pathStart(address: String): Int {
        val form = "write file:/// and an absolute path"
        if (!address.startsWith("/", 5)) throw Refused(form)
        if (!address.startsWith("//", 5)) return 5
        val slash = address.indexOf('/', 7)
        val host = if (slash < 0) address.substring(7) else address.substring(7, slash)
        // The URL standard takes a drive there as the first name of the path.
        if (isDrive(host)) return 6
        if (host.isNotEmpty() && (host.length != 9 || !hasAt(host, 0, "localhost"))) {
            throw Refused("a file: address cannot name another host")
        }
        if (slash < 0) throw Refused(form)
        return slash
    }

    /** The URL standard keeps a first name like `C:` on every system, but not one with a `%` code, like `C%3A`. */
    private fun isDrive(name: String): Boolean =
        name.length == 2 && (name[0] in 'a'..'z' || name[0] in 'A'..'Z') && (name[1] == ':' || name[1] == '|')

    private fun decode(name: String): String {
        if ('%' !in name) return name
        val bytes = name.toByteArray()
        val out = ByteArrayOutputStream(bytes.size)
        var i = 0
        while (i < bytes.size) {
            val high = if (bytes[i] == '%'.code.toByte()) hex(bytes, i + 1) else -1
            val low = if (high >= 0) hex(bytes, i + 2) else -1
            if (low < 0) {
                out.write(bytes[i].toInt())
                i += 1
                continue
            }
            when (val byte = high * 16 + low) {
                0 -> throw Refused("a name cannot have a NUL (%00)")
                '/'.code -> throw Refused("a name cannot have a / (%2F)")
                else -> out.write(byte)
            }
            i += 3
        }
        return try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(out.toByteArray())).toString()
        } catch (_: CharacterCodingException) {
            throw Refused("the % signs are not UTF-8 text")
        }
    }

    private fun hex(bytes: ByteArray, at: Int): Int =
        if (at < bytes.size && bytes[at] > 0) Character.digit(bytes[at].toInt(), 16) else -1
}
