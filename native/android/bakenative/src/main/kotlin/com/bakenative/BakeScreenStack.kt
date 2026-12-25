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
import androidx.transition.Transition

// The renderer retains the page and its JS state while FragmentManager detaches the view.
// A restored Fragment has no page until the app starts a new runtime.
internal class BakePageFragment : Fragment() {
    var page: View? = null
    internal var pageContainer: BakePageContainer? = null
    internal var popEnterTransition: Transition? = null
    var hidesTabBar: Boolean = false
    var rtl: Boolean = false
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
        return BakePageContainer(context, target, rtl).also { pageContainer = it }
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
        val isWholePage = returnTransition is BakeScreenTimelineTransition
        (view as? ViewGroup)?.isTransitionGroup = isWholePage
        if (!isWholePage) (page as? ViewGroup)?.isTransitionGroup = false
        syncHeader()
        onPageChanged?.invoke(page)
        entered?.invoke()
        entered = null
    }

    override fun onDestroy() {
        super.onDestroy()
        if (isRemoving) removed?.invoke()
        release()
    }

    /** The end of its stack: nobody hears of this page, and nothing of the root stays in it. */
    fun end() {
        removed = null
        release()
        enterTransition = null
        exitTransition = null
        reenterTransition = null
        returnTransition = null
        sharedElementEnterTransition = null
        sharedElementReturnTransition = null
    }

    private fun release() {
        pageContainer?.detachAll()
        pageContainer = null
        popEnterTransition = null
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
    private val tab: BakeTabFragment? = null,
    private val onTabBarHostChanged: (ViewGroup?) -> Unit = {},
    private val isActive: () -> Boolean = { true },
    private val onBackToFirstTab: (() -> Boolean)? = null,
    private val onStackChanged: () -> Unit = {},
    private val onSyncPageHeader: ((BakePageContainer, View, Boolean) -> Unit)? = null,
    /** Looks an id up inside the screen whose key is the first argument, so screens can reuse one id. */
    private val findWithin: (scope: String, id: String) -> View? = { _, id -> find(id) },
    /** The user tried to leave a page that `preventDismiss` keeps. */
    private val prevented: (String) -> Unit = {},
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
            findWithin,
            prevented,
        )
    } else null
    private val entries = mutableListOf<BakePageFragment>()
    private var pending: Enter? = null
    private var popping = false
    private val protectedKeys = mutableSetOf<String>()

    /** Holds the pages. A root gets its own at the first push, a tab brings one. */
    private var host: BakeStackFragment? = tab?.also(::protect)

    /** Null before the first push, and after the host's Fragment has ended. */
    internal val pageManager: FragmentManager? get() = host?.takeIf { it.isAdded }?.childFragmentManager

    private val cannotCommit: Boolean
        get() = (pageManager ?: activity.supportFragmentManager).let { it.isStateSaved || it.isDestroyed }

    private fun mountHost(place: ViewGroup): BakeStackFragment? = host ?: BakeStackFragment().takeIf {
        val manager = nearestFragmentManager(root, activity)
        manager != null && it.mount(manager, place, HOST, onEnded = ::hostEnded)
    }?.also {
        host = it
        protect(it)
    }

    private fun protect(host: BakeStackFragment) {
        host.protectedPage = { depth -> entries.getOrNull(depth)?.tag?.takeIf(protectedKeys::contains) }
        host.onPrevented = { key -> root.post { prevented(key) } }
    }

    /** The host removed its Fragment, and the pages went with it. */
    internal fun hostEnded() {
        pending?.finish()
        if (tab == null) host = null
        entries.clear()
        protectedKeys.clear()
        popping = false
    }

    fun call(method: String, args: List<Any?>): Any {
        when (method) {
            "stack" -> return tabs?.call(args) ?: false
            "push", "replace" -> {
                if (pending != null || popping || cannotCommit) return false
                val key = args.getOrNull(0) as? String ?: return false
                val templateName = args.getOrNull(1) as? String ?: "default"
                val payload = args.getOrNull(2) as? Map<*, *>
                val context = payload?.get("context") as? Map<*, *> ?: emptyMap<Any, Any>()
                val factory = transitions[templateName]
                    ?: transitions["default"]
                    ?: BakeScreenTransition.builtIns.getValue("default")
                val resolved = runCatching { factory(context) }
                    .getOrElse { BakeScreenTransition.fromPreset(ScreenPresetName.DEFAULT, emptyMap<String, Any>()) }
                val enter = Enter(key, resolved, context, isReplace = method == "replace")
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
                if (popping || pageManager?.isStateSaved == true) return false
                val enter = pending
                if (enter != null) {
                    enter.cancel()
                } else if (ownsTop()) {
                    popping = true
                    pageManager?.popBackStack()
                } else if (tab == null) {
                    activity.finishAfterTransition()
                } else return false
            }
            "preventDismiss" -> {
                val key = args.getOrNull(0) as? String ?: return false
                if (args.getOrNull(1) == true) protectedKeys.add(key) else protectedKeys.remove(key)
                host?.protectionChanged()
            }
            "reset" -> reset()
        }
        return Unit
    }

    private fun ownsTop(): Boolean = (pageManager?.backStackEntryCount ?: 0) > 0

    fun canPop(): Boolean = tabs?.let { if (it.hasActiveTab) it.canPopActive() else ownsTop() } ?: ownsTop()

    internal fun canExitHost(): Boolean = tab == null && !activity.isTaskRoot

    fun popActive() {
        val tabStacks = tabs
        if (tabStacks != null && tabStacks.hasActiveTab) {
            if (tabStacks.canPopActive()) {
                tabStacks.popActive()
            } else if (canExitHost()) {
                activity.finishAfterTransition()
            }
        } else if (ownsTop()) {
            popByUser()
        } else if (canExitHost()) {
            activity.finishAfterTransition()
        }
    }

    /** The back button of a bar. The app's own `pop` asks nobody. */
    fun popByUser() {
        if (host?.prevent() != true) call("pop", emptyList())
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

    /** The document ends. A dev reload uses this stack again with the next one. */
    fun dispose() {
        removePages()
        tabs?.dispose()
    }

    fun reset() {
        pending?.finish()
        tabs?.reset()
        if (isActive()) onTabBarHostChanged(null)
        if (removePages()) onPageChanged(null)
        onStackChanged()
    }

    /** Empties the pages first: the `FragmentManager` may have to keep them until its transaction is over. */
    private fun removePages(): Boolean {
        pending?.finish()
        popping = false
        val ended = host ?: return false
        host = null
        protectedKeys.clear()
        val pages = entries + (if (ended.isAdded) ended.childFragmentManager.fragments else emptyList())
        entries.clear()
        for (page in pages) (page as? BakePageFragment)?.end()
        ended.end()
        return true
    }

    private fun fragment(page: View, canPop: Boolean) = BakePageFragment().apply {
        this.page = page
        this.canPop = canPop
        this.rtl = (root as? BakeNativeRootView)?.locale?.rtl == true
        this.onPageChanged = this@BakeScreenStack.onPageChanged
        this.onSyncHeader = this@BakeScreenStack.onSyncPageHeader
    }

    // The incoming subtree is already laid out by BakeNative. Take it out of normal
    // drawing before the first frame, then let AndroidX own both directions of the transition.
    private inner class Enter(
        val key: String,
        private val transition: BakeScreenTransition,
        context: Map<*, *>,
        private val isReplace: Boolean = false,
    ) : ViewTreeObserver.OnPreDrawListener, Runnable {
        private val sourceId = context["sourceId"] as? String
        private val targetId = context["destinationId"] as? String ?: sourceId
        private val hidesTabBar = context["hideTabBar"] == true
        private val replaceAnimation = (context["replaceAnimation"] as? String) ?: "pop"
        var held = context["postpone"] == true
        private var destination: BakePageFragment? = null
        private var notifyReplacedOutgoing: (() -> Unit)? = null

        override fun onPreDraw(): Boolean {
            if (pending !== this || cannotCommit) return true
            if (destination == null) {
                val page = find(key) ?: return true
                val parent = page.parent as? ViewGroup ?: return true
                val first = find(tab?.rootKey ?: FIRST) ?: return true
                val container = mountHost(parent)?.view as? ViewGroup ?: return true
                val manager = pageManager ?: return true
                parent.removeView(page)
                if (!container.isLaidOut && container.width > 0 && container.height > 0) {
                    container.layout(container.left, container.top, container.right, container.bottom)
                }
                if (manager.findFragmentByTag(FIRST) == null) {
                    (first.parent as? ViewGroup)?.removeView(first)
                    val base = fragment(first, canPop = canExitHost())
                    if (entries.isEmpty()) entries.add(base)
                    manager.beginTransaction().add(container.id, base, FIRST).commitNow()
                }
                val from = manager.findFragmentById(container.id) ?: return true
                val fromPage = from as? BakePageFragment
                val atomicReplace = isReplace && ownsTop() && entries.size >= 2
                val below = if (atomicReplace) entries.getOrNull(entries.size - 2) else fromPage
                val tabBarHostCandidate = (below?.pageContainer ?: below?.page as? ViewGroup)
                val next = fragment(page, canPop = true).apply {
                    this.hidesTabBar = this@Enter.hidesTabBar
                    this.popEnterTransition = transition.popEnter
                }
                val nextHost = next.ensureContainer(activity)?.also {
                    it.fitToParent(container)
                    next.syncHeader()
                }
                if (atomicReplace) {
                    val replacedKey = from.tag
                    var notified = false
                    val emitReplaced: () -> Unit = {
                        if (!notified && replacedKey != null) {
                            notified = true
                            protectedKeys.remove(replacedKey)
                            root.post { popped(replacedKey) }
                        }
                    }
                    notifyReplacedOutgoing = emitReplaced
                    fromPage?.removed = emitReplaced
                    entries.remove(fromPage)
                }
                entries.add(next)
                if (isActive()) {
                    fromPage?.syncHeader()
                    if (hidesTabBar) {
                        if (below?.hidesTabBar != true) {
                            onTabBarHostChanged(tabBarHostCandidate)
                        }
                    } else if (fromPage?.hidesTabBar == true) {
                        onTabBarHostChanged(nextHost ?: page as? ViewGroup)
                    }
                }
                val activeEnter: Transition?
                val activeExit: Transition?
                if (atomicReplace && replaceAnimation != "push") {
                    // Both sides of one pop. Null means that the side stays still, as the page under a zoom does.
                    activeEnter = if (fromPage != null) fromPage.popEnterTransition else transition.popEnter
                    activeExit = if (fromPage != null) fromPage.returnTransition as Transition? else transition.popExit
                } else {
                    activeEnter = transition.enter
                    activeExit = transition.exit
                }
                // FragmentManager otherwise animates each text and icon by its own width.
                val exitGroup = activeExit is BakeScreenTimelineTransition
                val enterGroup = activeEnter is BakeScreenTimelineTransition
                (from.view as? ViewGroup)?.isTransitionGroup = exitGroup
                (nextHost ?: page as? ViewGroup)?.isTransitionGroup = enterGroup
                if (!exitGroup) (fromPage?.page as? ViewGroup)?.isTransitionGroup = false
                if (!enterGroup) (page as? ViewGroup)?.isTransitionGroup = false
                if (atomicReplace) {
                    val belowGroup = transition.popEnter is BakeScreenTimelineTransition
                    (below?.pageContainer ?: below?.view as? ViewGroup)?.isTransitionGroup = belowGroup
                    if (!belowGroup) (below?.page as? ViewGroup)?.isTransitionGroup = false
                }
                from.exitTransition = activeExit
                below?.reenterTransition = transition.popEnter
                next.enterTransition = activeEnter
                next.returnTransition = transition.popExit
                next.entered = {
                    if (isActive()) syncTabBarOwnership()
                    onStackChanged()
                    root.post { entered(key) }
                }
                destination = next
                next.removed = {
                    if (pending === this) finish()
                    popping = false
                    entries.remove(next)
                    protectedKeys.remove(key)
                    if (isActive()) syncTabBarOwnership()
                    onStackChanged()
                    root.post { popped(key) }
                }
                next.postponeEnterTransition()
                try {
                    if (atomicReplace) {
                        manager.popBackStack()
                    }
                    val transaction = manager.beginTransaction().setReorderingAllowed(true)
                    // Screens may reuse one id (a same-id zoom), so look in the outgoing screen first.
                    val fromKey = if (from.tag == FIRST) tab?.rootKey ?: FIRST else from.tag
                    val source = if (transition.sharedElement != null) {
                        sourceId?.let { id -> fromKey?.let { findWithin(it, id) } ?: find(id) }
                    } else null
                    if (source != null && source.isShown && source.width > 0 && source.height > 0) {
                        source.transitionName = sourceId
                        val enter = transition.sharedElement?.restoresSourceWhenDone(source)
                        val back = transition.sharedElementReturn
                        next.sharedElementEnterTransition = enter
                        next.sharedElementReturnTransition = if (back === transition.sharedElement) enter else back?.restoresSourceWhenDone(source)
                        transaction.addSharedElement(source, key)
                    }
                    transaction.replace(container.id, next, key).addToBackStack(STACK).commit()
                } catch (_: IllegalStateException) {
                    entries.remove(next)
                    destination = null
                    cancel()
                    return true
                }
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
                val target = targetId?.let { findWithin(key, it) }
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
                notifyReplacedOutgoing?.invoke()
                val manager = pageManager
                if (manager != null && !cannotCommit) {
                    popping = true
                    runCatching { manager.popBackStack() }.onFailure { popping = false }
                } else {
                    root.post { popped(key) }
                }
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
        const val HOST = "bn-stack"
        const val STACK = "BakeNativeScreen"
    }
}
