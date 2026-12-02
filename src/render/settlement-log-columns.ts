/**
 * **战报第三列的短名**（p22）
 *
 * 设计里这一列是**动作**，不是阶段：`炮击` / `轰炸` 与 `战斗` 同属战斗阶段，
 * 只看 `entry.phase` 会把它们都写成“战斗”。这里按动作键归并成两字短名，
 * 认不出的动作才退回阶段短名。
 */
const ACTION_SHORT: Readonly<Record<string, string>> = {
  // 移动与运输
  move: '移动',
  railMove: '铁路',
  breakdown: '拆解',
  rebuild: '重建',
  engineer: '工兵',
  fuel: '加油',
  transportLoad: '装运',
  transportUnload: '卸载',

  // 战斗 / 炮击
  attack: '战斗',
  overrun: '强袭',
  specialCombat: '战斗',
  combatSupply: '战斗',
  combatOptions: '战斗',
  combatSurprise: '战斗',
  combatTerrain: '战斗',
  combatAr: '战斗',
  combatDice: '战斗',
  combatLosses: '战斗',
  combatRetreat: '战斗',
  combatAdvance: '战斗',
  barrageDeclare: '炮击',
  barrageShifts: '炮击',
  barrageSupply: '炮击',
  barrageDice: '炮击',
  barrageOutcome: '炮击',

  // 空军
  airMission: '空中',
  airMissionResolve: '轰炸',
  airIntercept: '拦截',
  airInterceptCombat: '拦截',
  airCombat: '空战',
  airFlak: '防空',
  airReturn: '返航',
  airTransfer: '转场',
  airRefit: '整备',
  airBaseCapture: '占机场',
  airBaseReduce: '降机场',

  // 补给与增援
  supplyTrace: '补给',
  supplyPickup: '取补',
  supplyCache: '堆补',
  supplyOos: '断补',
  supplyTrain: '补列',
  supplyArrival: '补达',
  arrival: '抵达',
  arrivalRail: '铁路达',
  specialRepl: '补员',
  eatOffTheMap: '图外补',

  // 流程
  reserveRelease: '放预备',
  frontalReserves: '正面预',
  variableExit: '变量撤',
  variableRepl: '变量补',
}

const PHASE_SHORT: Readonly<Record<string, string>> = {
  preTurn: '准备',
  aircraftRefit: '整备',
  reinforcement: '增援',
  movement: '移动',
  supply: '补给',
  reaction: '反应',
  combat: '战斗',
  exploitation: '进击',
  cleanUp: '清理',
  turnEnd: '收束',
}

/**
 * @param action 引擎记录的动作键（英文）
 * @param phase 该条所在的阶段（动作认不出时兜底）
 */
export function settlementActionShortOf(action: string, phase: string): string {
  const key = action.trim()
  const short = ACTION_SHORT[key]
  if (short !== undefined) return short
  return PHASE_SHORT[phase] ?? (phase === '' ? '—' : phase)
}
