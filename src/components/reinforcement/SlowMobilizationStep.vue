<script setup lang="ts">
import { computed, reactive } from 'vue'

import { BaseButton, BaseTag, RuleTip } from '@/components/base'
import type { CounterPickerItem } from '@/components/game'
import { SessionStep } from '@/components/session'
import { counterImageUrlOf, useWorkbenchStore } from '@/stores'

/**
 * 专规 2.4 慢动员（v32 定稿：一行键值 + 40×40 阵列 + 单一提交键）
 *
 * 规则判断仍全部走 store：这里只保留本段未提交的勾选与一句话错误。
 * 同一回合有多支集团军有配额时，全部**上下分栏**放进同一个窗口；
 * 每栏只摆阵列，窗底一个「提交」一次交完所有集团军（用户 2026-12-09：
 * 慢动员是必须且等额解锁，逐支提交没有意义）。仍不再用下拉框逐支切换。
 */

const props = defineProps<{ embedded: boolean }>()

const workbench = useWorkbenchStore()

const SLOW_ARMIES = ['30th', '28th', '24th'] as const
type SlowArmy = (typeof SLOW_ARMIES)[number]

/** 每支集团军各自的未提交勾选；分栏后互不覆盖 */
const slowMobilizationPicks = reactive<Record<SlowArmy, string[]>>({
  '30th': [],
  '28th': [],
  '24th': [],
})

const slowFinishErrors = reactive<Record<SlowArmy, string>>({
  '30th': '',
  '28th': '',
  '24th': '',
})

type SlowMobilizationGroup = {
  army: SlowArmy
  quota: number
  required: number
  items: CounterPickerItem[]
  picked: number
  error: string
}

/** 本回合真正有活的集团军；当日配额已用尽的分栏当场收起 */
const slowMobilizationGroups = computed<SlowMobilizationGroup[]>(() =>
  SLOW_ARMIES.flatMap((army) => {
    const required = workbench.slowMobilizationRequiredOf(army)
    if (required <= 0) return []
    const picks = slowMobilizationPicks[army]
    const candidates = workbench.slowMobilizationLockedOf(army)
    const selected = candidates.filter((unit) => picks.includes(unit.instanceId))
    return [
      {
        army,
        quota: workbench.slowMobilizationQuotaOf(army),
        required,
        picked: selected.length,
        error: slowFinishErrors[army],
        items: candidates.map((unit) => ({
          id: unit.instanceId,
          imageUrl: counterImageUrlOf(unit),
          name: `${unit.name}（${army} 集团军，仍锁定）`,
          selected: picks.includes(unit.instanceId),
          hex: unit.hex,
        })),
      },
    ]
  }),
)

/** 悬停阵列里的一枚 ⇒ 同步地图高亮它所在的格 */
function hoverUnit(id: string | null): void {
  const unit = id === null ? null : (workbench.units.find((item) => item.instanceId === id) ?? null)
  workbench.setHoverHex(unit?.hex ?? null)
}

function toggleSlowMobilizationPick(army: SlowArmy, instanceId: string): void {
  slowFinishErrors[army] = ''
  const picks = slowMobilizationPicks[army]
  const index = picks.indexOf(instanceId)
  if (index >= 0) {
    picks.splice(index, 1)
    return
  }
  if (picks.length >= workbench.slowMobilizationQuotaOf(army)) return
  picks.push(instanceId)
}

/**
 * 窗底一次提交：先逐栏等额校验，任何一栏没凑满就整次不打草稿地退回；
 * 全部凑满才按集团军分批发给 store（2.4 一次只收同一集团军），
 * 最后一笔交完由 store 自动收束到重建段。
 */
function submitSlowMobilizationAll(): void {
  for (const army of SLOW_ARMIES) slowFinishErrors[army] = ''
  const groups = slowMobilizationGroups.value
  let missing = false
  for (const group of groups) {
    const picks = slowMobilizationPicks[group.army]
    if (picks.length !== group.required) {
      slowFinishErrors[group.army] =
        picks.length < group.required
          ? `还差 ${group.required - picks.length} 个师未选`
          : `多选 ${picks.length - group.required} 个师（应等额 ${group.required}）`
      missing = true
    }
  }
  if (missing) return
  const batches = groups.map((group) => ({
    army: group.army,
    ids: [...slowMobilizationPicks[group.army]],
  }))
  for (const batch of batches) {
    if (!workbench.unlockSlowMobilizationBatch(batch.ids)) {
      slowFinishErrors[batch.army] = '提交被规则拒绝，详见日志'
      return
    }
    slowMobilizationPicks[batch.army] = []
  }
}

/** 慢动员段结束（当日仍有未用满配额时拒绝） */
function finishSlowSegment(): void {
  for (const army of SLOW_ARMIES) slowFinishErrors[army] = ''
  if (!workbench.endSlowMobilizationSegmentNow()) {
    const first = slowMobilizationGroups.value[0]
    if (first !== undefined) {
      slowFinishErrors[first.army] = '按表 2-2 还有未用满的当日配额：请先在窗底点「提交」'
    }
  }
}

/** 某支集团军已解锁的师＋解锁履历（非 sheet 完整页回执） */
function unlockedOf(army: SlowArmy): { instanceId: string; name: string; at: string }[] {
  return workbench.units
    .filter((unit) => unit.slowMobilizationArmy === army && !unit.locked)
    .map((unit) => {
      const at = workbench.slowMobilizationUnlockedAt(unit.instanceId)
      return {
        instanceId: unit.instanceId,
        name: unit.name,
        at: at === null ? '履历未开局' : `${at.date} / 第 ${at.turn} 回合`,
      }
    })
}

const finishLabel = computed<string>(() => (props.embedded ? '完成' : '结束本段'))
</script>

<template>
  <SessionStep
    item="reinforce:slow"
    :ackable="!embedded"
    :ack-label="finishLabel"
    :bare="embedded"
    @ack="finishSlowSegment()"
  >
    <!-- v32 定稿：一行键值 + 40×40 阵列 + 单一提交键，不再铺小节标题和说明 -->
    <div v-if="!embedded" class="repl-sub">
      慢动员
      <RuleTip rule="专规 2.4">
        被锁的师不能移动、不能拆 breakdown；按表 2-2 逐日解锁（玩家在锁定师中自选）。
      </RuleTip>
    </div>
    <!--
      用户 2026-11-30（定稿）：2.4 的解锁＝**点这一排算子图**选中本回合要解锁的师（点第二下取消），
      凑满「今日应解锁」后提交；原来并排的「仍锁定」复选框列是同一批师的第二遍，已删。
      用户 2026-12-09：同日多支集团军 ⇒ 同一窗口上下分栏；每栏只摆阵列，
      窗底一个「提交」一次交完所有集团军（必须且等额，逐支提交没有意义）。
    -->
    <div
      v-for="group in slowMobilizationGroups"
      :key="group.army"
      class="repl-slow__grp"
      :data-testid="`slow-group-${group.army}`"
    >
      <div class="repl-kv repl-kv--row" data-testid="slow-kv">
        <span class="repl-slow__army">{{ group.army }} 集团军</span>
        <span
          >配额 <b>{{ group.quota }}</b></span
        >
        <span
          >应解锁 <b>{{ group.required }}</b></span
        >
        <span
          >已选 <b>{{ group.picked }}</b></span
        >
      </div>
      <div v-if="group.items.length > 0" class="repl-pk" data-testid="slow-pk">
        <button
          v-for="item in group.items"
          :key="item.id"
          type="button"
          class="repl-pk__c"
          :class="{ 'repl-pk__c--on': item.selected }"
          :title="item.name"
          :aria-label="item.name"
          :aria-pressed="item.selected"
          @click="toggleSlowMobilizationPick(group.army, item.id)"
          @mouseenter="hoverUnit(item.id)"
          @mouseleave="hoverUnit(null)"
        >
          <img v-if="item.imageUrl !== null" :src="item.imageUrl" :alt="item.name" />
          <span v-else class="repl-pk__nm">{{ item.name }}</span>
        </button>
      </div>
      <p v-if="group.error !== ''" class="warn repl-warn" data-testid="slow-finish-error">
        {{ group.error }}
      </p>
      <p v-if="!embedded && unlockedOf(group.army).length > 0" class="muted repl-slow__history">
        <BaseTag>已解锁</BaseTag>
        <span v-for="item in unlockedOf(group.army)" :key="item.instanceId">
          {{ item.name }}（{{ item.at }}）
        </span>
      </p>
    </div>
    <div class="repl-foot repl-slow__foot" data-testid="slow-submit">
      <BaseButton variant="primary" size="sm" @click="submitSlowMobilizationAll()">
        提交
      </BaseButton>
    </div>
  </SessionStep>
</template>

<style scoped src="./ReinforcementPanel.css"></style>
