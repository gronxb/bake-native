package com.bakenative

import android.view.View

internal fun BakeViewHost.bindViewSpecificHandlers(view: View, nodePtr: Long, mask: Int) {
    when (view) {
        is BakeRecyclerList -> {
            activeLists.add(view)
            view.emptyRows.choice = chooseEmptyRows
            view.onSlotRow = { slotIdx, row -> onSetListSlotRow(nodePtr, slotIdx, row) }
            view.onSlotLayout = { slotIdx, row, xDp, yDp ->
                val layoutCb = onSetListSlotLayout
                if (layoutCb != null) {
                    layoutCb(nodePtr, slotIdx, row, xDp, yDp)
                } else {
                    onSetListSlotRow(nodePtr, slotIdx, row)
                }
            }
            view.onContentSize = { widthDp, heightDp ->
                onSetListContentSize(nodePtr, widthDp, heightDp)
            }
            view.onScrollOffset = { xDp, yDp -> onSetScrollOffset(nodePtr, xDp, yDp) }
            if (hasHandlerFlag(mask, HANDLER_SCROLL)) {
                view.onVisibleItemsChange = { json -> onDispatchEvent(nodePtr, "visibleitemschange", 0.0, json) }
                view.setBindHandlers(
                    onBind = { slotIdx, rowPos ->
                        onDispatchEvent(nodePtr, "bind", packListBindPayload(slotIdx, rowPos), null)
                    },
                    onUnbind = if (hasHandlerFlag(mask, HANDLER_LIST_BIND_ONLY)) null else { slotIdx ->
                        onDispatchEvent(nodePtr, "unbind", slotIdx.toDouble(), null)
                    },
                )
                view.onScrollEvent = if (hasHandlerFlag(mask, HANDLER_LIST_BIND_ONLY)) null else { xDp, yDp, contentW, contentH, viewportW, viewportH, isAtEnd ->
                    val payloadJson = buildListScrollEventPayloadJson(
                        xDp, yDp, contentW, contentH, viewportW, viewportH, isAtEnd,
                    )
                    onDispatchEvent(nodePtr, "scroll", yDp.toDouble(), payloadJson)
                }
            } else {
                view.setBindHandlers(null, null)
                view.onScrollEvent = null
                view.onVisibleItemsChange = null
            }
        }
        is BakeScroll -> {
            view.scrollLimitNode = nodePtr
            view.boundHandlerMask = mask
            view.scrollLimit = onScrollLimit
            val dispatchNodeScroll = hasHandlerFlag(mask, HANDLER_SCROLL)
            view.setScrollOptions(0f, false, false)
            view.onScrollPhase = if (!dispatchNodeScroll) null else { phase, x, y ->
                onDispatchEvent(nodePtr, phase, y.toDouble(), linkedMapOf("x" to x.toDouble(), "y" to y.toDouble()))
            }
            view.setScrollDetailHandler { xDp, yDp, heightDp ->
                onSetScrollOffset(nodePtr, xDp, yDp)
                onDispatchHostEvent(
                    "scroll",
                    linkedMapOf<String, Any?>(
                        "x" to xDp.toDouble(),
                        "y" to yDp.toDouble(),
                        "height" to heightDp.toDouble(),
                    ),
                )
                if (dispatchNodeScroll) {
                    onDispatchEvent(
                        nodePtr,
                        "scroll",
                        yDp.toDouble(),
                        linkedMapOf<String, Any?>("x" to xDp.toDouble(), "y" to yDp.toDouble()),
                    )
                }
            }
            view.setScrollHandler(null)
        }
        is BakeTextInput -> {
            view.setSoftEditDispatcher(
                if (nodePtr != 0L) {
                    { type, payload, extra -> dispatchEventFlags(nodePtr, type, payload, extra) }
                } else null,
            )
            view.setInputHandler(
                if (hasHandlerFlag(mask, HANDLER_INPUT)) {
                    { txt -> onDispatchEvent(nodePtr, "input", 0.0, txt) }
                } else null,
            )
            view.setChangeHandler(
                if (hasHandlerFlag(mask, HANDLER_CHANGE)) {
                    { txt -> onDispatchEvent(nodePtr, "change", 0.0, txt) }
                } else null,
            )
            fun focusHandler(flag: Int, type: String): (() -> Unit)? {
                if (!hasHandlerFlag(mask, flag)) return null
                return {
                    batchRegistry.afterBatch {
                        if (viewNodePtrs[view] == nodePtr) onDispatchEvent(nodePtr, type, 0.0, null)
                    }
                }
            }
            view.setFocusHandlers(focusHandler(HANDLER_FOCUS, "focus"), focusHandler(HANDLER_BLUR, "blur"))
            view.setKeyDownHandler(
                if (nodePtr != 0L && (hasHandlerFlag(mask, HANDLER_KEY) || mask != 0)) {
                    { extra -> onDispatchEvent(nodePtr, "keydown", 13.0, extra) }
                } else null,
            )
            view.setSubmitHandler(
                if (hasHandlerFlag(mask, HANDLER_SUBMIT)) {
                    { txt -> onDispatchEvent(nodePtr, "submit", 0.0, txt) }
                } else null,
            )
        }
        is BakeControlView -> {
            val hasPress = hasHandlerFlag(mask, HANDLER_PRESS)
            val hasChange = hasHandlerFlag(mask, HANDLER_CHANGE)
            val hasInput = hasHandlerFlag(mask, HANDLER_INPUT)
            view.onPick = if (nodePtr != 0L && (hasInput || hasChange)) { value ->
                if (hasInput) onDispatchEvent(nodePtr, "input", 0.0, value)
                if (hasChange && viewNodePtrs[view] == nodePtr) onDispatchEvent(nodePtr, "change", 0.0, value)
            } else null
            view.setControlPressHandler(
                if (nodePtr != 0L) {
                    { isChecked ->
                        val flags = dispatchEventFlags(
                            nodePtr,
                            "press",
                            if (isChecked) 1.0 else 0.0,
                            linkedMapOf<String, Any?>("checked" to isChecked),
                        )
                        !isPreventDefaultFlagged(flags)
                    }
                } else null,
            )
            view.setToggleInputHandler(
                if (nodePtr != 0L) {
                    { isChecked ->
                        onDispatchEvent(
                            nodePtr,
                            "input",
                            if (isChecked) 1.0 else 0.0,
                            if (isChecked) "true" else "false",
                        )
                    }
                } else null,
            )
            view.setToggleHandler(
                if (nodePtr != 0L) {
                    { isChecked ->
                        onDispatchEvent(
                            nodePtr,
                            "change",
                            if (isChecked) 1.0 else 0.0,
                            if (isChecked) "true" else "false",
                        )
                    }
                } else null,
            )
            view.bindOuterClick(
                hasPress = hasPress,
                onGenericPress = if (nodePtr != 0L && hasPress) {
                    { onDispatchEvent(nodePtr, "press", 0.0, null) }
                } else null,
            )
            view.setSliderHandlers(
                onInput = if (hasInput) {
                    { v -> onDispatchEvent(nodePtr, "input", v, v.toString()) }
                } else null,
                onChange = if (hasChange) {
                    { v -> onDispatchEvent(nodePtr, "change", v, v.toString()) }
                } else null,
            )
            view.setSelectHandler(
                if (hasChange) {
                    { idx, value -> onDispatchEvent(nodePtr, "change", idx.toDouble(), value) }
                } else null,
            )
        }
        is BakeSwitchView -> {
            if (hasHandlerFlag(mask, HANDLER_CHANGE)) {
                view.setToggleHandler { isChecked ->
                    onDispatchEvent(nodePtr, "change", if (isChecked) 1.0 else 0.0, null)
                }
            } else {
                view.setToggleHandler(null)
            }
        }
        is BakeHeaderView -> {
            view.setHeaderItemHandler(
                if (mask != 0) {
                    { itemId -> onDispatchEvent(nodePtr, "headeritem", 0.0, itemId) }
                } else null,
            )
        }
        is BakeTabBarView -> {
            view.setTabSelectHandler(
                if ((mask and (HANDLER_CHANGE or HANDLER_PRESS)) != 0) {
                    { idx, tabId -> onDispatchEvent(nodePtr, "tabselect", idx.toDouble(), tabId) }
                } else null,
            )
        }
        is BakeModalView -> {
            view.setDismissHandler(
                if (hasHandlerFlag(mask, HANDLER_DISMISS)) {
                    { onDispatchEvent(nodePtr, "dismiss", 0.0, null) }
                } else null,
            )
        }
        is BakeImageView -> {
            if (hasHandlerFlag(mask, HANDLER_LOAD)) {
                val generation = batchRegistry.generation
                fun dispatch(type: String, detail: String?) {
                    if (generation == batchRegistry.generation && viewNodePtrs[view] == nodePtr) {
                        onDispatchEvent(nodePtr, type, 0.0, detail)
                    }
                }
                view.earlyImages = earlyImages
                view.setLoadHandlers(
                    onLoad = { dispatch("load", view.naturalSizeJson()) },
                    onError = { msg -> dispatch("error", msg) },
                )
            } else {
                view.setLoadHandlers(null, null)
            }
        }
        is BakeVideoView -> {
            if (hasHandlerFlag(mask, HANDLER_LOAD)) {
                view.setMediaEventHandler { evType, detail ->
                    onDispatchEvent(nodePtr, evType, 0.0, detail)
                }
            } else {
                view.setMediaEventHandler(null)
            }
        }
    }
}
