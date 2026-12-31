// SecureStorage on Android: each value encrypted with AES-GCM under an AndroidKeyStore key (one key
// per service, never leaving the keystore), the ciphertext in SharedPreferences. Spec:
// SecureStorage.native.ts next to this file. Copied into the app by `bake add secure-storage`
// (registry/modules/secure-storage); the app owns it. The next bake build registers it.
//
// getItemSync runs on the JS thread, the suspend members on a background thread; none of them
// touches the main thread.
//
// Layouts (`format`):
//   bake               SharedPreferences "bakenative.secure-storage", key "<service>-<key>"
//                      (service default "bakenative.secure-storage"), keystore alias
//                      "bakenative.secure-storage:<service>".
//   expo-secure-store  expo-secure-store's: SharedPreferences "SecureStore", key "<service>-<key>"
//                      (service default "key_v1"; an entry under the bare key, from older expo
//                      versions, is read too), keystore alias
//                      "AES/GCM/NoPadding:<service>:keystoreUnauthenticated" (or without the
//                      suffix for entries written with "usesKeystoreSuffix": false).
// Both store the same JSON envelope: {"ct", "iv" (base64, no wrap), "tlen" (bits), "scheme": "aes",
// ...}. An entry that cannot be decrypted (its key is gone: the app's data was restored from a
// backup without the keystore, or the device's lock changed) reads as null and is left in place;
// entries expo wrote with requireAuthentication, or with its old "hybrid" scheme, read as null too.
// Exclude the preferences file from Auto Backup (android:dataExtractionRules / fullBackupContent),
// since the key that decrypts it is never backed up.
package bakenative.app.securestorage

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import com.bakenative.generated.SecureStorageFormat
import com.bakenative.generated.SecureStorageOptions
import com.bakenative.generated.SecureStorageSpec
import com.bakenative.modules.BakeNativeModuleError
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * `native.SecureStorage`. `context`: the view's context. `files` and `keys`: where the entries
 * and the keys live (tests pass in-memory ones; by default SharedPreferences and AndroidKeyStore).
 */
class SecureStorageModule(
    context: Context?,
    files: Files? = null,
    keys: Keys? = null,
) : SecureStorageSpec() {
    /** SharedPreferences files by name. */
    interface Files {
        fun get(file: String, key: String): String?
        fun edit(file: String, put: Map<String, String>, remove: Collection<String>)
    }

    /** AES keys by alias. */
    interface Keys {
        fun get(alias: String): SecretKey?
        fun create(alias: String): SecretKey
    }

    private val files: Files = files ?: PreferenceFiles(requireNotNull(context) { "SecureStorageModule needs a context" })
    private val keys: Keys = keys ?: AndroidKeys

    override suspend fun getItem(key: String, options: SecureStorageOptions?): String? = read(key, options)

    override fun getItemSync(key: String, options: SecureStorageOptions?): String? = read(key, options)

    override suspend fun setItem(key: String, value: String, options: SecureStorageOptions?) {
        val layout = Layout.of(key, options)
        val envelope = try {
            val secret = keyFor(layout.alias)
            val cipher = Cipher.getInstance(AES_GCM)
            cipher.init(Cipher.ENCRYPT_MODE, secret)
            val ct = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            val gcm = cipher.parameters.getParameterSpec(GCMParameterSpec::class.java)
            layout.envelope(ct, gcm.iv, gcm.tLen)
        } catch (e: GeneralSecurityException) {
            throw BakeNativeModuleError("E_FAILED", "SecureStorage could not encrypt \"$key\": ${e.message ?: e}")
        } catch (e: java.security.ProviderException) {
            throw BakeNativeModuleError("E_FAILED", "SecureStorage could not create the key for \"$key\": ${e.message ?: e}")
        }
        files.edit(layout.file, mapOf(layout.prefKey to Json.write(envelope)), layout.legacyKeys)
    }

    /** A second key under one alias replaces the first, and what the first one encrypted is lost. */
    private fun keyFor(alias: String): SecretKey = synchronized(KEY_CREATION) { keys.get(alias) ?: keys.create(alias) }

    override suspend fun deleteItem(key: String, options: SecureStorageOptions?) {
        val layout = Layout.of(key, options)
        files.edit(layout.file, emptyMap(), listOf(layout.prefKey) + layout.legacyKeys)
    }

    private fun read(key: String, options: SecureStorageOptions?): String? {
        val layout = Layout.of(key, options)
        val stored = files.get(layout.file, layout.prefKey) ?: layout.legacyKeys.firstNotNullOfOrNull { files.get(layout.file, it) } ?: return null
        val e = try {
            Json.read(stored)
        } catch (err: RuntimeException) {
            throw BakeNativeModuleError("E_FAILED", "SecureStorage: the entry for \"$key\" is not an envelope (${err.message})")
        }
        // expo-secure-store: an authenticated entry needs a biometric prompt; "hybrid" is its pre-API 23 RSA scheme.
        if (e["scheme"] != "aes") return null
        if (e["requireAuthentication"] != null && e["requireAuthentication"] != false) return null
        val ct = (e["ct"] as? String)?.let(::base64) ?: return null
        val iv = (e["iv"] as? String)?.let(::base64) ?: return null
        val tlen = (e["tlen"] as? Number)?.toInt() ?: 128
        if (tlen < 96) return null
        val secret = keys.get(layout.aliasFor(e)) ?: return null
        return try {
            val cipher = Cipher.getInstance(AES_GCM)
            cipher.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(tlen, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (err: KeyPermanentlyInvalidatedException) {
            null
        } catch (err: GeneralSecurityException) {
            // A tag mismatch: written with another key of the same alias (a reinstall). Unrecoverable.
            null
        }
    }

    /** The preferences file, keys and keystore alias of one key in one format. */
    internal class Layout private constructor(val expo: Boolean, val service: String, key: String) {
        val file = if (expo) EXPO_FILE else FILE
        val prefKey = "$service-$key"
        /** expo-secure-store's entries from before keychainService prefixes: read, and removed on write. */
        val legacyKeys: List<String> = if (expo) listOf(key) else emptyList()
        val alias = if (expo) "$AES_GCM:$service:$EXPO_SUFFIX" else "$FILE:$service"

        /** The alias an entry was written with (expo-secure-store before keystore suffixes: none). */
        fun aliasFor(envelope: Map<String, Any?>): String =
            if (expo && envelope["usesKeystoreSuffix"] != true) "$AES_GCM:${envelope["keystoreAlias"] as? String ?: service}" else alias

        fun envelope(ct: ByteArray, iv: ByteArray, tlen: Int): Map<String, Any?> = buildMap {
            put("ct", Base64.getEncoder().encodeToString(ct))
            put("iv", Base64.getEncoder().encodeToString(iv))
            put("tlen", tlen)
            put("scheme", "aes")
            if (expo) {
                put("usesKeystoreSuffix", true)
                put("keystoreAlias", service)
                put("requireAuthentication", false)
            }
        }

        companion object {
            fun of(key: String, options: SecureStorageOptions?): Layout {
                if (key.isEmpty()) throw BakeNativeModuleError("E_ARGUMENT", "SecureStorage: the key is empty")
                val expo = options?.format == SecureStorageFormat.EXPO_SECURE_STORE
                return Layout(expo, options?.service ?: if (expo) EXPO_SERVICE else FILE, key)
            }
        }
    }

    private class PreferenceFiles(private val context: Context) : Files {
        private fun prefs(file: String): SharedPreferences = context.getSharedPreferences(file, Context.MODE_PRIVATE)
        override fun get(file: String, key: String): String? = prefs(file).getString(key, null)
        override fun edit(file: String, put: Map<String, String>, remove: Collection<String>) {
            val editor = prefs(file).edit()
            remove.forEach { editor.remove(it) }
            put.forEach { (k, v) -> editor.putString(k, v) }
            if (!editor.commit()) throw BakeNativeModuleError("E_FAILED", "SecureStorage could not write $file")
        }
    }

    private object AndroidKeys : Keys {
        private val store by lazy { KeyStore.getInstance(KEYSTORE).apply { load(null) } }

        override fun get(alias: String): SecretKey? = (store.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey

        override fun create(alias: String): SecretKey {
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(false)
                .build()
            return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
        }
    }

    /** The flat JSON objects of the envelope (strings, numbers, booleans, null). */
    internal object Json {
        fun write(o: Map<String, Any?>): String = o.entries.joinToString(",", "{", "}") { (k, v) -> "${str(k)}:${value(v)}" }

        private fun value(v: Any?): String = when (v) {
            null -> "null"
            is String -> str(v)
            is Boolean, is Number -> v.toString()
            else -> throw IllegalArgumentException("not a JSON scalar: $v")
        }

        private fun str(s: String): String = buildString {
            append('"')
            for (c in s) when {
                c == '"' -> append("\\\"")
                c == '\\' -> append("\\\\")
                c < ' ' -> append("\\u%04x".format(c.code))
                else -> append(c)
            }
            append('"')
        }

        fun read(text: String): Map<String, Any?> {
            var i = 0
            fun ws() { while (i < text.length && text[i].isWhitespace()) i++ }
            fun expect(c: Char) { ws(); require(i < text.length && text[i] == c) { "expected '$c' at $i" }; i++ }
            fun string(): String {
                expect('"')
                val sb = StringBuilder()
                while (true) {
                    require(i < text.length) { "unterminated string" }
                    val c = text[i++]
                    when (c) {
                        '"' -> return sb.toString()
                        '\\' -> {
                            require(i < text.length) { "unterminated escape" }
                            val e = text[i++]
                            when (e) {
                                'u' -> {
                                    require(i + 4 <= text.length) { "truncated unicode escape" }
                                    sb.append(text.substring(i, i + 4).toInt(16).toChar())
                                    i += 4
                                }
                                'n' -> sb.append('\n')
                                't' -> sb.append('\t')
                                'r' -> sb.append('\r')
                                'b' -> sb.append('\b')
                                'f' -> sb.append('\u000c')
                                else -> sb.append(e)
                            }
                        }
                        else -> sb.append(c)
                    }
                }
            }
            fun scalar(): Any? {
                ws()
                require(i < text.length) { "unexpected end of JSON" }
                if (text[i] == '"') return string()
                val start = i
                while (i < text.length && text[i] !in ",}" && !text[i].isWhitespace()) i++
                return when (val t = text.substring(start, i)) {
                    "true" -> true
                    "false" -> false
                    "null" -> null
                    else -> t.toLongOrNull() ?: t.toDoubleOrNull() ?: throw IllegalArgumentException("not a JSON scalar: $t")
                }
            }
            val out = LinkedHashMap<String, Any?>()
            expect('{')
            ws()
            if (i < text.length && text[i] == '}') {
                i++
                ws()
                require(i == text.length) { "trailing characters at $i" }
                return out
            }
            while (true) {
                val k = string()
                expect(':')
                out[k] = scalar()
                ws()
                require(i < text.length) { "unterminated object" }
                if (text[i++] == '}') {
                    ws()
                    require(i == text.length) { "trailing characters at $i" }
                    return out
                }
                require(text[i - 1] == ',') { "expected ',' at ${i - 1}" }
            }
        }
    }

    companion object {
        const val FILE = "bakenative.secure-storage"
        const val EXPO_FILE = "SecureStore"
        const val EXPO_SERVICE = "key_v1"
        const val EXPO_SUFFIX = "keystoreUnauthenticated"
        const val AES_GCM = "AES/GCM/NoPadding"
        private const val KEYSTORE = "AndroidKeyStore"
        /** One for the process: each root has its own module, but they share the store. */
        private val KEY_CREATION = Any()

        /** expo-secure-store writes NO_WRAP; the MIME decoder also takes wrapped base64. */
        private fun base64(s: String): ByteArray? = try { Base64.getMimeDecoder().decode(s) } catch (e: IllegalArgumentException) { null }
    }
}
