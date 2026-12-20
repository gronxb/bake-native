#pragma once
#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint32_t tag, flags, node_id[2];
    float xywh[4];
    uint32_t payload[8];
} BakePaintItem;

_Static_assert(sizeof(BakePaintItem) == 64, "paint stride");
_Static_assert(_Alignof(BakePaintItem) == 4, "paint alignment");
_Static_assert(offsetof(BakePaintItem, tag) == 0, "tag");
_Static_assert(offsetof(BakePaintItem, flags) == 4, "flags");
_Static_assert(offsetof(BakePaintItem, node_id) == 8, "node id");
_Static_assert(offsetof(BakePaintItem, xywh) == 16, "box");
_Static_assert(offsetof(BakePaintItem, payload) == 32, "payload");
