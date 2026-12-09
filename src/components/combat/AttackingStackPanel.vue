<script setup lang="ts">
/**
 * **开战前的「进攻堆叠」阵列**（用户 2026-12-09 定稿方向）
 *
 * 玩家在战斗环节先点若干己方堆叠（9.1b 允许只取堆叠的一部分），这块浮层就从屏幕左侧
 * 把这些堆叠**从上到下排成行**：一行一个堆叠，行头是格号，行内是该堆叠里所有可攻击的
 * 算子，下面挂 step（血量）格。点一枚＝在参战名单里加入/剔除（剔除后整枚压暗），
 * 行尾与面板头显示当前在名单里的 step 合计。
 *
 * 分层纪律：本组件不判规则；能不能加入由 `toggleCombatAttacker` 的既有校验决定，
 * 这里只负责把 `combatAttackerIds` 与 `units` 投影成「按堆叠分行」的样子。
 * 9.4b 地形步保留本浮层给**守方**：只显示攻方各堆叠的格号与战斗力（不露单位明细），
 * 地形按钮由守方逐堆叠指定；其余开战后步骤仍卸载，减员在 `CombatPanel` / 地图入口做。
 */

import { computed, ref, watch } from 'vue'

import { BaseButton } from '@/components/base'
import StackUnitRows from './StackUnitRows.vue'
import {
  groupUnitsByHex,
  stackRowKeyOf,
  type StackRowHex,
  type StackRowUnitView,
  type StackRowView,
} from './unit-stack-rows'
import { areAdjacent } from '@/engine/hex-geometry'
import {
  combatModeAttackBlocked,
  counterImageUrlOf,
  hexLabel,
  useMapViewStore,
  useOnlineStore,
  useWorkbenchStore,
  type ConsoleUnit,
} from '@/stores'

const workbench = useWorkbenchStore()
const mapView = useMapViewStore()
const online = useOnlineStore()

/** 9.4b：进入地形步且轮到守方 ⇒ 本浮层改成「逐攻方堆叠选地形」 */
const canDefenderChooseTerrain = computed(() => {
  if (!online.active) return mapView.canActCombatRole('defender')
  return online.canWrite && mapView.canActCombatRole('defender')
})
const terrainDuty = computed(
  () => workbench.combatState?.step === 'declareTerrain' && canDefenderChooseTerrain.value,
)

/** 本浮层出现的前提：在战斗环节、尚未开战、且已经选了至少一枚攻方；或守方在地形步 */
const visible = computed(
  () =>
    terrainDuty.value ||
    (workbench.combatPickActive &&
      workbench.combatState === null &&
      workbench.combatAttackerIds.length > 0),
)

/** 参战单位（投影顺序＝玩家点选顺序，用于行序） */
const selectedUnits = computed(() =>
  workbench.combatAttackerIds.flatMap((id) => {
    const unit = workbench.units.find((item) => item.instanceId === id)
    return unit === undefined ? [] : [unit]
  }),
)

/**
 * 记下出现过的堆叠
 *
 * 行集合**不能**只从当前参战名单推：把某个堆叠的最后一枚点掉后，那一行会整行消失，
 * 玩家就再也点不回来。故本浮层生命周期内只增不减；换环节 / 开战 / 清空名单时重来。
 */
const knownHexes = ref<StackRowHex[]>([])

function rememberHexes(): void {
  const seen = new Set(knownHexes.value.map(stackRowKeyOf))
  for (const unit of selectedUnits.value) {
    const key = stackRowKeyOf(unit.hex)
    if (seen.has(key)) continue
    seen.add(key)
    knownHexes.value.push(unit.hex)
  }
}

watch(
  () => workbench.combatAttackerIds,
  () => {
    if (workbench.combatAttackerIds.length === 0) {
      knownHexes.value = []
      return
    }
    rememberHexes()
  },
  { immediate: true, deep: true },
)

/** 浮层收起（开战 / 换环节 / 清空名单）时把记住的堆叠一并清掉，下次重来 */
watch(visible, (on) => {
  if (!on) knownHexes.value = []
})

/** 每行的候选：该格所有**当前确实可加入**的己方单位 + 已在名单里的（后者要能点掉） */
function candidateUnitsAt(hex: StackRowHex): ConsoleUnit[] {
  const inRoster = new Set(workbench.combatAttackerIds)
  const target = workbench.battleTarget
  return workbench.units.filter((unit) => {
    if (unit.hex.col !== hex.col || unit.hex.row !== hex.row) return false
    if (unit.side !== workbench.activeSide) return false
    if (inRoster.has(unit.instanceId)) return true
    if (!unit.isCombat || !unit.attackCapable || unit.steps <= 0) return false
    /*
     * 候选必须与 `toggleCombatAttacker` 同一套闸门，否则会渲染出「点得下去、必被打回」的算子：
     * 9.1e 战略模式 / 未释放预备、11.0a 进击阶段模式、9.0 相邻防御格。
     */
    if (combatModeAttackBlocked(unit) !== null) return false
    if (
      workbench.phase === 'exploitation' &&
      !unit.mode.exploit &&
      unit.mode.releasedFromReserve !== true
    )
      return false
    if (target !== null && !areAdjacent(unit.hex, target.hex)) return false
    return true
  })
}

const selectedIds = computed(() => new Set(workbench.combatAttackerIds))

const rows = computed<readonly StackRowView[]>(() =>
  groupUnitsByHex(
    knownHexes.value.map((hex) => ({ id: stackRowKeyOf(hex), hex })),
    hexLabel,
  ).flatMap((group) => {
    const units = candidateUnitsAt(group.hex)
    if (units.length === 0) return []
    return [
      {
        key: group.key,
        label: group.label,
        hex: group.hex,
        units: units.map((unit): StackRowUnitView => ({
          id: unit.instanceId,
          hex: unit.hex,
          name: unit.name,
          imageUrl: counterImageUrlOf(unit),
          steps: unit.steps,
          stepsMax: unit.printedSteps,
          selected: selectedIds.value.has(unit.instanceId),
          dimmed: !selectedIds.value.has(unit.instanceId),
          title: selectedIds.value.has(unit.instanceId)
            ? `${unit.name}｜step ${unit.steps}｜点一下＝移出进攻堆叠`
            : `${unit.name}｜step ${unit.steps}｜点一下＝加入进攻堆叠`,
        })),
      },
    ]
  }),
)

/** 在名单里的 step 合计（稿里右上角那个大数） */
const totalSteps = computed(() =>
  selectedUnits.value.reduce((sum, unit) => sum + Math.max(0, unit.steps), 0),
)

/** 地形步给守方看的总战力（各攻方堆叠战斗力合计；不露单位枚数） */
const totalStrength = computed(() =>
  workbench.combatStackTerrainOptions.reduce((sum, stack) => sum + stack.strength, 0),
)

/** 9.4b：未点选时按引擎口径预选防御格地形（守方仍可改） */
function stackChoiceValue(key: string): string {
  const choice = workbench.combatInputs.stackTerrain[key]
  if (choice !== undefined) return `${choice.kind}|${choice.terrain}`
  const terrain =
    workbench.combatInputs.defenderTerrain || workbench.combatDefenderTerrainOptions[0] || ''
  return terrain === '' ? '' : `hex|${terrain}`
}

function onStackTerrainChange(key: string, value: string): void {
  const [kind, terrain] = value.split('|')
  workbench.combatInputs.stackTerrain = {
    ...workbench.combatInputs.stackTerrain,
    [key]: { kind: kind === 'hexside' ? 'hexside' : 'hex', terrain: terrain ?? '' },
  }
}

function pick(id: string): void {
  workbench.toggleCombatAttacker(id)
}

function hover(id: string | null): void {
  if (id === null) {
    workbench.setHoverHex(null)
    return
  }
  const unit = workbench.units.find((item) => item.instanceId === id)
  workbench.setHoverHex(unit?.hex ?? null)
}
</script>

<template>
  <aside
    v-if="visible"
    class="attacking"
    aria-label="进攻堆叠"
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
    @click.stop
    @wheel.stop
  >
    <header class="attacking__head">
      <span class="attacking__star" aria-hidden="true">★</span>
      <strong class="attacking__title">进攻堆叠</strong>
      <span class="attacking__meta num">
        <template v-if="terrainDuty">
          <span>总战力 {{ totalStrength }}</span>
        </template>
        <template v-else>
          <span>总兵力 {{ totalSteps }}</span>
          <span class="attacking__sep">·</span>
          <span>{{ workbench.combatAttackerIds.length }} 单位</span>
        </template>
      </span>
    </header>
    <div class="attacking__body">
      <div v-if="terrainDuty" class="terrain">
        <div
          v-for="stack in workbench.combatStackTerrainOptions"
          :key="stack.key"
          class="terrain__stack"
        >
          <div class="terrain__head num">
            <span>攻方堆叠 {{ stack.label }}</span>
            <span>战斗力 {{ stack.strength }}</span>
          </div>
          <div class="terrain__options">
            <BaseButton
              v-for="option in stack.options"
              :key="`${option.kind}|${option.terrain}`"
              size="sm"
              :variant="
                stackChoiceValue(stack.key) === `${option.kind}|${option.terrain}`
                  ? 'secondary'
                  : 'ghost'
              "
              @click="onStackTerrainChange(stack.key, `${option.kind}|${option.terrain}`)"
            >
              {{ option.kind === 'hex' ? '格内' : '格边' }}：{{ option.terrain }}
            </BaseButton>
          </div>
        </div>
      </div>
      <StackUnitRows v-else :rows="rows" @pick="pick" @hover="hover" />
    </div>
  </aside>
</template>

<style scoped>
.attacking {
  position: absolute;
  z-index: var(--layer-map-popup);
  top: calc(var(--space-3) + 4px);
  left: calc(var(--space-3) + 4px);
  display: flex;
  flex-direction: column;
  width: min(346px, calc(100% - 2 * var(--space-3) - 8px));
  max-height: min(62vh, calc(100% - 2 * var(--space-3)));
  border: 1px solid var(--color-cold-line);
  background: var(--color-frame-glass);
  box-shadow: 10px 12px 30px rgb(0 0 0 / 0.5);
  backdrop-filter: blur(14px);
  overflow: hidden;
}

.attacking__head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--color-cold-line);
}

/* 稿里的「红星 + 金星」：徽记是强调红，星是金 */
.attacking__star {
  display: inline-flex;
  flex: 0 0 18px;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-danger);
  color: var(--color-cold-lock);
  font-size: var(--text-xs);
  line-height: 1;
}

.attacking__title {
  flex: 1;
  color: var(--color-cold-ink);
  font-size: var(--text-sm);
  letter-spacing: 0.04em;
}

.attacking__meta {
  display: flex;
  gap: 5px;
  align-items: baseline;
  color: var(--color-cold-lock);
  font-size: var(--text-xs);
}

.attacking__sep {
  opacity: 0.5;
}

.attacking__body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 2px 8px 6px;
  overflow: auto;
}

.terrain {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 2px 2px;
}

.terrain__stack {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 6px 7px;
  border-bottom: 1px solid var(--color-cold-line);
}

.terrain__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--color-cold-ink);
  font-size: var(--text-xs);
}

.terrain__options {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
</style>
