package com.bakenative

import android.app.Activity
import android.app.ActivityOptions
import android.app.SharedElementCallback
import android.graphics.Rect
import android.os.Build
import android.transition.ChangeBounds
import android.transition.ChangeClipBounds
import android.transition.ChangeImageTransform
import android.transition.ChangeTransform
import android.transition.Fade
import android.transition.Transition
import android.transition.TransitionSet
import android.view.View
import android.view.Window
import android.view.animation.AnimationUtils
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.annotation.MainThread
import androidx.fragment.app.FragmentActivity

/**
 * Screen stack installation and shared-element transitions for Activity-based hosts.
 */
object BakeNativeScreen {
    /** Install before loadBundle. Each root owns its transition factories, including its default. */
    @MainThread
    @JvmOverloads
    fun installStack(
        activity: FragmentActivity,
        root: BakeNativeRootView,
        templates: Map<String, (Map<*, *>) -> BakeScreenTransition> = emptyMap(),
    ) {
        root.screenStack?.dispose()
        val stack = BakeScreenStack(
            activity, root, root::transitionSource,
            popped = { root.sendEvent("BakeNativeScreen.popped", it) },
            entered = { root.sendEvent("BakeNativeScreen.entered", it) },
            templates = templates,
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onBackToFirstTab = root::selectFirstTab,
            onSyncPageHeader = root::syncPageHeader,
            findWithin = root::transitionSourceWithin,
        )
        root.screenStack = stack
        root.registerModule("BakeNativeScreen", stack::call)
    }

    private const val ZOOM_DURATION_MS = 300L

    @MainThread
    fun zoomTransitions(activity: Activity) {
        val window = activity.window
        if (!window.hasFeature(Window.FEATURE_ACTIVITY_TRANSITIONS)) {
            window.requestFeature(Window.FEATURE_ACTIVITY_TRANSITIONS)
        }
        val interpolator = AnimationUtils.loadInterpolator(activity, android.R.interpolator.fast_out_slow_in)
        fun zoom(): Transition = TransitionSet()
            .addTransition(ChangeBounds())
            .addTransition(ChangeTransform())
            .addTransition(ChangeClipBounds())
            .addTransition(ChangeImageTransform())
            .setDuration(ZOOM_DURATION_MS)
            .setInterpolator(interpolator)
        val actionBar = activity.resources.getIdentifier("action_bar_container", "id", "android")
        fun fade(): Transition = Fade().apply {
            excludeTarget(android.R.id.statusBarBackground, true)
            excludeTarget(android.R.id.navigationBarBackground, true)
            if (actionBar != 0) excludeTarget(actionBar, true)
            duration = ZOOM_DURATION_MS
            this.interpolator = interpolator
        }
        window.sharedElementEnterTransition = zoom()
        window.sharedElementReturnTransition = zoom()
        window.enterTransition = fade()
        window.returnTransition = fade()
        window.exitTransition = null
        window.reenterTransition = null
        window.allowEnterTransitionOverlap = true
        window.allowReturnTransitionOverlap = true
        window.transitionBackgroundFadeDuration = ZOOM_DURATION_MS
    }

    @MainThread
    fun sharedElementOptions(from: Activity, source: View, name: String): ActivityOptions? {
        if (!from.window.hasFeature(Window.FEATURE_ACTIVITY_TRANSITIONS) ||
            !source.isShown || source.windowToken != from.window.decorView.windowToken ||
            source.width <= 0 || source.height <= 0
        ) return null
        source.transitionName = name
        return ActivityOptions.makeSceneTransitionAnimation(from, source, name)
    }

    @MainThread
    fun postponeEnterTransition(activity: Activity): Runnable {
        activity.postponeEnterTransition()
        var pending = true
        return Runnable {
            if (pending) {
                pending = false
                if (!activity.isDestroyed) activity.startPostponedEnterTransition()
            }
        }
    }

    @MainThread
    fun matchSharedElements(activity: Activity, find: (name: String) -> View?) {
        val callback = object : SharedElementCallback() {
            override fun onMapSharedElements(names: MutableList<String>, sharedElements: MutableMap<String, View>) {
                val area = Rect()
                for (name in names) {
                    val view = find(name)?.takeIf { it.isAttachedToWindow && it.isShown && it.getGlobalVisibleRect(area) }
                    if (view == null) {
                        sharedElements.remove(name)
                    } else {
                        view.transitionName = name
                        sharedElements[name] = view
                    }
                }
            }
        }
        activity.setEnterSharedElementCallback(callback)
        activity.setExitSharedElementCallback(callback)
    }

    @MainThread
    fun returnOnBack(activity: Activity) {
        if (Build.VERSION.SDK_INT < 33) return
        val callback = OnBackInvokedCallback { activity.finishAfterTransition() }
        activity.onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback)
    }
}
