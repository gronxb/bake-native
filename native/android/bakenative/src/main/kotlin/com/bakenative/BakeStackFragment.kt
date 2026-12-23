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
 * is not on that way, a callback of our own pops the page, without the preview of the gesture.
 */
internal open class BakeStackFragment : Fragment() {
    /** Not saved: a restored fragment has no JavaScript behind it any more, and removes itself. */
    private var attachedToRuntime = false
    private var onEnded: (() -> Unit)? = null
    private var place: ViewGroup? = null

    /** The same for every view of this fragment: the pages look their container up by it. */
    private val viewId = View.generateViewId()

    /** Whether Back is for a page of this stack: one is pushed, and no entry of the host came after it. */
    private var isOpen = false
    private var order = 0L
    private var displaced = WeakReference<Fragment>(null)

    /** For each pushed page, how many entries the managers above had when it came. */
    private val marks = ArrayList<IntArray>()
    private var above: List<FragmentManager> = emptyList()
    private var syncing = false
    private var syncPosted = false
    private val main = Handler(Looper.getMainLooper())

    /** False for a tab that is not selected. It leaves Back alone. */
    var isSelected = true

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
                childFragmentManager.popBackStack()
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
        val next = if (isAdded) successor(parentFragmentManager) else null
        release()
        if (!isAdded) return
        removeFrom(parentFragmentManager, this, next)
        (next as? BakeStackFragment)?.syncLater()
    }

    private fun release() {
        onEnded = null
        attachedToRuntime = false
        isOpen = false
        marks.clear()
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
        requireActivity().onBackPressedDispatcher.addCallback(this, back)
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View =
        BakeView(requireContext()).apply {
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

    override fun onPrimaryNavigationFragmentChanged(isPrimaryNavigationFragment: Boolean) = sync()

    fun fit() {
        val place = place ?: return
        (view as? BakeView)?.applyFrame(0, 0, place.width, place.height)
    }

    /** Becomes the primary fragment of its manager. False when the manager cannot do it now. */
    fun takePrimary(): Boolean {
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

    private fun givePrimary(manager: FragmentManager): Boolean {
        val next = successor(manager)
        if (!setPrimary(manager, next)) return false
        (next as? BakeStackFragment)?.sync()
        return true
    }

    private fun setPrimary(manager: FragmentManager, fragment: Fragment?): Boolean = try {
        manager.beginTransaction().setPrimaryNavigationFragment(fragment).commitNow()
        true
    } catch (_: IllegalStateException) {
        false
    }

    private fun isIn(manager: FragmentManager, fragment: Fragment) =
        fragment.isAdded && fragment.parentFragmentManager === manager

    /** Another stack in [manager] that Back is for. The one that pushed last comes first. */
    private fun openNeighbour(manager: FragmentManager): BakeStackFragment? =
        manager.fragments.filterIsInstance<BakeStackFragment>()
            .filter { it !== this && it.isOpen && it.isSelected }
            .maxByOrNull { it.order }

    private fun successor(manager: FragmentManager): Fragment? =
        openNeighbour(manager) ?: displaced.get()?.takeIf { it !== this && isIn(manager, it) }

    /** Reads the back stacks. True when a page came since the last time. */
    private fun measure(): Boolean {
        val count = childFragmentManager.backStackEntryCount
        val now = IntArray(above.size) { above[it].backStackEntryCount }
        while (marks.size > count) marks.removeAt(marks.lastIndex)
        for (mark in marks) for (i in now.indices) mark[i] = minOf(mark[i], now[i])
        val grew = marks.size < count
        while (marks.size < count) marks.add(now.clone())
        if (grew) order = ++pushes
        isOpen = count > 0 && now.indices.all { now[it] <= marks[count - 1][it] }
        return grew
    }

    private fun sync() {
        if (syncing || !attachedToRuntime || !isAdded) return
        syncing = true
        try {
            val grew = measure()
            val manager = parentFragmentManager
            val current = manager.primaryNavigationFragment
            val done = when {
                isOpen -> !mayTake(current, grew) || takePrimary()
                current !== this -> true
                staysPrimary && openNeighbour(manager) == null -> true
                else -> givePrimary(manager)
            }
            // The manager is running a transaction. After saved state `onStart` does it.
            if (!done && !manager.isStateSaved) syncLater()
            back.isEnabled = isOpen && isSelected && !otherIsPrimary(manager) && !isReachedBySystemBack()
        } finally {
            syncing = false
        }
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
    private fun mayTake(current: Fragment?, grew: Boolean): Boolean = isSelected && current !== this &&
        (grew || current === displaced.get() || (current is BakeStackFragment && !current.isOpen))

    private fun otherIsPrimary(manager: FragmentManager): Boolean {
        val primary = manager.primaryNavigationFragment as? BakeStackFragment ?: return false
        return primary !== this && primary.isOpen
    }

    private fun isReachedBySystemBack(): Boolean = generateSequence<Fragment>(this) { it.parentFragment }
        .all { it.parentFragmentManager.primaryNavigationFragment === it }

    private companion object {
        const val DISPLACED = "bn-displaced"

        /** Main thread only. */
        var pushes = 0L
    }
}
