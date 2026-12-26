// KvStorage on Android: SharedPreferences, one file per store id ("bakenative.kv.<id>"), private
// to the app and kept across launches and app updates. Spec: KvStorage.native.ts next to this
// file. Copied into the app by `bake add kv-storage` (registry/modules/kv-storage); the app owns
// it. The next bake build registers it.
//
// Every member is synchronous and runs on the JS thread; none touches the main thread. Reads come
// from SharedPreferences' in-memory copy; writes update it at once and go to disk with apply()
// (Android finishes pending writes before the app's process is stopped). A value of another type
// in the file (written by other code) reads as null, and is not listed.
package bakenative.app.kvstorage

import android.content.Context
import android.content.SharedPreferences
import com.bakenative.generated.KvStorageOptions
import com.bakenative.generated.KvStorageSpec
import com.bakenative.modules.BakeNativeModuleError

/**
 * `native.KvStorage`. `context`: the view's context. `files`: where the stores live (tests pass an
 * in-memory one; by default SharedPreferences).
 */
class KvStorageModule(
    context: Context?,
    files: Files? = null,
) : KvStorageSpec() {
    /** Preference files of strings, by name. */
    interface Files {
        fun get(file: String, key: String): String?
        fun keys(file: String): List<String>
        fun put(file: String, key: String, value: String)
        fun remove(file: String, key: String)
        fun clear(file: String)
    }

    private val files: Files = files ?: PreferenceFiles(requireNotNull(context) { "KvStorageModule needs a context" })

    override fun getString(key: String, options: KvStorageOptions?): String? {
        val file = file(options)
        return files.get(file, checked(key))
    }

    override fun set(key: String, value: String, options: KvStorageOptions?) {
        val file = file(options)
        files.put(file, checked(key), value)
    }

    override fun delete(key: String, options: KvStorageOptions?) {
        val file = file(options)
        files.remove(file, checked(key))
    }

    override fun contains(key: String, options: KvStorageOptions?): Boolean {
        val file = file(options)
        return files.get(file, checked(key)) != null
    }

    override fun getAllKeys(options: KvStorageOptions?): List<String> = files.keys(file(options)).sorted()

    override fun clearAll(options: KvStorageOptions?) = files.clear(file(options))

    companion object {
        private val ID = Regex("^[A-Za-z0-9._-]{1,64}$")

        /** The preference file of the store `options` names. */
        fun file(options: KvStorageOptions?): String {
            val id = options?.id ?: "default"
            if (!ID.matches(id)) {
                throw BakeNativeModuleError("E_ARGUMENT", "the id must be 1 to 64 characters of A-Z a-z 0-9 . _ -, got \"$id\"")
            }
            return "bakenative.kv.$id"
        }

        fun checked(key: String): String {
            if (key.isEmpty()) throw BakeNativeModuleError("E_ARGUMENT", "the key is empty")
            return key
        }
    }

    /** SharedPreferences, MODE_PRIVATE. */
    private class PreferenceFiles(context: Context) : Files {
        private val app = context.applicationContext ?: context
        private fun prefs(file: String): SharedPreferences = app.getSharedPreferences(file, Context.MODE_PRIVATE)

        override fun get(file: String, key: String): String? =
            try {
                prefs(file).getString(key, null)
            } catch (_: ClassCastException) {
                null
            }

        override fun keys(file: String): List<String> = prefs(file).all.filterValues { it is String }.keys.toList()

        override fun put(file: String, key: String, value: String) {
            prefs(file).edit().putString(key, value).apply()
        }

        override fun remove(file: String, key: String) {
            prefs(file).edit().remove(key).apply()
        }

        override fun clear(file: String) {
            prefs(file).edit().clear().apply()
        }
    }
}
