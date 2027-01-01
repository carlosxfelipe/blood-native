#include <stdint.h>
int32_t score_next(int64_t now, int64_t first, int64_t second);
uint64_t score_tap(uint64_t history, int32_t team);
int32_t score_count(uint64_t history, int32_t team);
int32_t score_newer(int64_t epoch, int64_t seen, int64_t incoming, int64_t revision);
int32_t score_select(int32_t selected, int32_t incoming);
int64_t score_reset_epoch(int64_t phone, int64_t watch);
