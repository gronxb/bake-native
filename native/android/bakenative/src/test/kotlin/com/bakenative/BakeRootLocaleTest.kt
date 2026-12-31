package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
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
    fun theHostReadsTheLatestStoredChoiceForEachAppAndClearsIt() {
        val context = RuntimeEnvironment.getApplication()
        val shop = "BakeNativeAppLocale.shop"
        val bank = "BakeNativeAppLocale.bank"
        saveLocale(context, shop, "ko")
        assertEquals("ko", savedLocale(context, shop))
        assertNull(savedLocale(context, bank))
        saveLocale(context, shop, "en")
        saveLocale(context, bank, "en")
        assertEquals("en", savedLocale(context, shop))
        assertEquals("en", savedLocale(context, bank))
        saveLocale(context, shop, "")
        assertNull(savedLocale(context, shop))
        assertEquals("en", savedLocale(context, bank))
    }
}
