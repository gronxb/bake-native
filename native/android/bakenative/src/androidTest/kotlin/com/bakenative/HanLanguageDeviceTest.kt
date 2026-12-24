package com.bakenative

import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.LocaleList
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import java.io.File

private const val HAN = "\u76f4\u9aa8"
private const val WIDTH = 320
private const val HEIGHT = 160
private const val SIZE = 96f

/**
 * The same two characters have another form in Korean and in Chinese. The system's fonts are used, so only a device
 * shows which form is drawn. The picture of the rows stays in the files of the test package.
 */
class HanLanguageDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val before = LocaleList.getDefault()

    @After
    fun setLanguagesBack() = LocaleList.setDefault(before)

    private fun picture(view: View): Bitmap {
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(HEIGHT, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, WIDTH, HEIGHT)
        return Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
    }

    /** What a phone with these languages draws: BakeNative's text, and beside it Android's own. */
    private fun drawnWith(tags: String): Pair<Bitmap, Bitmap> {
        val languages = LocaleList.forLanguageTags(tags)
        // Android's own text takes the languages of the process, ours those of its context.
        LocaleList.setDefault(languages)
        val phone = context.createConfigurationContext(
            Configuration(context.resources.configuration).apply { setLocales(languages) },
        )
        lateinit var pictures: Pair<Bitmap, Bitmap>
        instrumentation.runOnMainSync {
            val own = BakeText(phone).apply { applyText(HAN, Color.BLACK, SIZE, 400, 1, 0) }
            val android = TextView(phone).apply {
                setTextSize(TypedValue.COMPLEX_UNIT_PX, SIZE)
                setTextColor(Color.BLACK)
                text = HAN
            }
            pictures = picture(own) to picture(android)
        }
        return pictures
    }

    private fun pixels(bitmap: Bitmap) = IntArray(WIDTH * HEIGHT).also { bitmap.getPixels(it, 0, WIDTH, 0, 0, WIDTH, HEIGHT) }.toList()

    private fun save(rows: List<Pair<Bitmap, Bitmap>>) {
        val all = Bitmap.createBitmap(2 * WIDTH, rows.size * HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(all).apply { drawColor(Color.WHITE) }
        rows.forEachIndexed { row, (own, android) ->
            canvas.drawBitmap(own, 0f, (row * HEIGHT).toFloat(), null)
            canvas.drawBitmap(android, WIDTH.toFloat(), (row * HEIGHT).toFloat(), null)
        }
        val file = File(context.getExternalFilesDir(null), "han-languages.png")
        file.outputStream().use { all.compress(Bitmap.CompressFormat.PNG, 100, it) }
        Log.i("HanLanguageDeviceTest", "picture: $file")
    }

    @Test
    fun theFormsAreThoseAndroidDrawsWithTheSameLanguages() {
        // Known forms: a phone with one language, whose first entry decides.
        val known = listOf("ko-KR", "zh-Hans-CN").associateWith(::drawnWith)
        fun nameOf(picture: Bitmap, side: (Pair<Bitmap, Bitmap>) -> Bitmap) =
            known.entries.find { pixels(side(it.value)) == pixels(picture) }?.key ?: "another form"

        val asked = listOf("en-US,ko-KR", "en-US", "en-US,zh-Hans-CN").associateWith(::drawnWith)
        save(known.values + asked.values)
        for (side in listOf<(Pair<Bitmap, Bitmap>) -> Bitmap>({ it.first }, { it.second })) {
            val (korean, chinese) = known.values.map { pixels(side(it)) }
            assertNotEquals("SETUP: the fonts of this device have both forms", korean, chinese)
        }
        val own = asked.mapValues { (_, drawn) -> nameOf(drawn.first) { it.first } }
        val android = asked.mapValues { (_, drawn) -> nameOf(drawn.second) { it.second } }
        assertEquals("SETUP: Android uses the second language", "ko-KR", android["en-US,ko-KR"])
        assertEquals(android, own)
    }
}
