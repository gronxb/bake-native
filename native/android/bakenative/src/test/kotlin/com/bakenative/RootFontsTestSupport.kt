package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.applyBatchText
import java.io.File
import java.nio.ByteBuffer
import java.nio.file.Files

internal const val FONT_TEST_SIZE = 20f

internal fun repositoryFile(path: String): File = generateSequence(File("").absoluteFile) { it.parentFile }
    .map { File(it, path) }
    .first { it.isFile }

internal fun parityFontFile(script: String) = repositoryFile("tests/e2e/parity5/fonts/BakeParity$script-Regular.ttf")

/**
 * Writes the Korean font to [to] with a larger em. So its characters are narrower than those of every other font. It has
 * `한`, `국` and `규`, and no other syllable or letter.
 */
internal fun smallKoreanFont(to: File): File {
    val bytes = repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf").readBytes()
    val font = ByteBuffer.wrap(bytes)
    val head = (0 until font.getShort(4)).map { 12 + 16 * it }.first { String(bytes, it, 4) == "head" }
    font.putShort(font.getInt(head + 8) + 18, 4096)
    return to.apply { writeBytes(bytes) }
}

/** A font of a bundle: the CSS family and its file. */
internal class BundleFace(val family: String, val file: File, val weight: Int = 400)

internal fun fontManifest(faces: List<BundleFace>): String = faces.joinToString(",", """{"fonts":[""", "]}") {
    """{"family":"${it.family}","weight":"${it.weight}","style":"normal","css":"",""" +
        """"sources":[{"url":"fonts/${it.file.name}"}]}"""
}

/** A bundle directory as `bake build` writes it, without a baked frame. */
internal fun fontBundle(vararg faces: BundleFace, withManifest: Boolean = true): File {
    val dir = Files.createTempDirectory("bake-fonts").toFile()
    dir.deleteOnExit()
    File(dir, "app.hbc").writeBytes(byteArrayOf(0))
    if (withManifest) File(dir, "manifest.json").writeText(fontManifest(faces.toList()))
    for (face in faces) face.file.copyTo(File(dir, "fonts/${face.file.name}"), overwrite = true)
    return dir
}

/** What a user sees of one text: what the core measures, and the pixels of a plain and a mixed text. */
internal data class TextLook(
    val size: Long,
    val metrics: List<Float>,
    val advances: List<Float>,
    val plainPixels: Int,
    val mixedPixels: Int,
)

/** A root in a window, with one plain and one mixed text. The JNI library is [ShadowNativeRoot]. */
internal class FontRoot(activity: Activity, container: ViewGroup, context: Context = activity) {
    val root: BakeNativeRootView
    val page: FrameLayout
    val plain: BakeText
    val mixed: BakeText
    val host: BakeViewHost get() = root.host

    init {
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        page = FrameLayout(activity)
        plain = root.host.createView(VIEW_KIND_TEXT) as BakeText
        mixed = root.host.createView(VIEW_KIND_TEXT) as BakeText
        page.addView(plain)
        page.addView(mixed)
        root.pageScrollView.addView(page)
        container.addView(root, FrameLayout.LayoutParams(600, 400))
    }

    fun load(bundle: File) = apply { root.loadBundle(bundle, 300f, 200f) }

    fun show(text: String, family: String, weight: Int = 400) = apply {
        val half = text.length / 2
        host.applyBatchText(plain, DecodedTextRuns(runs = listOf(fontRun(text, family, weight = weight))))
        host.applyBatchText(
            mixed,
            DecodedTextRuns(
                runs = listOf(
                    fontRun(text.substring(0, half), family, weight = weight),
                    fontRun(text.substring(half), family, Color.RED, weight),
                ),
            ),
        )
    }

    /** Measures and draws what [show] set, without setting the text again. */
    fun look(text: String, family: String, weight: Int = 400): TextLook {
        val measurer = host.measurer
        val styled = measurer.measureStyled(
            family, text, FONT_TEST_SIZE, weight, false, 0, Float.POSITIVE_INFINITY, FONT_SYNTHESIS_ALL,
        )
        return TextLook(
            // As the core does: without a font of its own, a text is measured in the default font.
            size = if (styled != 0L) styled else measurer.measure(text, FONT_TEST_SIZE, weight, 0, Float.POSITIVE_INFINITY),
            metrics = (
                measurer.lineMetricsStyled(family, FONT_TEST_SIZE, weight, false, FONT_SYNTHESIS_ALL)
                    ?: measurer.lineMetrics("", FONT_TEST_SIZE, weight)
                ).toList(),
            advances = measurer.runAdvances(family, text, FONT_TEST_SIZE, weight, false, false, 0).toList(),
            plainPixels = pixels(plain),
            mixedPixels = pixels(mixed),
        )
    }

    fun close() {
        (root.parent as? ViewGroup)?.removeView(root)
        root.destroy()
    }
}

internal fun fontRun(text: String, family: String, argb: Int = Color.BLACK, weight: Int = 400) =
    DecodedTextRun(text = text, fontFamily = family, argb = argb, weight = weight, fontSize = FONT_TEST_SIZE)

internal fun pixels(view: View, width: Int = 600, height: Int = 120): Int {
    view.layout(0, 0, width, height)
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    view.draw(Canvas(bitmap))
    val out = IntArray(width * height)
    bitmap.getPixels(out, 0, width, 0, 0, width, height)
    check(out.any { it != 0 }) { "The text drew nothing" }
    return out.contentHashCode()
}
