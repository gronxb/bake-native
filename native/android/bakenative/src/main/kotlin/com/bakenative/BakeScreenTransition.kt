package com.bakenative

import androidx.transition.ChangeBounds
import androidx.transition.ChangeClipBounds
import androidx.transition.ChangeImageTransform
import androidx.transition.ChangeTransform
import androidx.transition.Fade
import androidx.transition.Transition
import androidx.transition.TransitionSet

/** A fresh set of AndroidX transitions for one push and its matching back operation. */
class BakeScreenTransition(
    val enter: Transition? = Fade(),
    val exit: Transition? = Fade(),
    val popEnter: Transition? = exit,
    val popExit: Transition? = enter,
    val sharedElement: Transition? = null,
    val sharedElementReturn: Transition? = sharedElement,
) {
    internal companion object {
        internal fun fromPreset(
            preset: ScreenPresetName,
            context: Map<*, *>,
        ): BakeScreenTransition {
            val definition = BakeScreenAnimationPresets.resolve(preset, context)
            return BakeScreenTransition(
                enter = BakeScreenTimelineTransition(definition.push.enter, definition.push.exitZOrder, isAppearing = true),
                exit = BakeScreenTimelineTransition(definition.push.exit, definition.push.exitZOrder, isAppearing = false),
                popEnter = BakeScreenTimelineTransition(definition.pop.enter, definition.pop.exitZOrder, isAppearing = true),
                popExit = BakeScreenTimelineTransition(definition.pop.exit, definition.pop.exitZOrder, isAppearing = false),
            )
        }

        val builtIns: Map<String, (Map<*, *>) -> BakeScreenTransition> = buildMap {
            for (preset in ScreenPresetName.entries) {
                put(preset.stringName) { context -> fromPreset(preset, context) }
            }
            put("zoom") {
                BakeScreenTransition(
                    enter = Fade().setDuration(300),
                    exit = null,
                    popEnter = null,
                    popExit = Fade().setDuration(300),
                    sharedElement = TransitionSet()
                        .addTransition(ChangeBounds())
                        .addTransition(ChangeClipBounds())
                        .addTransition(ChangeTransform())
                        .addTransition(ChangeImageTransform())
                        .setDuration(300),
                )
            }
        }
    }
}
