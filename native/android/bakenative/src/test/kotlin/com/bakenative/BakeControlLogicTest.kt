package com.bakenative

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeControlLogicTest {

    @Test
    fun sliderQuantizationAndProgressConversions() {
        assertEquals(25.0, BakeControlLogic.quantizeSliderValue(23.8, 0.0, 100.0, 5.0), 1e-6)
        assertEquals(100.0, BakeControlLogic.quantizeSliderValue(150.0, 0.0, 100.0, 5.0), 1e-6)
        assertEquals(0.0, BakeControlLogic.quantizeSliderValue(-10.0, 0.0, 100.0, 0.0), 1e-6)

        assertEquals(500, BakeControlLogic.sliderValueToProgress(50.0, 0.0, 100.0))
        assertEquals(0, BakeControlLogic.sliderValueToProgress(-5.0, 0.0, 100.0))
        assertEquals(1000, BakeControlLogic.sliderValueToProgress(200.0, 0.0, 100.0))

        assertEquals(50.0, BakeControlLogic.progressToSliderValue(500, 0.0, 100.0, 10.0), 1e-6)
    }

    @Test
    fun progressNormalizationSelectSliderPayloadsAndCheckboxScale() {
        assertEquals(500, BakeControlLogic.normalizeProgressFraction(0.5, ""))
        assertEquals(750, BakeControlLogic.normalizeProgressFraction(75.0, ""))
        assertEquals(250, BakeControlLogic.normalizeProgressFraction(Double.NaN, "0.25"))

        val sel = BakeControlLogic.parseSelectPayload(
            JSONObject("""{"options":[{"value":"a","label":"Alpha"},"b"],"value":"b"}"""),
            fallbackSelectedValue = "a",
        )
        assertEquals(listOf("a", "b"), sel.values)
        assertEquals(listOf("Alpha", "b"), sel.labels)
        assertEquals(1, sel.selectedIndex)

        val sl = BakeControlLogic.parseSliderPayload(
            JSONObject("""{"min":10,"max":50,"step":5,"value":60}"""),
            currentMin = 0.0, currentMax = 100.0, currentStep = 0.0,
        )
        assertEquals(10.0, sl.min, 1e-6)
        assertEquals(60.0, sl.max, 1e-6)
        assertEquals(5.0, sl.step, 1e-6)
        assertEquals(60.0, sl.value!!, 1e-6)

        assertEquals(1f, BakeControlLogic.computeCheckboxScale(48, 48, 32, 32), 1e-4f)
        assertEquals(0.5f, BakeControlLogic.computeCheckboxScale(20, 40, 40, 40), 1e-4f)
        assertEquals(0.25f, BakeControlLogic.computeCheckboxScale(4, 4, 100, 100), 1e-4f)
    }

    @Test
    fun chromeLogicParsesHeaderAndTabBarConfigs() {
        val colors = mapOf("#ff0000" to 0xFFFF0000.toInt(), "#00ff00" to 0xFF00FF00.toInt())
        val parser: (String?) -> Int? = { colors[it?.lowercase()] }

        val hdr = BakeChromeLogic.parseHeaderConfig(
            """{"title":"Home","subtitle":"Sub","largeTitle":true,"tintColor":"#ff0000","shadowVisible":false}""",
            dark = false,
            density = 2f,
            colorParser = parser,
        )
        assertNotNull(hdr)
        assertEquals("Home", hdr!!.titleText)
        assertEquals("Sub", hdr.subtitleText)
        assertEquals(128, hdr.desiredHeightPx)
        assertEquals(0xFFFF0000.toInt(), hdr.tintColorArgb)
        assertEquals(180, (hdr.subtitleColorArgb ushr 24) and 0xFF)
        assertFalse(hdr.shadowVisible)

        val hiddenHdr = BakeChromeLogic.parseHeaderConfig("""{"hidden":true,"transparent":true}""", dark = true, density = 2f, colorParser = parser)
        assertEquals(0, hiddenHdr!!.desiredHeightPx)
        assertEquals(0, hiddenHdr.bgArgb)

        val tabs = BakeChromeLogic.parseTabBarConfig(
            """{"selected":"t2","tintColor":"#00ff00","items":[{"id":"t1","title":"One"},{"id":"t2","title":"Two"}]}""",
            dark = false,
            colorParser = parser,
        )
        assertNotNull(tabs)
        assertEquals("t1", tabs!!.firstTabId)
        assertEquals(2, tabs.items.size)
        assertFalse(tabs.items[0].active)
        assertTrue(tabs.items[1].active)
        assertEquals(0xFF00FF00.toInt(), tabs.items[1].iconColorArgb)
        assertEquals(0x3300FF00, tabs.indicatorArgb)
    }

    @Test
    fun videoLogicParsesPayloadVolumeEventsAndCandidates() {
        val payload = BakeVideoLogic.parseVideoPayload(
            """{"src":"asset://clip.mp4","poster":"poster.png","muted":true,"loop":true,"autoplay":true,"volume":0.4,"controls":false}"""
        )
        assertNotNull(payload)
        assertEquals("asset://clip.mp4", payload!!.src)
        assertTrue(payload.muted)
        assertTrue(payload.loop)
        assertTrue(payload.autoplay)
        assertTrue(payload.hasVolume)
        assertEquals(0.4f, payload.volume, 1e-4f)
        assertFalse(payload.controls)

        assertEquals(0f, BakeVideoLogic.resolveEffectiveVolume(muted = true, volume = 0.8f), 0f)
        assertEquals(0.8f, BakeVideoLogic.resolveEffectiveVolume(muted = false, volume = 0.8f), 1e-4f)
        assertEquals(1f, BakeVideoLogic.resolveEffectiveVolume(muted = false, volume = 2f), 0f)

        val detail = BakeVideoLogic.buildMediaEventDetail(
            type = "play",
            currentPositionMs = 2500,
            durationMs = 10000,
            lastDurationSec = 0.0,
            isPrepared = true,
            isPlaying = false,
            isEnded = false,
            videoWidth = 1920,
            videoHeight = 1080,
            errorMsg = null,
        )
        assertEquals(2.5, detail["currentTime"])
        assertEquals(10.0, detail["duration"])
        assertEquals(false, detail["paused"])
        assertEquals(1920.0, detail["videoWidth"])
        assertNull(detail["error"])

        assertTrue(BakeVideoLogic.isDirectVideoUri("https://example.com/a.mp4"))
        assertFalse(BakeVideoLogic.isDirectVideoUri("asset://a.mp4"))
        assertEquals(
            listOf("app/assets/a.mp4", "app/a.mp4", "assets/a.mp4", "a.mp4"),
            BakeVideoLogic.videoAssetCandidates("a.mp4", "app/"),
        )
    }

    @Test
    fun checkableActivationPlanHandlesCheckboxRadioToggleAndDisabled() {
        assertEquals(
            BakeCheckableActivationPlan(wasChecked = false, nextChecked = true, stateChanged = true),
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_CHECKBOX, wasChecked = false, disabled = false),
        )
        assertEquals(
            BakeCheckableActivationPlan(wasChecked = true, nextChecked = false, stateChanged = true),
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_CHECKBOX, wasChecked = true, disabled = false),
        )
        assertEquals(
            BakeCheckableActivationPlan(wasChecked = false, nextChecked = true, stateChanged = true),
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_RADIO, wasChecked = false, disabled = false),
        )
        assertEquals(
            BakeCheckableActivationPlan(wasChecked = true, nextChecked = true, stateChanged = false),
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_RADIO, wasChecked = true, disabled = false),
        )
        assertEquals(
            BakeCheckableActivationPlan(wasChecked = false, nextChecked = true, stateChanged = true),
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_TOGGLE, wasChecked = false, disabled = false),
        )
        assertNull(
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_CHECKBOX, wasChecked = false, disabled = true),
        )
        assertNull(
            BakeControlLogic.planCheckableActivation(BakeControlView.KIND_SLIDER, wasChecked = false, disabled = false),
        )
    }
}
