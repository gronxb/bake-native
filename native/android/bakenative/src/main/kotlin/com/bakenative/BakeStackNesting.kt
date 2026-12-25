package com.bakenative

/**
 * Which of these stacks Back, the header and the tab bar are for: from the [newest] one inwards, as long as a page of it
 * holds another of them. [outer] is the stack that holds a stack in one of its pages. Null without candidates.
 */
internal fun <S : Any> innermost(candidates: List<S>, newest: (S) -> Long, outer: (S) -> S?): S? {
    fun isIn(stack: S, around: S) = generateSequence(outer(stack), outer).any { it === around }
    return generateSequence(candidates.maxByOrNull(newest)) { around ->
        candidates.filter { isIn(it, around) }.maxByOrNull(newest)
    }.lastOrNull()
}
