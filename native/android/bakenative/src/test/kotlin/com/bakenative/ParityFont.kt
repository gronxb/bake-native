package com.bakenative

import org.junit.rules.RuleChain
import org.junit.rules.ExternalResource
import org.junit.rules.TestRule

internal const val PARITY_FONT = "Bake Parity Sans"

/** The font of the parity checks as a bundle's font: the one `text-lines.tsv` was measured with. */
internal fun parityFont(): TestRule = RuleChain.outerRule(CoreFontAnswers()).around(
    object : ExternalResource() {
        override fun before() = BakeFontRegistry.replaceManifestFontFaces(
            listOf(
                BakeFontFaceRule(
                    family = PARITY_FONT, familyLower = PARITY_FONT.lowercase(), weightMin = 400, weightMax = 400,
                    italic = false, unicodeRanges = emptyList(), file = parityFontFile("Sans"), assetPath = null,
                    assets = null, isVariable = false,
                ),
            ),
        )

        override fun after() = BakeFontRegistry.replaceManifestFontFaces(emptyList())
    },
)
