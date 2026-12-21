package com.bakenative.demo

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class RegistrySourcesTest {
    @Test fun demoIncludesMarkdownViewWithoutItsRegistryTests() {
        val pkg = "/bakenative/app/enrichedmarkdown"
        assertNotNull(javaClass.getResource("$pkg/EnrichedMarkdownView.class"))
        assertNull(javaClass.getResource("$pkg/EnrichedMarkdownTest.class"))
    }
}
