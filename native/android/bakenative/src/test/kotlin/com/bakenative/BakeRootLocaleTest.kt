package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BakeRootLocaleTest {
    @Test
    fun theLanguagesOfAnUntouchedContextAreTheSystems() {
        // Android put "en" first in both contexts because the app has English resources only.
        val app = listOf("en-US", "ko-KR")
        assertEquals(listOf("ko-KR", "en-US"), systemLanguages(app, app.toList(), listOf("ko-KR", "en-US")))
        // The embedding app changed the language of the root's context.
        assertEquals(listOf("ar"), systemLanguages(listOf("ar"), app, listOf("ko-KR", "en-US")))
    }

    @Test
    fun aSavedChoiceIsReadOncePerProcessAndApp() {
        val store = hashMapOf<String, String?>("shop" to "ko")
        val saved = SavedLocales(store::get)
        assertEquals("ko", saved.get("shop"))
        assertNull(saved.get("bank"))
        store["shop"] = "en"
        store["bank"] = "en"
        assertEquals("ko", saved.get("shop"))
        assertNull(saved.get("bank"))
        assertEquals("en", SavedLocales(store::get).get("shop"))
    }
}
