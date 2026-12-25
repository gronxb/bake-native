package com.bakenative

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.activity.OnBackPressedCallback
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import java.lang.ref.WeakReference

/** The manager that owns the place where [root] is: the one of the host's Fragment, or the one of the activity. */
internal fun nearestFragmentManager(root: View, activity: FragmentActivity): FragmentManager? {
    if (!root.isAttachedToWindow) return null
    // It throws for a context that is no FragmentActivity, and for a Fragment that is being removed.
    return try {
        FragmentManager.findFragmentManager(root)
    } catch (_: IllegalStateException) {
        activity.supportFragmentManager
    }
}

/** Removes [fragment] now, or right after the transaction that [manager] is running. Saved state does not stop it. */
private fun removeFrom(manager: FragmentManager, fragment: Fragment, nextPrimary: Fragment?) {
    fun removal() = manager.beginTransaction().remove(fragment).apply {
        if (manager.primaryNavigationFragment === fragment) setPrimaryNavigationFragment(nextPrimary)
    }
    try {
        removal().commitNowAllowingStateLoss()
    } catch (_: IllegalStateException) {
        removal().commitAllowingStateLoss()
    }
}

/**
 * Holds the pages of one stack in a `FragmentManager` of its own, so that neither the host's Fragments nor another
 * root can mix with them. It adds its view to [place] itself: with a container id AndroidX would look the container
 * up again whenever the host's Fragment builds its view, and throw when the host has not put the root back yet.
 *
 * AndroidX sends system Back to a child manager only along the primary navigation fragments. While a page is open
 * this fragment is the primary one of its manager, and the one it took that from gets it back. If the host's Fragment
 * is not on that way, a callback of our own pops the page, without the preview of the gesture. Of all the stacks in
 * an activity only the [top] one takes Back.
 */
internal open class BakeStackFragment : Fragment() {
    /** Not saved: a restored fragment has no JavaScript behind it any more, and removes itself. */
    private var attachedToRuntime = false
    private var onEnded: (() -> Unit)? = null
    private var place: ViewGroup? = null

    /** The same for every view of this fragment: the pages look their container up by it. */
    private val viewId = View.generateViewId()

    /** Whether Back is for a page of this stack: one is pushed, no entry of the host came after it, and the user sees it. */
    private var isOpen = false
    private var displaced = WeakReference<Fragment>(null)

    /** What was true when a page came: its place among all pushes, and how many entries the managers above had. */
    private class Mark(val order: Long, val entries: IntArray)

    /** One for each pushed page. */
    private val marks = ArrayList<Mark>()
    private var above: List<FragmentManager> = emptyList()
    private var syncing = false
    private var syncPosted = false
    private val main = Handler(Looper.getMainLooper())

    /** The host hid or showed a Fragment or a view around this stack. */
    var onHidden: () -> Unit = {}

    /**
     * False while a Fragment or a view around this stack is hidden, or the dialog that it is in. The view of the
     * activity's window does not count: the system hides it while the activity is stopped.
     */
    val isInView: Boolean
        get() = !isHidden && generateSequence<View>(view) { it.parent as? View }
            .all { it.visibility == View.VISIBLE || it.parent == null || it === activity?.window?.decorView }

    /** [isInView] at the last [measure]. */
    private var wasInView = true

    /** The page at a depth of this stack that Back must not remove, by its key. The first page has depth 0. */
    var protectedPage: (depth: Int) -> String? = { null }
    var onPrevented: (String) -> Unit = {}

    /** False for a tab that is not selected. It leaves Back alone, and so do the stacks in its pages. */
    private var isSelected = true

    /** Its place among all selections. */
    var selection = 0L
        private set

    /** The stacks of which only one is selected at a time, such as the tabs of a root. */
    protected open val siblings: Iterable<BakeStackFragment> get() = emptyList()

    private var lastOuter = WeakReference<BakeStackFragment>(null)

    /** The stack that holds this one in a page. A covered page is out of the window, so the last answer stays. */
    val outer: BakeStackFragment?
        get() {
            val place = place?.takeIf { it.isAttachedToWindow }
            if (place != null) {
                val around = generateSequence(place.parent as? View) { it.parent as? View }
                lastOuter = WeakReference(around.firstNotNullOfOrNull { view -> stacks.firstOrNull { it.place === view } })
            }
            return lastOuter.get()?.takeIf(stacks::contains)
        }

    /** Selected and not covered, in a stack that is active. Two stacks beside each other can both be it. */
    val isInFront: Boolean get() = isSelected && outer?.let { it.isActive && it.shows(place) } != false

    /** In front, and the one selected last of those beside it. */
    val isActive: Boolean
        get() = isInFront && siblings.none { it.selection > selection && it.outer === outer && it.isInFront }

    /** Whether [place] is not under a later page of this stack. */
    private fun shows(place: View?): Boolean {
        val page = (if (isAdded) childFragmentManager.fragments.lastOrNull()?.view else null) ?: return true
        return generateSequence(place) { it.parent as? View }.any { it === page }
    }

    /** A tab stays the primary fragment without a page too. */
    protected open val staysPrimary: Boolean get() = false

    private val resize = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> fit() }
    private val reattach = object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(v: View) = fit()
        override fun onViewDetachedFromWindow(v: View) = Unit
    }

    private val stackChanges = object : FragmentManager.OnBackStackChangedListener {
        override fun onBackStackChanged() = sync()

        /** The end of a Back gesture. AndroidX counts its entry until this returns, and says nothing after it. */
        override fun onBackStackChangeCommitted(fragment: Fragment, pop: Boolean) = syncLater()
    }

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            sync()
            if (isEnabled) {
                if (!prevent()) childFragmentManager.popBackStack()
            } else {
                requireActivity().onBackPressedDispatcher.onBackPressed()
            }
        }
    }

    /** False when [manager] cannot take it now, because its state is saved or it runs a transaction. */
    fun mount(manager: FragmentManager, place: ViewGroup, tag: String, onEnded: () -> Unit): Boolean {
        attachedToRuntime = true
        this.place = place
        this.onEnded = onEnded
        return try {
            manager.beginTransaction().add(this, tag).commitNow()
            true
        } catch (_: IllegalStateException) {
            false
        }
    }

    /** The end of the stack. Whatever still waits for [removeFrom] holds nothing of the root. */
    fun end() {
        val activity = activity
        val next = if (isAdded) successor(parentFragmentManager) else null
        release()
        if (isAdded) removeFrom(parentFragmentManager, this, next)
        syncOthers(activity)
    }

    private fun release() {
        onEnded = null
        onHidden = {}
        protectedPage = { null }
        onPrevented = {}
        attachedToRuntime = false
        isOpen = false
        marks.clear()
        stacks.remove(this)
        back.remove()
        main.removeCallbacksAndMessages(null)
        if (isAdded) childFragmentManager.removeOnBackStackChangedListener(stackChanges)
        for (manager in above) manager.removeOnBackStackChangedListener(stackChanges)
        above = emptyList()
        leavePlace()
        place = null
    }

    private fun leavePlace() {
        place?.removeOnLayoutChangeListener(resize)
        val view = view ?: return
        view.removeOnAttachStateChangeListener(reattach)
        (view.parent as? ViewGroup)?.removeView(view)
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (!attachedToRuntime) {
            val primary = state?.let {
                try {
                    parentFragmentManager.getFragment(it, DISPLACED)
                } catch (_: IllegalStateException) {
                    null
                }
            }
            removeFrom(parentFragmentManager, this, primary)
            return
        }
        above = generateSequence<Fragment>(this) { it.parentFragment }.map { it.parentFragmentManager }.toList()
        for (manager in above) manager.addOnBackStackChangedListener(stackChanges)
        childFragmentManager.addOnBackStackChangedListener(stackChanges)
        stacks.add(this)
        val dispatcher = requireActivity().onBackPressedDispatcher
        dispatcher.addCallback(this, back)
        // The child manager has added its callback by then: it began to observe before this.
        lifecycle.addObserver(LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) BakeBackDispatcher.keepOpenOnTop(dispatcher)
        })
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View =
        object : BakeView(requireContext()) {
            /** Also called when only the window comes or goes, which changes nothing here. */
            override fun onVisibilityAggregated(isVisible: Boolean) {
                super.onVisibilityAggregated(isVisible)
                if (wasInView != isInView) sync()
            }
        }.apply {
            id = viewId
            // Until a page is in it, the content under this empty view gets the touches.
            passesPointerThrough = true
        }

    override fun onViewCreated(view: View, state: Bundle?) {
        val place = place ?: return
        place.addView(view)
        place.addOnLayoutChangeListener(resize)
        view.addOnAttachStateChangeListener(reattach)
        fit()
    }

    override fun onStart() {
        super.onStart()
        sync()
    }

    override fun onDestroyView() {
        leavePlace()
        super.onDestroyView()
    }

    /** Also when the host's Fragment ends and takes this one with it. */
    override fun onDestroy() {
        super.onDestroy()
        val ended = onEnded
        release()
        ended?.invoke()
        syncOthers(activity)
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        if (!isAdded || parentFragmentManager.primaryNavigationFragment !== this) return
        var primary = displaced.get()
        if (primary is BakeStackFragment) primary = primary.displaced.get()
        if (primary != null && isIn(parentFragmentManager, primary)) {
            parentFragmentManager.putFragment(state, DISPLACED, primary)
        }
    }

    /** AndroidX also calls this when the host hides a Fragment further up. */
    override fun onHiddenChanged(hidden: Boolean) = sync()

    override fun onPrimaryNavigationFragmentChanged(isPrimaryNavigationFragment: Boolean) = sync()

    fun fit() {
        val place = place ?: return
        (view as? BakeView)?.applyFrame(0, 0, place.width, place.height)
    }

    private fun takePrimary(): Boolean {
        val manager = parentFragmentManager
        val current = manager.primaryNavigationFragment
        if (current === this) return true
        val last = displaced
        val ours = current as? BakeStackFragment
        displaced = if (ours != null && (staysPrimary || !ours.staysPrimary)) ours.displaced else WeakReference(current)
        if (displaced.get() === this) displaced = last
        if (!setPrimary(manager, this)) return false
        ours?.sync()
        return true
    }

    /** The user selected this tab. False when its manager cannot do it now. */
    fun select(): Boolean {
        isSelected = true
        selection = ++selections
        if (!takePrimary()) return false
        sync()
        syncOthers(activity)
        return true
    }

    fun deselect() {
        isSelected = false
        sync()
        syncOthers(activity)
    }

    private fun setPrimary(manager: FragmentManager, fragment: Fragment?): Boolean = try {
        manager.beginTransaction().setPrimaryNavigationFragment(fragment).commitNow()
        true
    } catch (_: IllegalStateException) {
        false
    }

    private fun isIn(manager: FragmentManager, fragment: Fragment) =
        fragment.isAdded && fragment.parentFragmentManager === manager

    /** The stack in this activity that Back is for: the innermost one at the page that came last. */
    private fun top(except: BakeStackFragment? = null): BakeStackFragment? =
        innermost(
            stacks.filter { it !== except && it.isOpen && it.isActive && it.activity === activity },
            newest = { it.marks.last().order },
            outer = { it.outer },
        )

    private fun successor(manager: FragmentManager): Fragment? =
        top(except = this)?.takeIf { isIn(manager, it) }
            ?: displaced.get()?.takeIf { it !== this && isIn(manager, it) }

    /** Reads the back stacks. True when a page came since the last time. */
    private fun measure(): Boolean {
        val count = childFragmentManager.backStackEntryCount
        val now = IntArray(above.size) { above[it].backStackEntryCount }
        while (marks.size > count) marks.removeAt(marks.lastIndex)
        for (mark in marks) for (i in now.indices) mark.entries[i] = minOf(mark.entries[i], now[i])
        val grew = marks.size < count
        while (marks.size < count) marks.add(Mark(++pushes, now.clone()))
        wasInView = isInView
        isOpen = count > 0 && wasInView && now.indices.all { now[it] <= marks[count - 1].entries[it] }
        return grew
    }

    private fun sync() {
        if (syncing || !attachedToRuntime || !isAdded) return
        syncing = true
        val wasOpen = isOpen
        val before = wasInView
        val pages = marks.size
        val grew = measure()
        try {
            val manager = parentFragmentManager
            val current = manager.primaryNavigationFragment
            val top = top()
            val done = when {
                top === this -> !mayTake(current, grew) || takePrimary()
                current !== this -> true
                staysPrimary && (marks.isEmpty() || (top == null && wasInView)) -> true
                else -> setPrimary(manager, successor(manager))
            }
            // The manager is running a transaction. After saved state `onStart` does it.
            if (!done && !manager.isStateSaved) syncLater()
            // AndroidX added its own callback before this one, so this one is asked first.
            back.isEnabled = top === this && (topProtected() != null || !isReachedBySystemBack())
        } finally {
            syncing = false
        }
        if (before != wasInView) onHidden()
        if (pages != marks.size || wasOpen != isOpen) syncOthers(activity)
    }

    /** Read from the back stack: a page that is animating out is no longer the top one. */
    private fun topProtected(): String? =
        if (isAdded) childFragmentManager.backStackEntryCount.takeIf { it > 0 }?.let(protectedPage) else null

    /** Tells the app that the user tried to leave a page that stays. False when the top page may go. */
    fun prevent(): Boolean {
        onPrevented(topProtected() ?: return false)
        return true
    }

    /** A page of this stack is protected now, or free again. */
    fun protectionChanged() = sync()

    private fun syncOthers(activity: FragmentActivity?) {
        for (other in stacks.toList()) if (other !== this && other.activity === activity) other.sync()
    }

    private fun syncLater() {
        if (syncPosted || !attachedToRuntime) return
        syncPosted = true
        main.post {
            syncPosted = false
            sync()
        }
    }

    /** A primary fragment that the host set after our page came stays. */
    private fun mayTake(current: Fragment?, grew: Boolean): Boolean = current !== this &&
        (grew || current === displaced.get() || current is BakeStackFragment)

    private fun isReachedBySystemBack(): Boolean = generateSequence<Fragment>(this) { it.parentFragment }
        .all { it.parentFragmentManager.primaryNavigationFragment === it }

    private companion object {
        const val DISPLACED = "bn-displaced"

        /** Those that live, for [top]. Each leaves with its root, its fragment or its activity. Main thread only. */
        val stacks = ArrayList<BakeStackFragment>()
        var pushes = 0L
        var selections = 0L
    }
}
