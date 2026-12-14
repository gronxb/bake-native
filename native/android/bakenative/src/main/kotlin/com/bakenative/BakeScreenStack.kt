package com.bakenative

import android.content.Context
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentManager

// The renderer retains the page and its JS state while FragmentManager detaches the view.
// A restored Fragment has no page until the app starts a new runtime.
internal class BakePageFragment : Fragment() {
    var page: View? = null
    internal var pageContainer: BakePageContainer? = null
    var hidesTabBar: Boolean = false
    var canPop: Boolean = false
    var onPageChanged: ((View?) -> Unit)? = null
    var onSyncHeader: ((BakePageContainer, View, Boolean) -> Unit)? = null
    var entered: (() -> Unit)? = null
    var removed: (() -> Unit)? = null

    internal fun ensureContainer(context: Context): BakePageContainer? {
        val target = page ?: return null
        val existing = pageContainer
        if (existing != null && existing.page === target) {
            existing.attachPage()
            return existing
        }
        return BakePageContainer(context, target).also { pageContainer = it }
    }

    internal fun syncHeader() {
        val container = pageContainer ?: return
        val target = page ?: return
        onSyncHeader?.invoke(container, target, canPop)
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View? {
        val host = ensureContainer(inflater.context) ?: return null
        (host.parent as? ViewGroup)?.removeView(host)
        host.fitToParent(container)
        syncHeader()
        return host
    }

    override fun onResume() {
        super.onResume()
        val isFade = returnTransition is PageFade
        (view as? ViewGroup)?.isTransitionGroup = isFade
        if (!isFade) (page as? ViewGroup)?.isTransitionGroup = false
        syncHeader()
        onPageChanged?.invoke(page)
        entered?.invoke()
        entered = null
    }

    override fun onDestroy() {
        super.onDestroy()
        if (isRemoving) removed?.invoke()
        pageContainer?.detachAll()
        pageContainer = null
        entered = null
        removed = null
        onPageChanged = null
        onSyncHeader = null
        page = null
    }
}

internal class BakeScreenStack(
    private val activity: FragmentActivity,
    private val root: View,
    private val find: (String) -> View?,
    private val popped: (String) -> Unit,
    private val entered: (String) -> Unit = {},
    templates: Map<String, (Map<*, *>) -> BakeScreenTransition> = emptyMap(),
    private val onPageChanged: (View?) -> Unit = {},
    private val manager: FragmentManager = activity.supportFragmentManager,
    private val tab: BakeTabFragment? = null,
    private val onTabBarHostChanged: (ViewGroup?) -> Unit = {},
    private val isActive: () -> Boolean = { true },
    private val onBackToFirstTab: (() -> Boolean)? = null,
    private val onStackChanged: () -> Unit = {},
    private val onSyncPageHeader: ((BakePageContainer, View, Boolean) -> Unit)? = null,
) {
    private val transitions = BakeScreenTransition.builtIns + templates
    private val tabs = if (tab == null) {
        BakeTabStacks(
            activity,
            root,
            find,
            popped,
            entered,
            templates,
            onPageChanged,
            onTabBarHostChanged,
            onBackToFirstTab,
            onSyncPageHeader,
        )
    } else null
    private val entries = mutableListOf<BakePageFragment>()
    private var pending: Enter? = null
    private var popping = false

    init {
        // The old runtime and its view handles did not survive Activity recreation.
        reset()
    }

    fun call(method: String, args: List<Any?>): Any {
        when (method) {
            "stack" -> return tabs?.call(args) ?: false
            "push" -> {
                if (pending != null || popping || manager.isStateSaved || manager.isDestroyed) return false
                val key = args[0] as String
                val context = (args[2] as Map<*, *>)["context"] as? Map<*, *> ?: emptyMap<Any, Any>()
                val template = transitions[args[1]] ?: transitions.getValue("default")
                val enter = Enter(key, template(context), context)
                pending = enter
                root.viewTreeObserver.addOnPreDrawListener(enter)
                root.postDelayed(enter, 3000)
                root.invalidate()
                return true
            }
            "postponeEnterTransition" -> pending?.held = true
            "startPostponedEnterTransition" -> {
                pending?.let { enter ->
                    enter.held = false
                    // Resolve the image outside the JS call, even if no further layout is scheduled.
                    root.post { if (pending === enter) enter.startIfReady() }
                }
            }
            "pop" -> {
                if (popping || manager.isStateSaved) return false
                val enter = pending
                if (enter != null) {
                    enter.cancel()
                } else if (ownsTop()) {
                    popping = true
                    manager.popBackStack()
                } else if (tab == null) {
                    activity.finishAfterTransition()
                } else return false
            }
            "reset" -> reset()
        }
        return Unit
    }

    private fun ownsTop(): Boolean = manager.backStackEntryCount > 0 &&
        manager.getBackStackEntryAt(manager.backStackEntryCount - 1).name == STACK

    fun canPop(): Boolean = tabs?.let { if (it.hasActiveTab) it.canPopActive() else ownsTop() } ?: ownsTop()

    fun popActive() {
        val tabStacks = tabs
        if (tabStacks != null && tabStacks.hasActiveTab) {
            tabStacks.popActive()
        } else if (ownsTop()) {
            call("pop", emptyList())
        }
    }

    fun syncTabBarOwnership() {
        val tabStacks = tabs
        if (tabStacks != null && tabStacks.hasActiveTab) {
            tabStacks.syncActiveTabBarOwnership()
            return
        }
        if (!isActive()) return
        val top = entries.lastOrNull()
        if (top != null && top.hidesTabBar) {
            val host = entries.lastOrNull { !it.hidesTabBar }
            onTabBarHostChanged(host?.pageContainer ?: host?.page as? ViewGroup)
        } else {
            onTabBarHostChanged(null)
        }
    }

    fun syncPageHeaders() {
        for (entry in entries) entry.syncHeader()
        tabs?.syncPageHeaders()
    }

    fun pageContainerFor(page: View?): BakePageContainer? {
        if (page == null) return null
        entries.firstOrNull { it.page === page }?.pageContainer?.let { return it }
        return tabs?.pageContainerFor(page)
    }

    fun activePageContainer(): BakePageContainer? {
        val tabStacks = tabs
        if (tabStacks != null && tabStacks.hasActiveTab) {
            return tabStacks.activePageContainer()
        }
        return entries.lastOrNull()?.pageContainer
    }

    fun dispose() {
        pending?.finish()
        tabs?.dispose()
    }

    fun reset() {
        pending?.finish()
        tabs?.reset()
        entries.clear()
        if (isActive()) onTabBarHostChanged(null)
        if (manager.isDestroyed || manager.isStateSaved) return
        manager.fragments.filterIsInstance<BakePageFragment>().forEach { it.removed = null }
        if (ownsTop()) manager.popBackStackImmediate(STACK, FragmentManager.POP_BACK_STACK_INCLUSIVE)
        val first = manager.findFragmentByTag(FIRST) as? BakePageFragment
        if (first != null) {
            manager.beginTransaction().remove(first).commitNow()
            onPageChanged(null)
        }
        popping = false
        onStackChanged()
    }

    private fun fragment(page: View, canPop: Boolean) = BakePageFragment().apply {
        this.page = page
        this.canPop = canPop
        this.onPageChanged = this@BakeScreenStack.onPageChanged
        this.onSyncHeader = this@BakeScreenStack.onSyncPageHeader
    }

    // The incoming subtree is already laid out by BakeNative. Take it out of normal
    // drawing before the first frame, then let AndroidX own both directions of the transition.
    private inner class Enter(
        val key: String,
        private val transition: BakeScreenTransition,
        context: Map<*, *>,
    ) : ViewTreeObserver.OnPreDrawListener, Runnable {
        private val sourceId = context["sourceId"] as? String
        private val targetId = context["destinationId"] as? String ?: sourceId
        private val hidesTabBar = context["hideTabBar"] == true
        var held = context["postpone"] == true
        private var destination: BakePageFragment? = null

        override fun onPreDraw(): Boolean {
            if (pending !== this || manager.isStateSaved || manager.isDestroyed) return true
            if (destination == null) {
                val page = find(key) ?: return true
                val parent = page.parent as? ViewGroup ?: return true
                val container = tab?.view as? ViewGroup ?: parent
                val first = find(tab?.rootKey ?: FIRST) ?: return true
                parent.removeView(page)
                if (container.id == View.NO_ID) container.id = View.generateViewId()
                if (!container.isLaidOut && container.width > 0 && container.height > 0) {
                    container.layout(container.left, container.top, container.right, container.bottom)
                }
                if (manager.findFragmentByTag(FIRST) == null) {
                    (first.parent as? ViewGroup)?.removeView(first)
                    val base = fragment(first, canPop = false)
                    if (entries.isEmpty()) entries.add(base)
                    manager.beginTransaction().add(container.id, base, FIRST).commitNow()
                }
                val from = requireNotNull(manager.findFragmentById(container.id))
                val fromPage = from as? BakePageFragment
                val fromHost = fromPage?.pageContainer ?: fromPage?.page as? ViewGroup
                val next = fragment(page, canPop = true).apply { this.hidesTabBar = this@Enter.hidesTabBar }
                val nextHost = next.ensureContainer(activity)?.also {
                    it.fitToParent(container)
                    next.syncHeader()
                }
                entries.add(next)
                if (isActive()) {
                    fromPage?.syncHeader()
                    if (hidesTabBar) {
                        if (fromPage?.hidesTabBar != true) {
                            onTabBarHostChanged(fromHost)
                        }
                    } else if (fromPage?.hidesTabBar == true) {
                        onTabBarHostChanged(nextHost ?: page as? ViewGroup)
                    }
                }
                // FragmentManager otherwise animates each text and icon by its own width.
                val exitFade = transition.exit is PageFade
                val enterFade = transition.enter is PageFade
                (from.view as? ViewGroup)?.isTransitionGroup = exitFade
                (nextHost ?: page as? ViewGroup)?.isTransitionGroup = enterFade
                if (!exitFade) (fromPage?.page as? ViewGroup)?.isTransitionGroup = false
                if (!enterFade) (page as? ViewGroup)?.isTransitionGroup = false
                from.exitTransition = transition.exit
                from.reenterTransition = transition.popEnter
                next.enterTransition = transition.enter
                next.returnTransition = transition.popExit
                next.entered = {
                    if (!hidesTabBar && isActive()) syncTabBarOwnership()
                    onStackChanged()
                    root.post { entered(key) }
                }
                destination = next
                next.removed = {
                    if (pending === this) finish()
                    popping = false
                    entries.remove(next)
                    if (isActive()) syncTabBarOwnership()
                    onStackChanged()
                    root.post { popped(key) }
                }
                next.postponeEnterTransition()
                val transaction = manager.beginTransaction().setReorderingAllowed(true)
                val source = if (transition.sharedElement != null) sourceId?.let(find) else null
                if (source != null && source.isShown && source.width > 0 && source.height > 0) {
                    source.transitionName = sourceId
                    next.sharedElementEnterTransition = transition.sharedElement
                    next.sharedElementReturnTransition = transition.sharedElementReturn
                    transaction.addSharedElement(source, key)
                }
                transaction.replace(container.id, next, key).addToBackStack(STACK).commit()
                onStackChanged()
                return true
            }
            startIfReady()
            return true
        }

        fun startIfReady() {
            val page = destination?.view ?: return
            if (held || !page.isAttachedToWindow || page.width == 0 || page.height == 0) return
            // A lazy screen may only have its shared image at the final layout before entry.
            if (destination?.sharedElementEnterTransition != null) {
                val target = targetId?.let(find)
                var node = target
                while (node != null && node !== page) node = node.parent as? View
                if (node === page && target != null) {
                    if (target.width == 0 || target.height == 0) return
                    target.transitionName = key
                }
            }
            finish()
        }

        override fun run() {
            if (pending !== this) return
            if (destination == null) cancel() else finish()
        }

        fun cancel() {
            finish()
            if (destination != null) {
                popping = true
                manager.popBackStack()
            } else root.post { popped(key) }
        }

        fun finish() {
            root.removeCallbacks(this)
            if (root.viewTreeObserver.isAlive) root.viewTreeObserver.removeOnPreDrawListener(this)
            pending = null
            destination?.startPostponedEnterTransition()
        }
    }

    private companion object {
        const val FIRST = "bn-screen-0"
        const val STACK = "BakeNativeScreen"
    }
}
