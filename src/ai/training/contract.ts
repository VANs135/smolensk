/**
 * 训练投影的版本与数据形状（TS ↔ Python 的训练交接面）
 *
 * 与 `src/ai/trace.ts` 的 `AI_IO_VERSION` 分开：
 * - `AI_IO_VERSION = 2` 仍描述现有运行时 trace（`AiSnapshot` / `AiStepRecord`）；
 * - `AI_TRAIN_VERSION = 3` 描述**训练专用**的稳定投影（实体 roster + 规范化观测 + canonical key）。
 *
 * 为什么不用同一个号：现有 trace 的生产者/消费者（界面、日志、既有测试）没有变化；
 * 训练投影是新增消费者。两个契约分开演进，避免为训练改坏运行时 trace。
 */

import type { AiHex, AiSide } from '../policy'

export const AI_TRAIN_VERSION = 3

/** 训练投影里的实体类别（只用于特征分组，不参与规则判定） */
export type TrainingEntityKind = 'ground' | 'air' | 'dump' | 'base'

/** 一局的实体快照：ID 已换成跨进程稳定的别名 */
export interface TrainingEntity {
  id: string
  kind: TrainingEntityKind
  side: AiSide
  /** 单位库主键 / 机型键 / 基地格键；dump 无此字段 */
  libraryId?: string
  label: string
  hex: AiHex
  /** 地面/飞机的军力步数；dump 无 */
  steps?: number
  /** 地面单位的模式；飞机/基地/dump 无 */
  mode?: string
  /** 地面单位的 RE；其它无 */
  re?: number
  /**
   * 地面单位：朝向面的印值 A / AR / MA 与机动类型（5.4a「一切数值以朝向那一面为基准」）
   *
   * 只做**透传**：与 Web 版「选中算子」卡同一口径（`raw.attack/ar/ma` + `raw.mobility`），
   * 不在这里做任何换算。
   */
  attack?: number
  ar?: number
  ma?: number
  mobility?: string
  /** 地面单位：本阶段已耗 MP（6.1a；MA 是一阶段总额度，不是单步额度） */
  mpSpent?: number
  /**
   * 地面单位：本阶段**还能走多少**（2026-12-03）
   *
   * ＝ `max(0, 朝向面 MA − mpSpent)`，12.5a 未加油的轮式/履带战斗单位记 0。
   * 学习侧判断"这堆够不够走过去再连突"就靠它，不必自己重算燃料闸门。
   */
  mpLeft?: number
  /** 5.4：翻到另一面后的 MA / A（换面不耗 MP，用来算"拿战斗力换移动力"值不值） */
  maOtherFace?: number
  attackOtherFace?: number
  /** 所属多单位编队（3.1c）；独立单位为 null */
  formation?: string | null
  /** 地面单位：是否已加注燃料（12.5a） */
  fuelled?: boolean
  /** 地面单位：本轮移动是否已结束（4.5a-A / 6.1c / 6.2b） */
  movementEnded?: boolean
  /** 飞机状态（active/inactive） */
  airStatus?: string
  /** 补给站持有量 */
  sp?: number
  t?: number
  /** 空军基地等级 / 简易机场 */
  level?: number
  isAirstrip?: boolean
}

/**
 * 训练观测
 *
 * `state` 是 `AiSnapshot` 的稳定 ID 投影（保留规则投影的可解释性）；
 * `entities` 是给模型做实体特征/图结构用的紧凑 roster。
 * 两者都来自同一次 `snapshotOf`，不能由训练侧另拼。
 */
export interface TrainingObservation {
  version: number
  scenarioId: string
  turn: number
  phase: string
  segment: string
  segmentStepIndex: number
  activeSide: AiSide
  defenderSide: AiSide
  terminated: boolean
  locked: boolean
  state: Record<string, unknown>
  entities: TrainingEntity[]
}
