extends Node2D

## 斯摩棱斯克地图视图（桥接版）
## 左：地图扫描图 + 2156 格标定网格；右：由活引擎喂来的棋子与状态
## 数据来源：地图与格网来自 res://data（标定封版），棋子来自 engine_bridge 拉取的 observation.entities

const Palette = preload("res://scripts/palette.gd")
const StackFan = preload("res://scripts/stack_fan.gd")
const MAP_PATH := "res://assets/map/Smolensk-map-011717.png"
const COUNTER_DIR := "res://assets/counters"

var layout: MapLayout
var cam: Camera2D
var counters_layer: Node2D
var grid_layer: Node2D
var map_sprite: Sprite2D
var facts_layer: Node2D
var overlay_layer: Node2D
var bridge: Node

var hover_label: Label
var bridge_label: Label
var panel: Control
var phase_bar: Control
var legend_panel: Control

var selected := Vector2i(-9999, -9999)
## 当前选中的算子实体 id（同格多枚时决定给谁出整张信息卡）
var selected_entity := ""
## 选择集（同格可以多选；与 Web `stackSelection` 同口径）：当前格参与后续动作的实体 id
var selection_ids: Array = []
## 堆叠扇形布局/命中：hex -> {layout, entities, ids, page}
var stack_views := {}
## 非地面算子（空军等）逐枚的屏幕矩形：选中金框与点选命中用（实体 id → {rect,size}）
var extra_counter_views := {}
## hex -> 当前翻到第几页（>4 枚时）
var expanded_stack_pages := {}
## 当前展开/选中的算子堆格（底部堆叠条跟这一格）
var active_stack_hex := Vector2i(-9999, -9999)
## 实体 id -> 贴图（堆叠条用，避免重新 ResourceLoader）
var counter_textures := {}
var stack_tray: Control
## 鼠标/触控手势：按下点、是否移动过（2px 容差）、拖动平移/拖子、双击由事件 double_click 给出
var press_active := false
var press_button_mask := 0
var press_screen := Vector2.ZERO
var press_world := Vector2.ZERO
var press_hex := Vector2i(-9999, -9999)
var press_entity := ""
var press_moved := false
var press_started_move := false
var press_is_touch := false
var press_hold := 0.0
var press_long_fired := false
var press_exceed_click := false
var touches := {}
var pinch_active := false
var pinch_last_center := Vector2.ZERO
var pinch_last_dist := 0.0
var pinch_last_world := Vector2.ZERO
var menu_touch_mode := false
var menu_was_open := false
var panning_map := false
var dragging_unit := false
var drag_hover_hex := Vector2i(-9999, -9999)
## 拖子时若刚下发 moveBegin，抬起落点先记下，等引擎 observation 回来再判是否可达
var pending_drop_hex := Vector2i(-9999, -9999)
## 阶段切换提示 / 就地拒绝行
var phase_toast: Label
var reject_label: Label
var reject_clear_token := 0
var last_phase_tag := ""
var hotkey_help: Control
var question_modal: Control
var question_title: Label
var question_body: VBoxContainer
var question_sig := ""
var overstack_banner: Control
var overstack_destroy_btn: Button
var termination_banner: Control
var panel_hidden_by_hotkey := false
## 右键菜单当前按哪一版 observation 构建（菜单开着时内容变了要重建）
var menu_built_version := -1
var hover := Vector2i(-9999, -9999)
var dragging := false
var obs_ready := false

var observation: Dictionary = {}
var candidates: Array = []
var entities_by_hex := {}
## 引擎实体 id -> 人读标签（候选动作要靠它翻译成"哪个单位"）
var labels_by_id := {}
var obs_version := 0
var last_status := ""
## 引擎给的移动态：选中单位 + 可达格 + 敌方格（交互全部以引擎为准，不在本地推演）
## 可达格除坐标外还带"走到这格的累计 MP"（web 版「圈内数字＝累计 MP」同口径）
var move_reachable: Array = []
var move_mp := {}
## 可达格 -> 引擎推荐路径（起点＝当前格、终点＝该格）；只有悬停时才画
var move_paths := {}
## 当前悬停的预演路径（空＝不画）
var path_preview: Array = []
## 专规 5.0c 胜利格归属（地图事实）：[{hex: Vector2i, side: String}]，由引擎 mapFacts 投出
var control_markers: Array = []
## side -> 控制标记贴图（web 版：轴心 _B、苏军 _F）
var control_textures := {}
var move_enemy: Array = []
var move_active := false

## ── C 阶段：战斗 / 炮击会话（全部取自引擎 state.combat / state.barrage，本端不算规则）
## 9.1b：可选防御格（只在该段由引擎给出；combatSelect 候选键就落在这里）
var combat_adjacent: Array = []
var combat_defender_hex := Vector2i(-9999, -9999)
var combat_step := ""
var combat_finished := false
var combat_declared_ar := ""
var combat_requirement: Dictionary = {}
var combat_option_capacity := 0
## 9.12 撤退计划（read-only 投影）：每枚需撤单位的已选/候选落点数与强制摧毁数
var combat_retreat_plans: Array = []
var combat_supply := {"attacker": false, "defender": false}
## 9.6 行动值候选单位：运行时 id → 引擎给的标签（含 AR 值）
var ar_labels: Dictionary = {}
## 9.11a/c 损失分担：规范分配（`[{unitId,steps}]`）与可改派单位的 label（引擎给，含 AR）
var loss_plan_canonical: Array = []
var loss_swap_labels: Dictionary = {}
## 9.11b：需求里超出可承受军力、被忽略的点数（引擎按 store 两个数相减后投影）
var loss_plan_ignored := 0
## 9.12e：撤退步额外损失的点数 / 承受者 label / 当前被选中的运行时 id
var extra_loss_points := 0
var extra_loss_labels: Dictionary = {}
var extra_loss_selected := ""
## F 阶段：右键菜单项（key → {label,rule,group}）与当前菜单目标的显示名
var context_menu_labels: Dictionary = {}
var context_menu_target := ""
## 右键菜单小浮窗（web `MapActionPopover`）：贴点击处，不占右栏
var menu_popover: Control
var menu_anchor_screen := Vector2.ZERO
## 10.0：可起炮击的目标格（引擎 barrageEntryEligible 判过，state 为空时也给了）
var barrage_entry: Array = []
var barrage_state: Dictionary = {}
var barrage_target := Vector2i(-9999, -9999)
var barrage_units: Array = []
var barrage_cost_t := 0.0

## 会话框当前这一步（引擎 `state.panel` 投影：kind + {id,title,why,decision,optional}）
var panel_kind := ""
var panel_step: Dictionary = {}
var panel_steps: Array = []
## 关闭语义（`state.panel.close`：cancel / collapse / refused）与原因
var panel_close_policy := "cancel"
var panel_close_reason := ""
## 会话标题 / 规则角标 / 清单位置（全部原样取 `state.panel`，来自 web `mapView.session`）
var panel_title := ""
var panel_rule := ""
var panel_step_index := -1
var panel_steps_count := 0
## 会话类型 → 窗体位置/尺寸（web `persistKey` 同口径；只记内存，换类型回该类上次位置）
var panel_layout_memory := {}
var panel_kind_seen := ""
const PANEL_HOME_POSITION := Vector2(1124, 82)
## 顶栏高度（web 的 `wb__mapbar` 那条通栏）：底边以下是地图与面板的起点
const UI_BAR_HEIGHT := 74

## 被引擎拒过开拔的单位 id（同格再点时跳过，避免重复撞同一条规则）
var rejected_units: Array = []
## 上一次的阶段键（turn|segment|side）：换段就清空上面那份记忆，避免跨段误跳过
var last_phase_key := ""
## 目标格型候选：Vector2i -> Array[候选]（建造/爆破/炮击/战斗都会落进这里，点格子即下发）
var hex_actions := {}
## 统一候选高亮（所有带格子的候选，含撤退/推进/工程/铁路等；与专用色环叠加，不替代）
var candidate_outline: Array = []
## 实体 id -> 所在格（dump 类候选只给 dumpId，要靠它反查格子）
var hex_by_entity := {}
## 单位族候选：实体 id -> Array[候选]（铁路/装载/卸载/换模式/储备释放，动作对象是"某个单位"而不是格子）
var unit_actions := {}
## 找不到所属单位的单位族候选（例如仓库里的编队、离图运输点），统一挂在一处
var loose_unit_actions: Array = []
## "u:side:library:n"（候选 key 里的稳定 id）-> 引擎实体 id
var entity_by_stable := {}
## 单位库步数（side|libraryId → 印刷步数），用于战斗损失阵列的 step 血条文本
var printed_steps_by_key := {}
## "side|libraryId" -> 单位名（候选 key 只给稳定 id，名字要从单位库补）
var names_by_library := {}
## 当前选中的单位（用于右栏"单位动作"区；点铁路单位不会自动开拔）
var focus_entity := ""
## "side|libraryId" -> 正面算子图文件名
var counter_files := {}
## 补给堆（无算子图，改画筹码）在 _draw 里绘制
var dump_chips: Array = []
var missing_counters := 0
var counter_count := 0


func _ready() -> void:
	layout = MapLayout.load_from_disk()
	if layout.hex_count == 0:
		push_error("[MapView] 地图数据未载入")
		return

	map_sprite = Sprite2D.new()
	map_sprite.texture = load(MAP_PATH)
	map_sprite.centered = false
	add_child(map_sprite)

	# 地图事实层（专规 5.0c 胜利格归属）：必须在扫描地图之上、算子之下。
	# 注意：grid 层是 z=-2，会被扫描图整个盖住（图上那些白格线是扫描图自带的，不是我们画的），
	# 所以"压在图上"的标记不能放进 grid 层，要单独一层同 z 但更早入树。
	facts_layer = _make_layer("facts", 0)

	# 三层：格网（最下）→ 算子（中）→ 覆盖层（环/角标/筹码，最上）
	grid_layer = _make_layer("grid", -2)
	counters_layer = Node2D.new()
	_register_counters_layer()
	overlay_layer = _make_layer("overlay", 2)

	cam = Camera2D.new()
	add_child(cam)
	cam.make_current()
	fit_board()

	_build_hud()
	_load_counter_index()
	_load_control_markers()

	bridge = preload("res://scripts/engine_bridge.gd").new()
	add_child(bridge)
	bridge.observation_ready.connect(_on_observation)
	bridge.step_result.connect(_on_step_result)
	bridge.bridge_log.connect(_on_bridge_log)
	bridge.bridge_failed.connect(_on_bridge_failed)

	_redraw_layers()
	if "--capture" in OS.get_cmdline_user_args():
		_capture.call_deferred()
	if "--selftest" in OS.get_cmdline_user_args():
		_selftest.call_deferred()
	if "--demo-b1" in OS.get_cmdline_user_args():
		_capture_b1_demo.call_deferred()
	if "--regress" in OS.get_cmdline_user_args():
		_regress.call_deferred()
	if "--selftest-fuel" in OS.get_cmdline_user_args():
		_selftest_fuel.call_deferred()
	if "--demo" in OS.get_cmdline_user_args():
		_capture_move_demo.call_deferred()
	if "--demo-unit" in OS.get_cmdline_user_args():
		_capture_unit_demo.call_deferred()
	if "--demo-facts" in OS.get_cmdline_user_args():
		_capture_facts_demo.call_deferred()
	if "--demo-combat" in OS.get_cmdline_user_args():
		_capture_combat_demo.call_deferred()
	if "--demo-barrage" in OS.get_cmdline_user_args():
		_capture_barrage_demo.call_deferred()
	if "--demo-menu" in OS.get_cmdline_user_args():
		_capture_menu_demo.call_deferred()


## 右键菜单演示（F 阶段）：推进到有 `contextOpen` 候选的环节 → 点一枚设施开菜单 → 点首项 → 截图
##
## 这条链与 web 的 `MapActionPopover` 完全同源（`openUnitContext` → `openContextAction`），
## 演示只负责"点哪一下"，不造句、不判合法性。
func _capture_menu_demo() -> void:
	await _await_version(0, 6000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)
	# 设施动作的闸门多在移动段打开（A/B 段只有整备/重建），最多推 16 个环节去找
	for i in 16:
		if not (observation.get("state", {}).get("facilities", []) as Array).is_empty():
			break
		var v0 := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v0, 2400)
	var facilities: Array = (observation.get("state", {}) as Dictionary).get("facilities", [])
	print("[Menu] 环节 %s · 设施可点 %d 枚（列表里不摆，要点地图上的算子）" % [
		str(observation.get("segment", "")),
		facilities.size(),
	])
	if facilities.is_empty():
		print("[Menu] 本盘面没有可开菜单的设施，演示结束")
		get_tree().quit()
		return
	# ① 与 web 一致：**右键点地图上的那一枚设施**＝弹出它的动作菜单（左键只选中/开会话）
	#    选一格"没有可开拔单位"的设施：混合堆叠按既有口径优先开拔（那枚设施仍可在右栏
	#    "单位动作"里点到），这里取能一击就弹出菜单的那一枚，好让演示只证明一条路。
	var fac: Dictionary = {}
	var fhex := Vector2i(-9999, -9999)
	for entry in facilities:
		var h: Dictionary = (entry as Dictionary).get("hex", {})
		var candidate_hex := Vector2i(int(h.get("col", 0)), int(h.get("row", 0)))
		var has_move := false
		for unit in entities_by_hex.get(candidate_hex, []):
			if _has_candidate("moveBegin:" + str((unit as Dictionary).get("id", ""))):
				has_move = true
				break
		if not has_move:
			fac = entry
			fhex = candidate_hex
			break
	if fac.is_empty():
		print("[Menu] 设施都压在可开拔的堆叠里，本演示不带混合堆叠，结束")
		get_tree().quit()
		return
	cam.zoom = Vector2(2.0, 2.0)
	cam.position = layout.hex_centers[fhex]
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("60a_facility_target.png"))
	var v1 := obs_version
	_right_click_hex(fhex)
	menu_anchor_screen = _world_to_screen(layout.hex_centers[fhex])
	await _await_version(v1, 2400)
	var menu_raw = observation.get("state", {}).get("contextMenu", null)
	var menu: Dictionary = menu_raw if menu_raw is Dictionary else {}
	var items: Array = menu.get("items", []) as Array
	print("[Menu] 右键 %d.%d → 小浮窗「%s」· 项数 %d · 尺寸 %s" % [
		fhex.x,
		fhex.y,
		str(menu.get("targetLabel", "")),
		items.size(),
		str(menu_popover.size) if menu_popover != null else "-",
	])
	await _settle()
	_save(dir.path_join("60_context_menu.png"))
	if items.is_empty():
		print("[Menu] 菜单里没有可执行项，停")
		get_tree().quit()
		return
	var first_key := str((items[0] as Dictionary).get("key", ""))
	var v2 := obs_version
	_on_menu_item_chosen(first_key)
	await _await_version(v2, 2400)
	print("[Menu] 点浮窗首项 %s → %s · 会话=%s「%s」· 浮窗=%s" % [
		first_key,
		last_status,
		panel_kind,
		panel_title,
		"开着" if menu_popover != null and menu_popover.visible else "已收起",
	])
	await _settle()
	_save(dir.path_join("61_context_action.png"))
	# ③ 左键与右键分开：同一枚设施**左键点**＝选中并开它自己的动作会话（`unitOpen`），不弹菜单
	var v3 := obs_version
	_click_hex(fhex)
	await _await_version(v3, 2400)
	print("[Menu] 左键点同一格 → %s · 会话=%s「%s」· 菜单=%s" % [
		last_status,
		panel_kind,
		panel_title,
		"开着" if (observation.get("state", {}).get("contextMenu", null) is Dictionary) else "无",
	])
	await _settle()
	_save(dir.path_join("62_left_click_session.png"))
	print("[Menu] 完成")
	get_tree().quit()


## 战斗演示（C 阶段）：推进到 combat.combat → 点红圈格（combatSelect）→ 宣布进攻 → 逐子步结算
## 全程只用候选 key；每一步都打印引擎原话（被拒也照录，不回退成"本地判定"）
func _capture_combat_demo() -> void:
	await _await_version(0, 6000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)
	var refused_shot := false
	for i in 14:
		if str(observation.get("segment", "")) == "combat.combat":
			break
		var v0 := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v0, 2400)
	print("[Combat] 段 %s · 可选防御格 %s" % [str(observation.get("segment", "")), str(combat_adjacent)])
	if combat_adjacent.is_empty():
		print("[Combat] 本盘面没有与敌相邻的可攻击单位（9.1a），演示结束")
		get_tree().quit()
		return
	var target: Vector2i = combat_adjacent[0]
	cam.zoom = Vector2(2.0, 2.0)
	cam.position = layout.hex_centers[target]
	selected = target
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("51_combat_targets.png"))
	# ① 点防御格 = combatSelect（点格即下发，和地图上其它目标格动作同一条通道）
	var v1 := obs_version
	_click_hex(target)
	await _await_version(v1, 2400)
	print("[Combat] 点 %s → %s" % [layout.label_of(target), last_status])
	await _settle()
	_save(dir.path_join("52_combat_selected.png"))
	# ② 宣布进攻
	var begin := _candidate_key_of("combatBegin", "")
	if begin == "":
		print("[Combat] 没有 combatBegin 候选，停")
		get_tree().quit()
		return
	var v2 := obs_version
	_send_step(begin)
	await _await_version(v2, 2400)
	print("[Combat] combatBegin → %s · step=%s" % [last_status, combat_step])
	await _settle()
	_save(dir.path_join("53_combat_begin.png"))
	# ③ 逐子步：只按引擎 state.step 选对应候选，一步一拍
	for i in 24:
		if combat_step == "" or combat_finished:
			print("[Combat] 结算收束：step=%s finished=%s" % [combat_step, str(combat_finished)])
			break
		var want := ""
		match combat_step:
			"combatSupply":
				want = "combatSupply"
			"declareAr":
				want = "combatDeclareAr"
			"declareTerrain", "surprise", "battleDice":
				want = "combatAutoResolve"
			"losses":
				want = "combatLosses"
			"options":
				want = "combatOptions"
			"retreat", "advance":
				want = "combatAdvance"
			_:
				want = ""
		var key := _candidate_key_of(want, "")
		if key == "":
			print("[Combat] %s 步没有 %s 候选，停（候选族 %s）" % [combat_step, want, _family_census()])
			break
		var v3 := obs_version
		_send_step(key)
		await _await_version(v3, 2400)
		print("[Combat] %s → %s" % [key, last_status])
		# 9.11 损失屏：把「规范分配」那一行留证据（分配由 store 算，界面只翻译）
		if combat_step == "losses":
			await _settle()
			_save(dir.path_join("59_combat_loss_plan.png"))
			var plan_bits := PackedStringArray()
			for item in loss_plan_canonical:
				plan_bits.append("%s −%d" % [_name_of_entity(str(item.get("unitId", ""))), int(item.get("steps", 0))])
			print("[Combat] 损失屏：规范分配 %s · 可改派 %d 枚" % ["、".join(plan_bits), loss_swap_labels.size()])
		# 会话框进入「已提交不可关」的那一拍留证据（web `closePolicy = refused` 的同口径）
		if panel_close_policy == "refused" and not refused_shot:
			refused_shot = true
			await _settle()
			_save(dir.path_join("58_combat_refused_close.png"))
			print("[Combat] refused 关窗：%s" % panel_close_reason)
	await _settle()
	_save(dir.path_join("54_combat_resolved.png"))
	print("[Combat] 完成：step=%s finished=%s" % [combat_step, str(combat_finished)])
	get_tree().quit()


## 炮击演示（C 阶段）：在炮击段点琥珀圈格 → 选一门炮 → 开炮 → 补给/横移/骰/结果
func _capture_barrage_demo() -> void:
	await _await_version(0, 6000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)
	# 移动段的炮击只认低空扫射的空军（10.0e-D：地面炮兵只在炮击环节），所以这里直奔 combat.barrage
	for i in 16:
		if str(observation.get("segment", "")) == "combat.barrage":
			break
		var v0 := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v0, 2400)
	print("[Barrage] 段 %s · 入口格 %s · 现有 state=%s" % [
		str(observation.get("segment", "")), str(barrage_entry), str(not barrage_state.is_empty())])
	if barrage_entry.is_empty():
		print("[Barrage] 本段没有可起炮击的目标格（10.0e / 10.1a / 10.1b 全不过），演示结束")
		get_tree().quit()
		return
	var target: Vector2i = barrage_entry[0]
	cam.zoom = Vector2(1.9, 1.9)
	cam.position = layout.hex_centers[target]
	selected = target
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("55_barrage_targets.png"))
	var v1 := obs_version
	_click_hex(target)
	await _await_version(v1, 2400)
	print("[Barrage] 点 %s → %s" % [layout.label_of(target), last_status])
	# 选一门炮（引擎给的第一条 barrageToggleUnit）
	var toggle := _candidate_key_of("barrageToggleUnit", "")
	if toggle != "":
		var v2 := obs_version
		_send_step(toggle)
		await _await_version(v2, 2400)
		print("[Barrage] 选炮 → %s（参炸 %d 门）" % [last_status, barrage_units.size()])
	var v3 := obs_version
	_send_step("barrageBegin")
	await _await_version(v3, 2400)
	print("[Barrage] 开炮 → %s · state=%s" % [last_status, str(barrage_state)])
	# 损失目标 id ↔ 图上的名字：对不上就说明实体与候选不是同一套 id（会印成裸 id，得查清楚）
	var loss_targets: Array = (observation.get("state", {}).get("barrage", {}) as Dictionary).get("lossTargets", [])
	for row in loss_targets:
		var uid := str((row as Dictionary).get("unitId", ""))
		print("[Barrage]   损失目标 %s → 标签 %s（labels_by_id 有 %d 条）" % [
			uid, str(labels_by_id.get(uid, "（查不到）")), labels_by_id.size()])
	# 候选里的 id 与 entities 里的 id 是不是同一套（对不上就会在面板上印裸 id）
	for candidate in candidates:
		if str(candidate.get("family", "")) != "barrageOutcome":
			continue
		for row2 in ((candidate.get("action", {}) as Dictionary).get("losses", []) as Array):
			var uid2 := str((row2 as Dictionary).get("unitId", ""))
			print("[Barrage]   候选 %s · 损失 id %s → 标签 %s" % [
				str(candidate.get("key", "")), uid2, str(labels_by_id.get(uid2, "（查不到）"))])
	await _settle()
	_save(dir.path_join("56_barrage_begin.png"))
	for i in 12:
		if barrage_state.is_empty():
			break
		var step := str(barrage_state.get("step", ""))
		var want := ""
		match step:
			"supply":
				want = "barrageSupply"
			"shifts":
				want = "barrageShifts"
			"dice":
				want = "barrageDice"
			"outcome":
				want = "barrageOutcome"
			"done":
				want = "barrageCancel"
			_:
				want = ""
		var key := _candidate_key_of(want, "")
		if key == "":
			print("[Barrage] %s 步没有 %s 候选，停（候选族 %s）" % [step, want, _family_census()])
			break
		var v4 := obs_version
		_send_step(key)
		await _await_version(v4, 2400)
		print("[Barrage] %s → %s" % [key, last_status])
		if step == "done":
			break
	await _settle()
	_save(dir.path_join("57_barrage_done.png"))
	print("[Barrage] 完成")
	get_tree().quit()


## 候选族普查（"这步到底有没有候选"的唯一依据，别靠猜）
func _family_census() -> String:
	var fams := PackedStringArray()
	for candidate in candidates:
		var family := str(candidate.get("family", ""))
		if not fams.has(family):
			fams.append(family)
	return ", ".join(fams)


## 取指定族的第一个候选 key；prefix 非空时要求 key 以其开头（用于 combatSupply:advance 这类）
func _candidate_key_of(family: String, prefix: String) -> String:
	for candidate in candidates:
		if str(candidate.get("family", "")) != family:
			continue
		var key := str(candidate.get("key", ""))
		if prefix != "" and not key.begins_with(prefix):
			continue
		return key
	return ""


## 地图事实演示（专规 5.0c 胜利格归属）：整盘取景，拍一张带控制标记的图
func _capture_facts_demo() -> void:
	await _await_version(0, 5000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)
	fit_board()
	_redraw_layers()
	await _settle()
	_save(dir.path_join("26_control_markers.png"))
	# 再拉近看一枚：整盘图看不清 0.28 半径的小标记
	if not control_markers.is_empty():
		# 挑一枚"格内没有算子"的，免得棋子压住标记看不清
		var near: Vector2i = control_markers[0].get("hex", Vector2i(-9999, -9999))
		for marker in control_markers:
			var candidate: Vector2i = marker.get("hex", Vector2i(-9999, -9999))
			if not entities_by_hex.has(candidate):
				near = candidate
				break
		if layout.has_hex(near):
			cam.zoom = Vector2(3.2, 3.2)
			cam.position = layout.hex_centers[near]
			_redraw_layers()
			await _settle()
			_save(dir.path_join("27_control_marker_close.png"))
	var sides := {}
	for marker in control_markers:
		var key := str(marker.get("side", ""))
		sides[key] = int(sides.get(key, 0)) + 1
	print("[Facts] 控制标记 %d 枚（%s）· 贴图 %d/2 · 阶段 %s / %s" % [
		control_markers.size(), str(sides), control_textures.size(),
		str(observation.get("phase", "?")), str(observation.get("segment", "")),
	])
	get_tree().quit()


func _register_counters_layer() -> void:
	counters_layer.z_index = 0
	add_child(counters_layer)


func _make_layer(layer_mode: String, z: int) -> Node2D:
	var layer := Node2D.new()
	layer.set_script(preload("res://scripts/layers.gd"))
	layer.set("view", self)
	layer.set("mode", layer_mode)
	layer.z_index = z
	add_child(layer)
	return layer


func _redraw_layers() -> void:
	if grid_layer != null:
		grid_layer.queue_redraw()
	if facts_layer != null:
		facts_layer.queue_redraw()
	if overlay_layer != null:
		overlay_layer.queue_redraw()


func _build_hud() -> void:
	var ui := CanvasLayer.new()
	add_child(ui)

	# 阶段条：通栏横贯顶部（web 的 `wb__mapbar` 口径）——回合/阶段/当前方 + 图层勾选 + 推进主按钮
	phase_bar = preload("res://scripts/phase_bar.gd").new()
	ui.add_child(phase_bar)
	phase_bar.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	phase_bar.offset_bottom = UI_BAR_HEIGHT
	phase_bar.advance_requested.connect(_on_advance_pressed)
	phase_bar.layer_toggled.connect(_on_layer_toggled)
	phase_bar.help_requested.connect(_toggle_hotkey_help)
	phase_bar.panel_toggle_requested.connect(_toggle_panel_by_hotkey)

	# 悬停格小签（单独一条，避免和阶段条抢位置）：顶栏下沿贴一张窄签
	var chip := ColorRect.new()
	chip.color = Color(Palette.PANEL, 0.92)
	chip.position = Vector2(0, 74)
	chip.size = Vector2(228, 26)
	ui.add_child(chip)
	hover_label = _make_label(ui, Vector2(12, 76), 15, Color(Palette.INK))
	hover_label.text = "格 —"

	# 底部状态条：通栏浅纸底 + 上缘 1px 线（web 的 hint 行口径，不再用黑底白字）
	var foot_bg := ColorRect.new()
	foot_bg.color = Color(Palette.PANEL, 0.96)
	foot_bg.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	foot_bg.offset_top = -28
	ui.add_child(foot_bg)
	var foot_line := ColorRect.new()
	foot_line.color = Palette.LINE
	foot_line.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	foot_line.offset_top = -28
	foot_line.offset_bottom = -27
	ui.add_child(foot_line)
	bridge_label = Label.new()
	bridge_label.add_theme_font_size_override("font_size", 15)
	bridge_label.add_theme_color_override("font_color", Palette.MUTED)
	bridge_label.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	bridge_label.offset_top = -26
	bridge_label.offset_bottom = -2
	bridge_label.offset_left = 14
	bridge_label.offset_right = -14
	bridge_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	bridge_label.text = "引擎：未连接"
	ui.add_child(bridge_label)

	panel = preload("res://scripts/action_panel.gd").new()
	var panel_home := _default_panel_size("")
	panel.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
	panel.offset_top = UI_BAR_HEIGHT + 8
	panel.offset_left = -panel_home.x - 8
	panel.offset_right = -8
	panel.offset_bottom = UI_BAR_HEIGHT + 8 + panel_home.y
	ui.add_child(panel)
	panel.candidate_chosen.connect(_on_candidate_chosen)
	panel.checkpoint_requested.connect(_on_checkpoint_requested)
	panel.restore_requested.connect(_on_restore_requested)
	panel.move_finish_requested.connect(_on_move_finish_requested)
	panel.close_requested.connect(_on_session_close_requested)
	panel.reset_position_requested.connect(func() -> void:
		if panel != null:
			panel.position = _panel_home_position())

	# 图例：默认收起，阶段条上的「图例」按钮开关（数据来自 data/charts-tec.json）
	legend_panel = preload("res://scripts/legend_panel.gd").new()
	legend_panel.position = Vector2(8, 630)
	legend_panel.size = Vector2(420, 236)
	legend_panel.visible = false
	ui.add_child(legend_panel)
	legend_panel.close_requested.connect(func() -> void: legend_panel.visible = false)
	phase_bar.legend_requested.connect(_on_legend_requested)

	# 右键菜单小浮窗：与 web 的 `MapActionPopover` 同形态 —— 贴在点击处，点完一项就收起
	menu_popover = preload("res://scripts/map_menu.gd").new()
	menu_popover.visible = false
	ui.add_child(menu_popover)
	menu_popover.item_chosen.connect(_on_menu_item_chosen)
	menu_popover.closed.connect(func() -> void:
		if _has_candidate("contextClose"):
			_send_step("contextClose"))

	# 底部堆叠条（Web `StackTray`）：当前选中格的算子全列，已选亮/未选压暗
	stack_tray = preload("res://scripts/stack_tray.gd").new()
	ui.add_child(stack_tray)
	stack_tray.chip_clicked.connect(_on_tray_chip_clicked)
	stack_tray.chip_context.connect(_on_tray_chip_context)

	# 换段中央提示（Web `PhaseToast`）：真换段才闪，不挡操作
	phase_toast = Label.new()
	phase_toast.add_theme_font_size_override("font_size", Palette.FS_XL)
	phase_toast.add_theme_color_override("font_color", Palette.INK)
	phase_toast.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	phase_toast.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	phase_toast.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	phase_toast.offset_left = -220
	phase_toast.offset_right = 220
	phase_toast.offset_top = -34
	phase_toast.offset_bottom = 34
	var toast_box := StyleBoxFlat.new()
	toast_box.bg_color = Color(Palette.PANEL, 0.94)
	toast_box.border_color = Palette.HIGHLIGHT
	toast_box.set_border_width_all(1)
	toast_box.set_corner_radius_all(8)
	toast_box.content_margin_left = 18
	toast_box.content_margin_right = 18
	phase_toast.add_theme_stylebox_override("normal", toast_box)
	phase_toast.mouse_filter = Control.MOUSE_FILTER_IGNORE
	phase_toast.modulate = Color(1, 1, 1, 0.0)
	ui.add_child(phase_toast)

	# 就地拒绝行（Web mdeny）：挂在被拒对象格附近，成功后清
	reject_label = Label.new()
	reject_label.add_theme_font_size_override("font_size", Palette.FS_XS)
	reject_label.add_theme_color_override("font_color", Palette.PANEL)
	var deny_box := StyleBoxFlat.new()
	deny_box.bg_color = Color(Palette.BLOCKED, 0.94)
	deny_box.set_corner_radius_all(4)
	deny_box.content_margin_left = 8
	deny_box.content_margin_right = 8
	deny_box.content_margin_top = 3
	deny_box.content_margin_bottom = 3
	reject_label.add_theme_stylebox_override("normal", deny_box)
	reject_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	reject_label.visible = false
	ui.add_child(reject_label)

	_build_overstack_banner(ui)
	_build_termination_banner(ui)
	_build_hotkey_help(ui)
	_build_question_modal(ui)


## 终局终止提示（Web `TerminationNotice.vue` 口径）：observation.terminated 为真时显示；
## 引擎回包只投影 bool，没有终止原因/胜负结论，界面不自行编造。
func _build_termination_banner(ui: CanvasLayer) -> void:
	termination_banner = PanelContainer.new()
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.98)
	box.border_color = Palette.BLOCKED
	box.set_border_width_all(4)
	box.set_corner_radius_all(8)
	box.content_margin_left = 14
	box.content_margin_right = 14
	box.content_margin_top = 8
	box.content_margin_bottom = 8
	termination_banner.add_theme_stylebox_override("panel", box)
	termination_banner.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	termination_banner.offset_left = -380
	termination_banner.offset_right = 380
	termination_banner.offset_top = -34
	termination_banner.offset_bottom = 34
	termination_banner.visible = false
	ui.add_child(termination_banner)
	var warn := Label.new()
	warn.text = "■ 本局已终止（5.0a / 5.0b）：会话不再推进，再推进也不会继续（幂等）；终止原因与胜负结论需由引擎投影"
	warn.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	warn.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	warn.add_theme_font_size_override("font_size", Palette.FS_SM)
	warn.add_theme_color_override("font_color", Palette.BLOCKED)
	termination_banner.add_child(warn)


func _refresh_termination_banner() -> void:
	if termination_banner == null:
		return
	var st: Dictionary = observation.get("state", {})
	var ended := bool(observation.get("terminated", false)) or bool(st.get("terminated", false))
	termination_banner.visible = ended


## 超堆叠提示条（4.8a）：引擎 state.overstack.active 为真时出现，唯一动作是候选里的 overstackDestroy
func _build_overstack_banner(ui: CanvasLayer) -> void:
	overstack_banner = PanelContainer.new()
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.98)
	box.border_color = Palette.BLOCKED
	box.set_border_width_all(1)
	box.set_corner_radius_all(8)
	box.content_margin_left = 12
	box.content_margin_right = 12
	box.content_margin_top = 6
	box.content_margin_bottom = 6
	box.shadow_color = Color(0, 0, 0, 0.16)
	box.shadow_size = 6
	overstack_banner.add_theme_stylebox_override("panel", box)
	overstack_banner.set_anchors_and_offsets_preset(Control.PRESET_CENTER_TOP)
	overstack_banner.offset_left = -350
	overstack_banner.offset_right = 350
	overstack_banner.offset_top = UI_BAR_HEIGHT + 8
	overstack_banner.offset_bottom = UI_BAR_HEIGHT + 50
	overstack_banner.visible = false
	ui.add_child(overstack_banner)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 10)
	overstack_banner.add_child(row)
	var warn := Label.new()
	warn.text = "⚠ 超堆叠（4.8a）：本环节结束时战斗单位 >10 RE，须摧毁单位直至满足限制"
	warn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	warn.add_theme_font_size_override("font_size", Palette.FS_SM)
	warn.add_theme_color_override("font_color", Palette.BLOCKED)
	row.add_child(warn)
	overstack_destroy_btn = Button.new()
	overstack_destroy_btn.text = "摧毁超堆叠单位"
	overstack_destroy_btn.custom_minimum_size = Vector2(128, 32)
	overstack_destroy_btn.add_theme_font_size_override("font_size", Palette.FS_SM)
	overstack_destroy_btn.pressed.connect(func() -> void:
		if _has_candidate("overstackDestroy"):
			_send_step("overstackDestroy")
		else:
			last_status = "超堆叠：引擎当前没有 overstackDestroy 候选"
			_refresh_panel())
	row.add_child(overstack_destroy_btn)


func _refresh_overstack_banner() -> void:
	if overstack_banner == null:
		return
	var st: Dictionary = observation.get("state", {})
	var over: Dictionary = st.get("overstack", {}) if st.get("overstack", {}) is Dictionary else {}
	var active := bool(over.get("active", false))
	overstack_banner.visible = active
	if overstack_destroy_btn != null:
		overstack_destroy_btn.disabled = not _has_candidate("overstackDestroy")


## 待答模态（W6 C10 / web `QuestionPrompt.vue`）：由当前观察驱动的强制选择呈现。
## 不提供关闭、取消、遮罩点击关闭或 Esc 关闭；只有作答后观察回到非待答才消失。
func _build_question_modal(ui: CanvasLayer) -> void:
	question_modal = Control.new()
	question_modal.name = "QuestionModal"
	question_modal.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	question_modal.mouse_filter = Control.MOUSE_FILTER_STOP
	question_modal.visible = false
	ui.add_child(question_modal)
	var mask := ColorRect.new()
	mask.color = Color(0, 0, 0, 0.38)
	mask.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mask.mouse_filter = Control.MOUSE_FILTER_STOP
	question_modal.add_child(mask)
	var card := PanelContainer.new()
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.99)
	box.border_color = Palette.HIGHLIGHT
	box.set_border_width_all(1)
	box.set_corner_radius_all(8)
	box.content_margin_left = 18
	box.content_margin_right = 18
	box.content_margin_top = 14
	box.content_margin_bottom = 14
	box.shadow_color = Color(0, 0, 0, 0.25)
	box.shadow_size = 10
	card.add_theme_stylebox_override("panel", box)
	card.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	card.offset_left = -250
	card.offset_right = 250
	card.offset_top = -150
	card.offset_bottom = 150
	question_modal.add_child(card)
	var col := VBoxContainer.new()
	col.add_theme_constant_override("separation", 10)
	card.add_child(col)
	var head := Label.new()
	head.text = "待回答"
	head.add_theme_font_size_override("font_size", Palette.FS_BASE)
	head.add_theme_color_override("font_color", Palette.HIGHLIGHT)
	col.add_child(head)
	question_title = Label.new()
	question_title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	question_title.add_theme_font_size_override("font_size", Palette.FS_SM)
	question_title.add_theme_color_override("font_color", Palette.INK)
	col.add_child(question_title)
	var hint := Label.new()
	hint.text = "待答问题必须从下列选项作答；不能关闭或按 Esc 跳过。"
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	hint.add_theme_font_size_override("font_size", Palette.FS_XS)
	hint.add_theme_color_override("font_color", Palette.MUTED)
	col.add_child(hint)
	question_body = VBoxContainer.new()
	question_body.add_theme_constant_override("separation", 6)
	col.add_child(question_body)


func _build_hotkey_help(ui: CanvasLayer) -> void:
	var card := PanelContainer.new()
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.98)
	box.border_color = Palette.LINE
	box.set_border_width_all(1)
	box.set_corner_radius_all(8)
	box.content_margin_left = 16
	box.content_margin_right = 16
	box.content_margin_top = 10
	box.content_margin_bottom = 10
	box.shadow_color = Color(0, 0, 0, 0.18)
	box.shadow_size = 8
	card.add_theme_stylebox_override("panel", box)
	card.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	card.offset_left = -260
	card.offset_right = 260
	card.offset_top = -265
	card.offset_bottom = 265
	card.visible = false
	ui.add_child(card)
	hotkey_help = card
	var col := VBoxContainer.new()
	col.add_theme_constant_override("separation", 5)
	card.add_child(col)
	var title := Label.new()
	title.text = "快捷键（？ 开合）"
	title.add_theme_font_size_override("font_size", Palette.FS_LG)
	title.add_theme_color_override("font_color", Palette.INK)
	col.add_child(title)
	var docs := [
		["1 / M", "工具：移动（点己方堆叠开始移动）", "6.1"],
		["2 / B / F", "工具：战斗 / 炮击 / 空军", "9.0 / 10.0"],
		["S", "整堆叠开关（同格一起选）", "6.1"],
		["Enter", "结束本次移动；无待决时推进下一环节", "6.1 / 2.2"],
		["U / Backspace", "撤销一步", "6.1"],
		["Esc", "逐层退出：帮助 → 会话 → 摊开/选择集 → 菜单 → 移动", "—"],
		["T", "交给对手（热座切方）", "2.2"],
		["+ / -", "地图放大 / 缩小", "—"],
		["0", "适应窗口", "—"],
		["H", "折叠 / 展开会话框", "—"],
		["Ctrl + S", "文件存档/读档尚未接入；先用右栏「存档点 / 回退」", "D1 / C15"],
		["?", "显示 / 隐藏本说明", "—"],
		["左键 / 中键拖动", "拖空白按 2px 容差平移；拖己方算子开拔到可达格", "—"],
		["双击", "移动中＝结束本次移动；闲置时点设施＝打开单位动作", "—"],
		["右键 / 触控长按", "在算子或格上弹出动作菜单（触控先出类目再进二级）", "—"],
		["触控双指", "捏合缩放，同时跟手平移；抬指清空手势态", "—"],
		["堆叠 +N", "同格超过 4 枚时点角标翻页；底栏堆叠条逐枚切换选择", "4.18"],
	]
	for item in docs:
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 10)
		var key_label := Label.new()
		key_label.text = str(item[0])
		key_label.custom_minimum_size = Vector2(96, 0)
		key_label.add_theme_font_size_override("font_size", Palette.FS_SM)
		key_label.add_theme_color_override("font_color", Palette.HIGHLIGHT)
		row.add_child(key_label)
		var desc := Label.new()
		desc.text = str(item[1])
		desc.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		desc.add_theme_font_size_override("font_size", Palette.FS_SM)
		desc.add_theme_color_override("font_color", Palette.INK)
		row.add_child(desc)
		var rule := Label.new()
		rule.text = str(item[2])
		rule.add_theme_font_size_override("font_size", Palette.FS_XS)
		rule.add_theme_color_override("font_color", Palette.MUTED)
		row.add_child(rule)
		col.add_child(row)
	var tip := Label.new()
	tip.text = "注：整堆移动 / 分枚放下 / 热座 / 文件存档受桥接候选限制的项会在状态行如实提示；规则判定全在引擎。"
	tip.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	tip.add_theme_font_size_override("font_size", Palette.FS_XS)
	tip.add_theme_color_override("font_color", Palette.MUTED)
	col.add_child(tip)


## 小浮窗里点了一项：把 key 换成引擎候选里那一条（不自己拼 key，候选是唯一真源）
func _on_menu_item_chosen(menu_key: String) -> void:
	for candidate in candidates:
		if str(candidate.get("family", "")) != "contextAct":
			continue
		var action: Dictionary = candidate.get("action", {})
		if str(action.get("key", "")) == menu_key:
			_send_step(str(candidate.get("key", "")))
			return
	last_status = "菜单项 %s 没有对应候选（引擎没给这条）" % menu_key


## 图例开关：只切可见性，不动盘面
func _on_legend_requested() -> void:
	if legend_panel == null:
		return
	legend_panel.visible = not legend_panel.visible


## 图层开关（与 web 同口径：扫描图 / 格网各一项，纯显示开关，不碰任何盘面状态）
func _on_layer_toggled(key: String, on: bool) -> void:
	match key:
		"image":
			if map_sprite != null:
				map_sprite.visible = on
		"grid":
			if grid_layer != null:
				grid_layer.visible = on
	_redraw_layers()


func _make_label(parent: Node, pos: Vector2, size_px: int, color: Color) -> Label:
	var label := Label.new()
	label.position = pos
	label.add_theme_font_size_override("font_size", size_px)
	label.add_theme_color_override("font_color", color)
	parent.add_child(label)
	return label


## 单位库 / 飞机库 → 算子图文件名（与 Web 版同一套 units-*.json、aircraft.json）
func _load_counter_index() -> void:
	for side in ["soviet", "axis"]:
		var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/units-%s.json" % side))
		for unit in (data.get("units", []) as Array):
			var images: Dictionary = unit.get("images", {})
			var front = images.get("front", null)
			if front != null:
				counter_files["%s|%s" % [side, unit.get("id", "")]] = str(front)
			var step_raw = unit.get("steps", null)
			var total_steps := 1
			if step_raw is Dictionary:
				var step_total = (step_raw as Dictionary).get("total", null)
				if step_total != null:
					total_steps = int(step_total)
			elif step_raw != null:
				total_steps = int(step_raw)
			printed_steps_by_key["%s|%s" % [side, unit.get("id", "")]] = maxi(1, total_steps)
			# 候选 key 里只有稳定 id（u:axis:ax-armor_pz-ge-10-pz-90-arty:1），中式名靠这张表翻译
			names_by_library["%s|%s" % [side, unit.get("id", "")]] = str(unit.get("vassalName", unit.get("id", "")))
	var aircraft: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/aircraft.json"))
	for entry in (aircraft.get("aircraft", []) as Array):
		var images2: Dictionary = entry.get("images", {})
		var front2 = images2.get("front", null)
		if front2 != null:
			counter_files["%s|%s" % [entry.get("side", ""), entry.get("aircraftId", "")]] = str(front2)
		names_by_library["%s|%s" % [entry.get("side", ""), entry.get("aircraftId", "")]] = str(entry.get("vassalName", entry.get("aircraftId", "")))
	print("[MapView] 算子图索引 %d 条" % counter_files.size())


## 控制标记贴图（web 版 token-images 的同一对文件：轴心 _B、苏军 _F）
func _load_control_markers() -> void:
	var files := {
		"axis": "res://assets/counters/markers/Neutral_Control_Marker_B.png",
		"soviet": "res://assets/counters/markers/Neutral_Control_Marker_F.png",
	}
	for side in files:
		var path: String = files[side]
		if not ResourceLoader.exists(path):
			push_warning("[MapView] 缺控制标记贴图：%s（会退成色块）" % path)
			continue
		var texture = load(path)
		if texture is Texture2D:
			control_textures[side] = texture
	print("[MapView] 控制标记贴图 %d/2" % control_textures.size())


func _on_observation(obs: Dictionary, cand: Array) -> void:
	observation = obs
	candidates = cand
	obs_ready = true
	obs_version += 1
	_place_counters(obs.get("entities", []))
	var move_state: Dictionary = obs.get("state", {}).get("move", {})
	move_reachable.clear()
	move_mp.clear()
	move_paths.clear()
	for hex in (move_state.get("reachableHexes", []) as Array):
		var key := Vector2i(int(hex.get("col", -9999)), int(hex.get("row", -9999)))
		move_reachable.append(key)
		# 引擎给的是"累计 MP"原值（可能带 .5），照录，不四舍五入、不本地累加
		if hex.has("mp"):
			move_mp[key] = float(hex["mp"])
		# 引擎自带的推荐路径（起点＝当前格，终点＝该格）：悬停画线用，不在地图端重算
		if hex.has("path"):
			var steps: Array = []
			for step in (hex["path"] as Array):
				steps.append(Vector2i(int(step.get("col", 0)), int(step.get("row", 0))))
			if steps.size() >= 2:
				move_paths[key] = steps
	move_enemy.clear()
	# 可达格换了，旧预演路径立刻作废（等下一次悬停重算）
	path_preview.clear()
	# 专规 5.0c：胜利格归属（引擎 mapFacts；缺字段就按"没有标记"处理，不自己算）
	control_markers.clear()
	var facts: Dictionary = obs.get("state", {}).get("mapFacts", {})
	for marker in (facts.get("controlMarkers", []) as Array):
		control_markers.append({
			"hex": Vector2i(int(marker.get("col", -9999)), int(marker.get("row", -9999))),
			"side": str(marker.get("side", "")),
		})
	for hex2 in (move_state.get("enemyHexes", []) as Array):
		move_enemy.append(Vector2i(int(hex2["col"]), int(hex2["row"])))
	move_active = not (move_state.get("selectedIds", []) as Array).is_empty()
	# 选择集与引擎同步：移动中引擎的 selectedIds 是唯一参与集；闲置时保留本地选择并剔除已不存在的实体
	if move_active:
		selection_ids.clear()
		for sid in (move_state.get("selectedIds", []) as Array):
			if not selection_ids.has(str(sid)):
				selection_ids.append(str(sid))
		if selected_entity == "" and not selection_ids.is_empty():
			selected_entity = str(selection_ids[0])
	_reconcile_selection()
	# ── 战斗 / 炮击会话（C 阶段）：字段逐项照 engine driver 的投影，不在这里推规则
	combat_adjacent.clear()
	combat_defender_hex = Vector2i(-9999, -9999)
	combat_step = ""
	combat_finished = false
	combat_declared_ar = ""
	combat_requirement = {}
	combat_option_capacity = 0
	combat_retreat_plans.clear()
	combat_supply = {"attacker": false, "defender": false}
	var combat_state_block: Dictionary = obs.get("state", {}).get("combat", {})
	for hex3 in (combat_state_block.get("adjacentDefenderHexes", []) as Array):
		combat_adjacent.append(Vector2i(int(hex3.get("col", -9999)), int(hex3.get("row", -9999))))
	var def_hex = combat_state_block.get("defenderHex", null)
	if def_hex is Dictionary:
		combat_defender_hex = Vector2i(int(def_hex.get("col", -9999)), int(def_hex.get("row", -9999)))
	var cstate = combat_state_block.get("state", null)
	if cstate is Dictionary:
		combat_step = str(cstate.get("step", ""))
		combat_finished = bool(cstate.get("finished", false))
		combat_declared_ar = str(cstate.get("declaredAttackerArUnitId", ""))
	# 9.6 行动值候选单位：label 由引擎给（含 AR 值），键是运行时实例 id（候选 action.unitId 用同一套）
	ar_labels.clear()
	var ar_block = combat_state_block.get("arOptions", null)
	if ar_block is Dictionary:
		for side_key in ["attacker", "defender"]:
			for option in (ar_block.get(side_key, []) as Array):
				if option is Dictionary:
					ar_labels[str(option.get("unitId", ""))] = str(option.get("label", ""))
	# 9.11a/c 损失分担：canonical 是 store 的规范分配，swap 是可改派的候选（label 已含 AR）
	loss_plan_canonical.clear()
	loss_swap_labels.clear()
	loss_plan_ignored = 0
	var loss_block = combat_state_block.get("lossPlan", null)
	if loss_block is Dictionary:
		loss_plan_ignored = int(loss_block.get("ignored", 0))
		for item in (loss_block.get("canonical", []) as Array):
			if item is Dictionary:
				loss_plan_canonical.append({
					"unitId": str(item.get("unitId", "")),
					"steps": int(item.get("steps", 0)),
				})
		for choice in (loss_block.get("swapChoices", []) as Array):
			if choice is Dictionary:
				loss_swap_labels[str(choice.get("unitId", ""))] = str(choice.get("label", ""))
	# 9.12e 撤退步的额外损失承受者（预演算出来的候选；落点没选齐时引擎不给这一块）
	extra_loss_points = 0
	extra_loss_labels.clear()
	extra_loss_selected = ""
	var extra_block = combat_state_block.get("extraLoss", null)
	if extra_block is Dictionary:
		extra_loss_points = int(extra_block.get("points", 0))
		for choice in (extra_block.get("choices", []) as Array):
			if choice is Dictionary:
				var extra_id := str(choice.get("unitId", ""))
				extra_loss_labels[extra_id] = str(choice.get("label", ""))
				if bool(choice.get("selected", false)):
					extra_loss_selected = extra_id
	# F 阶段：右键菜单（设施点选 → 菜单 → 点项）。菜单项文案原样来自引擎，别在客户端另拼
	context_menu_labels.clear()
	context_menu_target = ""
	var menu_block = obs.get("state", {}).get("contextMenu", null)
	if menu_block is Dictionary:
		context_menu_target = str(menu_block.get("targetLabel", ""))
		for item in (menu_block.get("items", []) as Array):
			if item is Dictionary:
				context_menu_labels[str(item.get("key", ""))] = {
					"label": str(item.get("label", "")),
					"rule": str(item.get("rule", "")),
					"group": str(item.get("group", "")),
				}
	var req = combat_state_block.get("requirement", null)
	if req is Dictionary:
		combat_requirement = req
	var cap_raw = combat_state_block.get("optionCapacity", 0)
	if cap_raw != null:
		combat_option_capacity = int(cap_raw)
	var retreat_rows = combat_state_block.get("retreatPlans", [])
	if retreat_rows is Array:
		for row in retreat_rows:
			if not (row is Dictionary):
				continue
			var dests: Array = (row as Dictionary).get("destinations", []) if (row as Dictionary).get("destinations", []) is Array else []
			var forced := 0
			for dest in dests:
				if dest is Dictionary and bool((dest as Dictionary).get("forcedDestruction", false)):
					forced += 1
			combat_retreat_plans.append({
				"unitId": str((row as Dictionary).get("unitId", "")),
				"role": str((row as Dictionary).get("role", "")),
				"chosen": (row as Dictionary).get("chosen", null),
				"dest_count": dests.size(),
				"forced": forced,
			})
	combat_supply = {
		"attacker": bool(combat_state_block.get("attackerSupplyConfirmed", false)),
		"defender": bool(combat_state_block.get("defenderSupplyConfirmed", false)),
	}
	# ── 会话框「这一步要办什么」：文字由引擎投影（`state.panel`，复用 web 版 planSessionSteps）
	#    客户端只渲染，不造句——这样 web 改文案，这里跟着变，不会两份真相。
	panel_kind = ""
	panel_step = {}
	var panel_block: Dictionary = obs.get("state", {}).get("panel", {})
	panel_kind = str(panel_block.get("kind", "")) if panel_block.get("kind", null) != null else ""
	# 标题 / 规则角标原样来自 web `mapView.session`（不在客户端拼"战斗结算（9.2）"这类字样）
	panel_title = str(panel_block.get("title", ""))
	panel_rule = str(panel_block.get("rule", ""))
	panel_step_index = int(panel_block.get("stepIndex", -1))
	panel_steps = (panel_block.get("steps", []) as Array).duplicate(true)
	panel_steps_count = panel_steps.size()
	var panel_one = panel_block.get("step", null)
	if panel_one is Dictionary:
		panel_step = panel_one
	panel_close_policy = "cancel"
	panel_close_reason = ""
	var panel_close = panel_block.get("close", null)
	if panel_close is Dictionary:
		panel_close_policy = str(panel_close.get("policy", "cancel"))
		panel_close_reason = str(panel_close.get("reason", ""))
	# 会话类型换了：把上一类的窗体位置与尺寸存起来，再回到这一类的上次位置（web `persistKey` 同口径）
	if panel_kind != panel_kind_seen:
		if panel_kind_seen != "" and panel != null:
			panel_layout_memory[panel_kind_seen] = {"pos": panel.position, "size": panel.size}
		if panel != null:
			var memo: Dictionary = panel_layout_memory.get(panel_kind, {})
			panel.size = memo.get("size", _default_panel_size(panel_kind))
			# web 的会话框是**贴着那件事发生的那一格**弹的（`MapPopover` 口径）：
			# 新开一次会话就挨着本次的格放；同一类会话再开则留在玩家拖过的位置
			if memo.has("pos"):
				panel.position = memo.get("pos")
			elif panel_kind != "":
				_place_panel_near_hex(_panel_anchor_hex())
			else:
				panel.position = _panel_home_position()
		panel_kind_seen = panel_kind
	barrage_entry.clear()
	barrage_state = {}
	barrage_target = Vector2i(-9999, -9999)
	barrage_units.clear()
	barrage_cost_t = 0.0
	var barrage_block: Dictionary = obs.get("state", {}).get("barrage", {})
	for hex4 in (barrage_block.get("entryHexes", []) as Array):
		barrage_entry.append(Vector2i(int(hex4.get("col", -9999)), int(hex4.get("row", -9999))))
	var bstate = barrage_block.get("state", null)
	if bstate is Dictionary:
		barrage_state = bstate
		barrage_cost_t = float(bstate.get("costT", 0))
		var btarget = bstate.get("targetHex", null)
		if btarget is Dictionary:
			barrage_target = Vector2i(int(btarget.get("col", -9999)), int(btarget.get("row", -9999)))
	else:
		var btarget2 = barrage_block.get("targetHex", null)
		if btarget2 is Dictionary:
			barrage_target = Vector2i(int(btarget2.get("col", -9999)), int(btarget2.get("row", -9999)))
	for unit_id in (barrage_block.get("selectedUnitIds", []) as Array):
		barrage_units.append(str(unit_id))
	# 换段（含换回合/换方）就重置"被拒记忆"：triedUnits 在引擎里也是按段重开的
	# 同时按 Web 口径清空选择集/摊开分页（换环节、换方、换回合都清）
	var phase_key := "%s|%s|%s" % [str(obs.get("turn", "")), str(obs.get("segment", "")), str(obs.get("activeSide", ""))]
	if phase_key != last_phase_key:
		if last_phase_key != "":
			selection_ids.clear()
			selected_entity = ""
			focus_entity = ""
			active_stack_hex = Vector2i(-9999, -9999)
			expanded_stack_pages.clear()
			pending_drop_hex = Vector2i(-9999, -9999)
			_clear_reject()
		last_phase_key = phase_key
		rejected_units.clear()
	# 换段中央提示：只在 turn + phase + activeSide 真变时闪；段内换环节（segment）不弹
	var toast_tag := "%s|%s|%s" % [
		str(obs.get("turn", "")), str(obs.get("phase", "")), str(obs.get("activeSide", "")),
	]
	if last_phase_tag != "" and toast_tag != last_phase_tag and phase_bar != null:
		_show_phase_toast(str(phase_bar.toast_text(obs)))
	last_phase_tag = toast_tag
	_build_hex_actions()
	_build_unit_actions()
	_redraw_layers()
	bridge_label.text = "引擎：已连接 pid=%d · 协议 ocs-train-stdio/1 · 候选 %d · 棋子 %d 枚（缺图 %d）" % [
		bridge.proc_pid, candidates.size(), counter_count, missing_counters,
	]
	# 拖子落点：开拔的 observation 回来后，若抬起格已在可达集里就下发 moveClick
	if pending_drop_hex.x > -9000:
		var drop_hex := pending_drop_hex
		pending_drop_hex = Vector2i(-9999, -9999)
		if move_active and move_reachable.has(drop_hex):
			_send_step("moveClick:%d.%d" % [drop_hex.x, drop_hex.y])
		elif not move_active:
			last_status = "拖放未生效：引擎当前没有给 moveBegin/moveClick 候选"
	_refresh_panel()


## 目标格型候选索引：候选自带 hex 的直接用；只给 id 的（dumpBlow）用实体 id 反查所在格
## 不自造目标、不猜范围——解析不出格子的候选就不上徽标（宁可看不见，也不误导）
func _build_hex_actions() -> void:
	hex_actions.clear()
	candidate_outline.clear()
	var barrage_step := str(barrage_state.get("step", ""))
	for candidate in candidates:
		var family := str(candidate.get("family", ""))
		# 炮击已开盘后：旧的目标格/选炮/开炮候选仍在表里（引擎会拒），地图上不再显示，避免误点把当前轰炸打回
		if not barrage_state.is_empty() and (family == "barrageTarget" or family == "barrageToggleUnit" or family == "barrageBegin"):
			continue
		# 炮击补给来源：只在 supply 步上图的补给站徽标（点补给站＝用这个补给堆支付）
		if family == "barrageSupply":
			if barrage_step != "supply" or str(candidate.get("key", "")) == "barrageSupply:none":
				continue
		# moveClick 是移动内部动作（已由绿格高亮表达），不做徽标，否则每格都多个"·"
		if family == "moveClick":
			continue
		# 单位族（铁路/装载…）动作对象是单位，不是格子：只有选中的那个单位才画它的铁路目的地，
		# 否则地图上到处是"铁"徽标，点一下还会把别人的部队运走
		if UNIT_FAMILIES.has(family):
			continue
		var hex := _hex_of_candidate(candidate)
		if hex == Vector2i(-9999, -9999):
			continue
		if not hex_actions.has(hex):
			hex_actions[hex] = []
		hex_actions[hex].append(candidate)
	# 统一候选高亮：凡是引擎给出的带格候选都描一圈青线（点在非徽标候选格上也能看出“这里现在能点”）
	for h in hex_actions:
		if not candidate_outline.has(h):
			candidate_outline.append(h)
	# 选中的单位若有铁路运输，把它的目的地格画成"铁"徽标（点该格就是运这个单位）
	if focus_entity != "" and unit_actions.has(focus_entity):
		for candidate2 in unit_actions[focus_entity]:
			var fam2 := str((candidate2 as Dictionary).get("family", ""))
			if fam2 != "railMove" and fam2 != "railMoveSp":
				continue
			var dest_hex := _hex_of_candidate(candidate2)
			if dest_hex == Vector2i(-9999, -9999):
				continue
			if not hex_actions.has(dest_hex):
				hex_actions[dest_hex] = []
			hex_actions[dest_hex].append(candidate2)
			# 铁路目的格同样属于带格候选，同步纳入统一细青描边
			if not candidate_outline.has(dest_hex):
				candidate_outline.append(dest_hex)


func _hex_of_candidate(candidate: Dictionary) -> Vector2i:
	var action: Dictionary = candidate.get("action", {})
	var raw_hex = action.get("hex", null)
	if raw_hex is Dictionary:
		return Vector2i(int(raw_hex.get("col", -9999)), int(raw_hex.get("row", -9999)))
	# 铁路运输的目标格在 toHex 里（railMove:<稳定id>:<col>.<row>）
	var raw_to = action.get("toHex", null)
	if raw_to is Dictionary:
		return Vector2i(int(raw_to.get("col", -9999)), int(raw_to.get("row", -9999)))
	var kind := str(action.get("kind", str(candidate.get("family", ""))))
	if kind == "dumpBlow":
		# key 形如 "dumpBlow:d:axis:ground:2.2:1"，冒号后就是实体 id
		var key := str(candidate.get("key", ""))
		if key.begins_with("dumpBlow:"):
			var entity_id := key.substr("dumpBlow:".length())
			if hex_by_entity.has(entity_id):
				return hex_by_entity[entity_id]
	if kind == "barrageSupply":
		return _barrage_supply_hex(str(candidate.get("key", "")))
	return Vector2i(-9999, -9999)


## 炮击补给来源候选（`barrageSupply:d:...`）对应的图上补给站格：
## 地面补给堆直接查实体；车载 dump 拆出所属车辆再查；查不到就不上图，不猜
func _barrage_supply_hex(key: String) -> Vector2i:
	if not key.begins_with("barrageSupply:"):
		return Vector2i(-9999, -9999)
	var dump_id := key.substr("barrageSupply:".length())
	if hex_by_entity.has(dump_id):
		return hex_by_entity[dump_id]
	if dump_id.contains(":carrier:"):
		var carrier := dump_id.split(":carrier:")[1]
		var parts := carrier.split(":")
		if parts.size() > 1:
			var unit_id := ":".join(parts.slice(0, parts.size() - 1))
			if not hex_by_entity.has(unit_id) and entity_by_stable.has(unit_id):
				unit_id = str(entity_by_stable[unit_id])
			if hex_by_entity.has(unit_id):
				return hex_by_entity[unit_id]
	if dump_id.contains(":ground:"):
		var seg := dump_id.split(":ground:")[1].split(":")[0]
		var cr := seg.split(".")
		if cr.size() == 2 and cr[0].is_valid_int() and cr[1].is_valid_int():
			return Vector2i(int(cr[0]), int(cr[1]))
	return Vector2i(-9999, -9999)


## 炮击结果步：点目标格里的某一枚算子＝按引擎候选记这枚的损失（`barrageOutcome:<实体id>:<步数>`）
func _barrage_outcome_key_for(entity_id: String) -> String:
	if str(barrage_state.get("step", "")) != "outcome" or entity_id == "":
		return ""
	for candidate in candidates:
		if str((candidate as Dictionary).get("family", "")) != "barrageOutcome":
			continue
		var key := str((candidate as Dictionary).get("key", ""))
		if key == "barrageOutcome:" or not key.begins_with("barrageOutcome:"):
			continue
		var rest := key.substr("barrageOutcome:".length())
		var cut := rest.rfind(":")
		if cut <= 0:
			continue
		var unit_part := rest.substr(0, cut)
		# 候选 key 用稳定 id（u:side:library:1），地图实体可能是运行时分到的 u-xxxx：
		# 直接相等认不出时，经 entity_by_stable 反查回运行实体
		if unit_part == entity_id or str(entity_by_stable.get(unit_part, "")) == entity_id:
			return key
	return ""


## 候选 key 的结构：<family>:u:<side>:<libraryId>:<序号>[:额外参数]
## 只按这个结构取字段；结构对不上就返回空，不猜
func parse_key(key: String) -> Dictionary:
	var parts := key.split(":")
	var out := {"family": parts[0], "stable": "", "side": "", "library": "", "index": "", "extra": ""}
	if parts.size() >= 5 and parts[1] == "u":
		out["side"] = parts[2]
		out["library"] = parts[3]
		out["index"] = parts[4]
		out["stable"] = ":".join(parts.slice(1, 5))
		out["extra"] = ":".join(parts.slice(5))
	return out


## 单位族的族名（动作对象是单位，不是格子）
const UNIT_FAMILIES := ["railMove", "railMoveSp", "transportLoad", "transportUnload", "modeChange", "modeChangeTo", "reserveRelease", "fuelPay"]

## 与"常规移动"互斥的单位动作（点这种单位先只选中，不替你开拔）
## fuelPay 不在此列：付油是开拔的前置，挡在开拔前面会让"点算子→走路"这条主路径失效
const MULTI_ACTION_FAMILIES := ["railMove", "railMoveSp", "transportLoad", "transportUnload", "modeChange", "modeChangeTo", "reserveRelease"]


## 单位族索引：先把"稳定 id ↔ 实体 id"的对照从 moveBegin/fuelPay 候选里建起来，
## 再按单位归类；归不了类的挂到 loose 里（面板仍然列出来，不丢动作）
func _build_unit_actions() -> void:
	unit_actions.clear()
	loose_unit_actions.clear()
	entity_by_stable.clear()
	for candidate in candidates:
		var family := str(candidate.get("family", ""))
		if family != "moveBegin" and family != "fuelPay":
			continue
		var parsed := parse_key(str(candidate.get("key", "")))
		var unit_id := str((candidate.get("action", {}) as Dictionary).get("unitId", ""))
		if str(parsed["stable"]) != "" and unit_id != "":
			entity_by_stable[str(parsed["stable"])] = unit_id
	for candidate2 in candidates:
		var family2 := str(candidate2.get("family", ""))
		if not UNIT_FAMILIES.has(family2):
			continue
		var parsed2 := parse_key(str(candidate2.get("key", "")))
		var action2: Dictionary = candidate2.get("action", {})
		# 实体 id 有两种风格：OB 单位直接用稳定 id（u:soviet:su-…:1），运行中生成的单位是 u-xxxx-N。
		# 先按稳定 id 认（key 里就是它），再退回 action.unitId，都没有就算挂不上图
		var owner_id := ""
		var stable := str(parsed2["stable"])
		if stable != "" and labels_by_id.has(stable):
			owner_id = stable
		elif str(action2.get("unitId", "")) != "" and labels_by_id.has(str(action2.get("unitId", ""))):
			owner_id = str(action2.get("unitId", ""))
		elif stable != "" and entity_by_stable.has(stable):
			owner_id = str(entity_by_stable[stable])
		if owner_id == "":
			loose_unit_actions.append(candidate2)
			continue
		if not unit_actions.has(owner_id):
			unit_actions[owner_id] = []
		unit_actions[owner_id].append(candidate2)


## 候选里的人读名字：稳定 id → 单位库名；查不到就用引擎实体标签；再查不到就报 id
func unit_name_of_candidate(candidate: Dictionary) -> String:
	var action: Dictionary = candidate.get("action", {})
	var parsed := parse_key(str(candidate.get("key", "")))
	var by_lib := str(names_by_library.get("%s|%s" % [str(parsed["side"]), str(parsed["library"])], ""))
	if by_lib != "":
		return by_lib
	var unit_id := str(action.get("unitId", ""))
	if unit_id == "":
		unit_id = str(entity_by_stable.get(str(parsed["stable"]), ""))
	if unit_id != "" and labels_by_id.has(unit_id):
		return str(labels_by_id[unit_id])
	return str(parsed["library"]) if str(parsed["library"]) != "" else ""


## 单位族候选的一句话说明（只翻译 key 里已有的字段，不补规则）
func unit_action_text(candidate: Dictionary) -> String:
	var family := str(candidate.get("family", ""))
	var parsed := parse_key(str(candidate.get("key", "")))
	var name := unit_name_of_candidate(candidate)
	var action: Dictionary = candidate.get("action", {})
	var extra := str(parsed["extra"])
	match family:
		"railMove", "railMoveSp":
			var to_hex: Dictionary = action.get("toHex", {})
			var to := extra
			if to_hex.has("col") and to_hex.has("row"):
				to = "%d.%d" % [int(to_hex["col"]), int(to_hex["row"])]
			return "铁路运输 → %s · %s" % [to, name]
		"transportLoad":
			return "装载 %d SP · %s" % [int(action.get("amount", 0)), name]
		"transportUnload":
			return "卸载 %d SP · %s" % [int(action.get("amount", 0)), name]
		"modeChange", "modeChangeTo":
			return "换模式 %s · %s" % [extra, name]
		"reserveRelease":
			return "释放储备 · %s" % name
		"fuelPay":
			# 4.5/6.8：油料是开拔的前置（付不起就没 MA），金额由引擎扣，这里只写动作名
			return "付油（4.5 油料）· %s" % name
	return "%s · %s" % [family, name]


## 徽标上的动作缩写（单字，只为在图上认出"这格有动作"）
func action_badge_text(kind: String) -> String:
	match kind:
		"constructionMarker":
			return "造"
		"dumpBlow":
			return "爆"
		"overrun":
			return "冲"
		"barrageTarget":
			return "炮"
		"combatSelect":
			return "战"
		"supplyArrivalPick", "supplyTrainPlace":
			return "补"
		"railMove", "railMoveSp":
			return "铁"
		"transportLoad":
			return "装"
		"transportUnload":
			return "卸"
		"reserveRelease":
			return "备"
		"barrageSupply":
			return "付"
	return "·"


func _entity_texture(entity: Dictionary) -> Texture2D:
	var file := str(counter_files.get("%s|%s" % [entity.get("side", ""), entity.get("libraryId", "")], ""))
	if file == "":
		return null
	# 中立条目（机场/中立补给）图在 markers 目录，不在 side 目录
	for sub in [str(entity.get("side", "")), "markers"]:
		var candidate := "%s/%s/%s" % [COUNTER_DIR, sub, file]
		if ResourceLoader.exists(candidate):
			var tex = load(candidate)
			if tex is Texture2D:
				return tex
	return null


func _place_counters(entities: Array) -> void:
	for child in counters_layer.get_children():
		child.queue_free()
	entities_by_hex.clear()
	stack_views.clear()
	extra_counter_views.clear()
	counter_textures.clear()
	dump_chips.clear()
	labels_by_id.clear()
	hex_by_entity.clear()
	counter_count = 0
	missing_counters = 0
	for entity in entities:
		labels_by_id[str(entity.get("id", ""))] = str(entity.get("label", ""))
		if entity.get("hex", null) == null:
			continue
		var key := Vector2i(int(entity["hex"]["col"]), int(entity["hex"]["row"]))
		hex_by_entity[str(entity.get("id", ""))] = key
		if not entities_by_hex.has(key):
			entities_by_hex[key] = []
		entities_by_hex[key].append(entity)
	# 清掉已不存在的格的翻页记忆
	for key in expanded_stack_pages.keys():
		if not entities_by_hex.has(key):
			expanded_stack_pages.erase(key)
	for key in entities_by_hex:
		var stack: Array = entities_by_hex[key]
		var base: Vector2 = layout.hex_centers.get(key, layout.center(key.x, key.y))
		var ground: Array = []
		var dump_index := 0
		for entity in stack:
			var kind := str(entity.get("kind", ""))
			if kind == "dump":
				# 补给堆在 OCS 里是筹码不是算子，没有 operator 图，单独画
				dump_chips.append({
					"pos": base + Vector2(-26.0 + dump_index * 26.0, 34.0),
					"text": "%sSP" % str(entity.get("sp", "?")),
				})
				dump_index += 1
			elif kind == "ground":
				ground.append(entity)
		# 基地/空军等非地面算子：沿用原来的单独绘制（不参与地面扇面分页）
		var extra_index := 0
		for entity in stack:
			var kind := str(entity.get("kind", ""))
			if kind == "dump" or kind == "ground":
				continue
			if kind == "base":
				var level := int(entity.get("level", 1))
				var base_path := "%s/markers/Neutral_Airbase_%d.png" % [COUNTER_DIR, level]
				if ResourceLoader.exists(base_path):
					var base_sprite := Sprite2D.new()
					base_sprite.texture = load(base_path)
					base_sprite.centered = true
					base_sprite.position = base + Vector2(-20.0, -18.0)
					base_sprite.scale = Vector2.ONE * 0.62
					counters_layer.add_child(base_sprite)
					counter_count += 1
				else:
					missing_counters += 1
				continue
			var tex2 := _entity_texture(entity)
			if tex2 == null:
				missing_counters += 1
				continue
			counter_textures[str(entity.get("id", ""))] = tex2
			var sprite2 := Sprite2D.new()
			sprite2.texture = tex2
			sprite2.centered = true
			# 同格多个非地面算子逐个错开，避免完全重叠只剩最后一张可见
			var center2 := base + Vector2(extra_index * 3.0, (0.0 if ground.is_empty() else 20.0) + extra_index * 3.0)
			var size2 := StackFan.token_size(layout.radius) * (1.0 if ground.is_empty() else 0.56)
			sprite2.position = center2
			sprite2.scale = Vector2.ONE * (size2 / float(tex2.get_width()))
			counters_layer.add_child(sprite2)
			extra_counter_views[str(entity.get("id", ""))] = {
				"rect": Rect2(center2 - Vector2(size2, size2) * 0.5, Vector2(size2, size2)),
				"size": size2,
			}
			counter_count += 1
			extra_index += 1
		# 地面堆叠：Web `stack-fan.ts` 同式（1 原尺 / 2 并排 0.6 / 3–4 四角 0.52，每页 4 枚）
		if ground.is_empty():
			continue
		# 先把本格所有地面算子贴图登记进缓存：底部堆叠条要列整堆（不只当前页）
		for entity_all in ground:
			var id_all := str((entity_all as Dictionary).get("id", ""))
			if not counter_textures.has(id_all):
				var tex_all := _entity_texture(entity_all)
				if tex_all != null:
					counter_textures[id_all] = tex_all
		var order: Array = StackFan.fan_order(ground)
		var page := int(expanded_stack_pages.get(key, 0))
		var lay: Dictionary = StackFan.layout(base, layout.radius, ground.size(), page, order)
		expanded_stack_pages[key] = int(lay["page"])
		var shown_slots: Array = []
		var visible_ids: Array = []
		for slot in (lay["slots"] as Array):
			var arr_index := int(slot["index"])
			if arr_index < 0 or arr_index >= ground.size():
				continue
			var entity2: Dictionary = ground[arr_index]
			var id2 := str(entity2.get("id", ""))
			var tex := _entity_texture(entity2)
			var slot_size := float(slot["size"])
			var slot_center := Vector2(float(slot["x"]) + slot_size * 0.5, float(slot["y"]) + slot_size * 0.5)
			if tex == null:
				missing_counters += 1
				continue
			counter_textures[id2] = tex
			var sprite := Sprite2D.new()
			sprite.texture = tex
			sprite.centered = true
			sprite.position = slot_center
			sprite.scale = Vector2.ONE * (slot_size / float(tex.get_width()))
			counters_layer.add_child(sprite)
			counter_count += 1
			shown_slots.append(slot)
			visible_ids.append(id2)
		# 命中/画金环用：只保留真实画出来的槽位
		var hit_layout := lay.duplicate(true)
		hit_layout["slots"] = shown_slots
		stack_views[key] = {
			"layout": hit_layout,
			"entities": ground,
			"ids": visible_ids,
			"page": int(lay["page"]),
			"total": ground.size(),
		}
	_redraw_layers()


func _reconcile_selection() -> void:
	var kept: Array = []
	for sid in selection_ids:
		var id := str(sid)
		if hex_by_entity.has(id) and not kept.has(id):
			kept.append(id)
	selection_ids = kept
	if selected_entity != "" and not hex_by_entity.has(selected_entity):
		selected_entity = ""
	if selected_entity == "" and not selection_ids.is_empty():
		selected_entity = str(selection_ids[0])
	elif selection_ids.is_empty() and selected_entity != "" and hex_by_entity.has(selected_entity):
		selection_ids = [selected_entity]
	# 当前展开格没有棋子了就收掉堆叠条锚点
	if active_stack_hex.x > -9000 and entities_by_hex.get(active_stack_hex, []).is_empty():
		active_stack_hex = Vector2i(-9999, -9999)


func _select_at(hex: Vector2i, ids: Array, primary: String = "") -> void:
	selected = hex
	selection_ids.clear()
	for sid in ids:
		var id := str(sid)
		if id != "" and hex_by_entity.has(id) and not selection_ids.has(id):
			selection_ids.append(id)
	selected_entity = primary
	if selected_entity == "" and not selection_ids.is_empty():
		selected_entity = str(selection_ids[0])
	active_stack_hex = hex
	focus_entity = selected_entity
	_build_hex_actions()
	_refresh_panel()
	_redraw_layers()


func _stack_hit_at(hex: Vector2i, world_pos: Vector2) -> Dictionary:
	var view_data = stack_views.get(hex, null)
	if view_data is Dictionary:
		var lay: Dictionary = view_data["layout"]
		var ground_hit: Dictionary = StackFan.hit_test(lay, world_pos, maxf(cam.zoom.x, 0.01))
		if not ground_hit.is_empty():
			return ground_hit
	# 地面扇面没命中时，逐枚检查同格的非地面算子（后画的在上，命中区随缩放补偿）
	var scale := maxf(cam.zoom.x, 0.01)
	var stack: Array = entities_by_hex.get(hex, [])
	for i in range(stack.size() - 1, -1, -1):
		var eid := str((stack[i] as Dictionary).get("id", ""))
		var ev = extra_counter_views.get(eid, null)
		if not (ev is Dictionary):
			continue
		var rect: Rect2 = ev["rect"]
		var half_hit := maxf(float(ev["size"]), 24.0 / scale) * 0.5
		var c := rect.get_center()
		if absf(world_pos.x - c.x) <= half_hit and absf(world_pos.y - c.y) <= half_hit:
			return {"kind": "extra", "entity_id": eid}
	return {}


func _entity_id_from_slot(hex: Vector2i, arr_index: int) -> String:
	var view_data = stack_views.get(hex, null)
	if not (view_data is Dictionary):
		return ""
	var ents: Array = view_data["entities"]
	if arr_index < 0 or arr_index >= ents.size():
		return ""
	return str((ents[arr_index] as Dictionary).get("id", ""))


func _show_phase_toast(text: String) -> void:
	if phase_toast == null or text == "":
		return
	phase_toast.text = text
	phase_toast.visible = true
	phase_toast.modulate = Color(1, 1, 1, 1)
	if phase_toast.has_meta("tween"):
		var old = phase_toast.get_meta("tween")
		if old is Tween and (old as Tween).is_valid():
			(old as Tween).kill()
	var tw := create_tween()
	tw.tween_interval(1.35)
	tw.tween_property(phase_toast, "modulate:a", 0.0, 0.3)
	tw.tween_callback(func() -> void: phase_toast.visible = false)
	phase_toast.set_meta("tween", tw)


func _clear_reject() -> void:
	reject_clear_token += 1
	if reject_label != null:
		reject_label.visible = false


## 就地拒绝行：`对象 不可选：原因 条款号`，挂在被拒对象所在格旁；4 秒或下一次成功后清
func _show_reject(text: String, hex: Vector2i) -> void:
	if reject_label == null:
		return
	reject_clear_token += 1
	var token := reject_clear_token
	reject_label.text = text
	reject_label.visible = true
	reject_label.reset_size()
	var view := get_viewport().get_visible_rect().size
	var pos := Vector2(view.x * 0.5 - reject_label.size.x * 0.5, UI_BAR_HEIGHT + 14.0)
	if layout.has_hex(hex):
		var anchor := _world_to_screen(layout.hex_centers[hex])
		pos = anchor + Vector2(18.0, -reject_label.size.y - 12.0)
		pos.x = clampf(pos.x, 8.0, maxf(8.0, view.x - reject_label.size.x - 8.0))
		pos.y = clampf(pos.y, UI_BAR_HEIGHT + 8.0, maxf(UI_BAR_HEIGHT + 8.0, view.y - reject_label.size.y - 40.0))
	reject_label.position = pos
	await get_tree().create_timer(4.0).timeout
	if token == reject_clear_token and reject_label != null:
		reject_label.visible = false


func _refresh_stack_tray() -> void:
	if stack_tray == null:
		return
	var hex := active_stack_hex
	if not layout.has_hex(hex):
		hex = selected if layout.has_hex(selected) else Vector2i(-9999, -9999)
	var tokens: Array = []
	if layout.has_hex(hex):
		for entity in entities_by_hex.get(hex, []):
			var id := str((entity as Dictionary).get("id", ""))
			var kind := str((entity as Dictionary).get("kind", ""))
			if kind == "dump" or not counter_textures.has(id):
				continue
			tokens.append({
				"id": id,
				"label": str((entity as Dictionary).get("label", id)),
				"texture": counter_textures[id],
				"selected": selection_ids.has(id),
			})
	stack_tray.show_tokens(tokens)


func _on_tray_chip_clicked(entity_id: String) -> void:
	if not hex_by_entity.has(entity_id):
		return
	var hex: Vector2i = hex_by_entity[entity_id]
	if move_active:
		# 移动中：桥接候选只有整次 moveFinish/moveUndo，没有「分枚就地放下」候选（6.1f）
		if selection_ids.has(entity_id) and selection_ids.size() <= 1 and _has_candidate("moveFinish"):
			_send_step("moveFinish")
		else:
			last_status = "移动中：桥接端候选只有整次结束/撤销，不能把单枚就地放下（6.1f）；请用结束移动或撤销一步"
			_refresh_panel()
		return
	if selection_ids.has(entity_id):
		selection_ids.erase(entity_id)
		if selected_entity == entity_id:
			selected_entity = str(selection_ids[0]) if not selection_ids.is_empty() else ""
	else:
		selection_ids.append(entity_id)
		selected_entity = entity_id
	active_stack_hex = hex
	selected = hex
	focus_entity = selected_entity
	_build_hex_actions()
	_refresh_panel()
	_redraw_layers()


func _on_tray_chip_context(entity_id: String, screen_pos: Vector2) -> void:
	if move_active:
		last_status = "移动中：先落步或结束这次移动，再右键这一枚"
		_refresh_panel()
		return
	if not hex_by_entity.has(entity_id):
		return
	var menu_key := "contextOpen:" + entity_id
	if not _has_candidate(menu_key):
		last_status = "%s 当前没有右键动作菜单候选" % str(labels_by_id.get(entity_id, entity_id))
		_refresh_panel()
		return
	menu_anchor_screen = screen_pos
	var hex: Vector2i = hex_by_entity[entity_id]
	_select_at(hex, [entity_id], entity_id)
	_send_step(menu_key)


func _on_bridge_log(message: String) -> void:
	print("[MapView] ", message)


func _on_bridge_failed(message: String) -> void:
	bridge_label.text = "引擎：失败 — %s" % message


func _draw() -> void:
	pass  # 全部绘制交给 grid_layer / overlay_layer（父节点 _draw 永远在子节点之下）


func fit_board() -> void:
	var rect := layout.board_rect()
	cam.position = rect.get_center()
	var viewport := get_viewport_rect().size
	var fit_scale: float = minf(viewport.x / rect.size.x, viewport.y / rect.size.y) * 0.98
	cam.zoom = Vector2(fit_scale, fit_scale)
	_redraw_layers()


func _screen_to_world(screen: Vector2) -> Vector2:
	var view := get_viewport().get_visible_rect().size
	return cam.position + (screen - view * 0.5) / cam.zoom


func _reset_press() -> void:
	press_active = false
	press_button_mask = 0
	press_moved = false
	press_exceed_click = false
	press_hold = 0.0
	press_long_fired = false
	press_is_touch = false
	panning_map = false
	dragging_unit = false
	drag_hover_hex = Vector2i(-9999, -9999)
	press_hex = Vector2i(-9999, -9999)
	press_entity = ""
	press_started_move = false


func _begin_press(mask: int, screen: Vector2, world: Vector2, is_touch: bool = false) -> void:
	press_active = true
	press_button_mask = mask
	press_screen = screen
	press_world = world
	press_moved = false
	press_exceed_click = false
	press_hold = 0.0
	press_long_fired = false
	press_is_touch = is_touch
	panning_map = mask == MOUSE_BUTTON_MASK_MIDDLE
	dragging_unit = false
	drag_hover_hex = Vector2i(-9999, -9999)
	press_hex = Vector2i(-9999, -9999)
	press_entity = ""
	press_started_move = false
	if mask == MOUSE_BUTTON_MASK_LEFT:
		var hit := layout.nearest_hex(world)
		if hit["ok"]:
			press_hex = hit["hex"]
			var sh := _stack_hit_at(press_hex, world)
			if str(sh.get("kind", "")) == "slot":
				press_entity = _entity_id_from_slot(press_hex, int(sh["index"]))
			elif str(sh.get("kind", "")) == "extra":
				press_entity = str(sh.get("entity_id", ""))


func _on_pointer_motion(screen: Vector2, world: Vector2, buttons: int, relative: Vector2) -> void:
	if press_active:
		if press_long_fired:
			return
		# 抬起事件丢失（按钮位已松）：就地复位且不算点击（Web dragMove aborted 同口径）
		if not press_is_touch and press_button_mask == MOUSE_BUTTON_MASK_LEFT and (buttons & MOUSE_BUTTON_MASK_LEFT) == 0:
			_reset_press()
			return
		var dist := absf(screen.x - press_screen.x) + absf(screen.y - press_screen.y)
		if dist > 2.0:
			press_exceed_click = true
		# 触控长按允许 10px 内抖动；超过 10px 才升级为拖动/平移（桌面 2px）
		var drag_threshold := 10.0 if press_is_touch else 2.0
		if not press_moved:
			if dist <= drag_threshold:
				return
			press_moved = true
			if press_button_mask == MOUSE_BUTTON_MASK_MIDDLE:
				panning_map = true
			elif press_entity != "":
				var can_drag := move_active or _has_candidate("moveBegin:" + press_entity)
				if can_drag and not _has_multi_action(press_entity):
					dragging_unit = true
					panning_map = false
					if not move_active:
						# 从算子拖出＝以这一枚开拔；等引擎回可达格后再看抬起落点
						selected = press_hex
						selection_ids = [press_entity]
						selected_entity = press_entity
						focus_entity = press_entity
						active_stack_hex = press_hex
						_send_step("moveBegin:" + press_entity)
						press_started_move = true
						_redraw_layers()
				else:
					panning_map = true
			else:
				panning_map = true
		if panning_map:
			cam.position -= relative / cam.zoom.x
			_redraw_layers()
		elif dragging_unit:
			var hit := layout.nearest_hex(world)
			drag_hover_hex = hit["hex"] if hit["ok"] else Vector2i(-9999, -9999)
			hover = drag_hover_hex
			_update_path_preview()
			_redraw_layers()
		return
	var hit2 := layout.nearest_hex(world)
	hover = hit2["hex"] if hit2["ok"] else Vector2i(-9999, -9999)
	hover_label.text = ("格 %s" % layout.label_of(hover)) if layout.has_hex(hover) else "格 —（图外/留白）"
	_update_path_preview()
	_redraw_layers()


func _end_press(mask: int, screen: Vector2, world: Vector2) -> void:
	if not press_active or press_button_mask != mask:
		return
	var was_moved := press_moved
	var was_panning := panning_map
	var was_dragging := dragging_unit
	var started_move := press_started_move
	var long_fired := press_long_fired
	var exceeded_click := press_exceed_click
	var ph := press_hex
	var pe := press_entity
	_reset_press()
	if mask == MOUSE_BUTTON_MASK_MIDDLE or was_panning or long_fired:
		return
	if not was_moved:
		if exceeded_click:
			return
		var hit := layout.nearest_hex(world)
		if hit["ok"]:
			_handle_left_click(hit["hex"], world, pe)
		return
	if was_dragging:
		var hit2 := layout.nearest_hex(world)
		if not hit2["ok"]:
			return
		var th: Vector2i = hit2["hex"]
		if move_active and move_reachable.has(th):
			_send_step("moveClick:%d.%d" % [th.x, th.y])
		elif move_active:
			last_status = "拖放目标 %s 不在引擎可达格内（不是合法落点）" % layout.label_of(th)
			_refresh_panel()
		elif started_move:
			pending_drop_hex = th
		elif ph.x > -9000:
			last_status = "拖放未生效：引擎当前没有 moveBegin/moveClick 候选"
			_refresh_panel()


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		var button: int = mb.button_index
		if button == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			zoom_at(_screen_to_world(mb.position), 1.12)
			return
		if button == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			zoom_at(_screen_to_world(mb.position), 1.0 / 1.12)
			return
		var world := _screen_to_world(mb.position)
		if button == MOUSE_BUTTON_LEFT:
			if mb.pressed:
				if mb.double_click:
					_reset_press()
					_handle_double_click_at(world)
					return
				_begin_press(MOUSE_BUTTON_MASK_LEFT, mb.position, world)
			else:
				_end_press(MOUSE_BUTTON_MASK_LEFT, mb.position, world)
			return
		if button == MOUSE_BUTTON_MIDDLE:
			if mb.pressed:
				_begin_press(MOUSE_BUTTON_MASK_MIDDLE, mb.position, world)
			else:
				_end_press(MOUSE_BUTTON_MASK_MIDDLE, mb.position, world)
			return
		if button == MOUSE_BUTTON_RIGHT and mb.pressed:
			_reset_press()
			# 右键与左键分开（web：左键＝点选/开该算子的会话，右键＝弹动作菜单）
			var hit_r := layout.nearest_hex(world)
			if hit_r["ok"]:
				_right_click_hex(hit_r["hex"], mb.position)
	elif event is InputEventMouseMotion:
		var motion := event as InputEventMouseMotion
		_on_pointer_motion(motion.position, _screen_to_world(motion.position), motion.button_mask, motion.relative)
	elif event is InputEventScreenTouch:
		var st := event as InputEventScreenTouch
		if st.pressed:
			touches[st.index] = st.position
			if touches.size() == 1:
				if st.double_tap:
					_reset_press()
					_handle_double_click_at(_screen_to_world(st.position))
					return
				_begin_press(MOUSE_BUTTON_MASK_LEFT, st.position, _screen_to_world(st.position), true)
			elif touches.size() == 2:
				# 第二根手指落下：作废单指点击/长按/拖子，进入双指捏合缩放
				_reset_press()
				_begin_pinch()
		else:
			touches.erase(st.index)
			if pinch_active:
				if touches.size() < 2:
					pinch_active = false
					_reset_press()
				return
			if touches.is_empty():
				_end_press(MOUSE_BUTTON_MASK_LEFT, st.position, _screen_to_world(st.position))
			else:
				_reset_press()
	elif event is InputEventScreenDrag:
		var sd := event as InputEventScreenDrag
		if touches.has(sd.index):
			touches[sd.index] = sd.position
		if pinch_active and touches.size() >= 2:
			_update_pinch()
		elif touches.size() <= 1 and not pinch_active:
			_on_pointer_motion(sd.position, _screen_to_world(sd.position), MOUSE_BUTTON_MASK_LEFT, sd.relative)


func _process(delta: float) -> void:
	# 触控长按：500ms、位移 ≤10px 在指针处打开同一棵动作树；触发后抑制随后的 click
	if press_active and press_is_touch and not press_moved and not press_long_fired and not pinch_active:
		press_hold += delta
		if press_hold >= 0.5:
			press_long_fired = true
			_long_press_context(press_screen)


func _notification(what: int) -> void:
	# 指针取消/窗口失焦：作废当前按压与捏合，避免抬起时补发一次点击
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT or what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
		touches.clear()
		pinch_active = false
		_reset_press()


func _long_press_context(screen: Vector2) -> void:
	var hit := layout.nearest_hex(_screen_to_world(screen))
	if not hit["ok"]:
		last_status = "长按：这里没有六角格"
		_refresh_panel()
		return
	_right_click_hex(hit["hex"], screen, true)


func _begin_pinch() -> void:
	var keys := touches.keys()
	if keys.size() < 2:
		return
	var p1: Vector2 = touches[keys[0]]
	var p2: Vector2 = touches[keys[1]]
	pinch_last_center = (p1 + p2) * 0.5
	pinch_last_dist = maxf(p1.distance_to(p2), 1.0)
	pinch_last_world = _screen_to_world(pinch_last_center)
	pinch_active = true


func _update_pinch() -> void:
	var keys := touches.keys()
	if keys.size() < 2:
		return
	var p1: Vector2 = touches[keys[0]]
	var p2: Vector2 = touches[keys[1]]
	var center := (p1 + p2) * 0.5
	var dist := maxf(p1.distance_to(p2), 1.0)
	var factor := clampf(dist / maxf(pinch_last_dist, 1.0), 0.5, 2.0)
	var new_zoom := clampf(cam.zoom.x * factor, 0.04, 8.0)
	cam.zoom = Vector2(new_zoom, new_zoom)
	# 双指中点下的世界点保持跟手（同时完成平移与缩放）
	var view := get_viewport().get_visible_rect().size
	cam.position = pinch_last_world - (center - view * 0.5) / cam.zoom
	pinch_last_center = center
	pinch_last_dist = dist
	pinch_last_world = cam.position + (center - view * 0.5) / cam.zoom
	_redraw_layers()


## 鼠标/触控左键单击（已通过 2px 容差）：合法落点 > 堆叠页标 > 算子 > 工格面 > 目标格徽标
func _handle_left_click(hex: Vector2i, world: Vector2, hit_entity: String = "") -> void:
	if move_active and move_reachable.has(hex):
		selected = hex
		_send_step("moveClick:%d.%d" % [hex.x, hex.y])
		return
	var sh := _stack_hit_at(hex, world)
	if str(sh.get("kind", "")) == "page":
		expanded_stack_pages[hex] = int(sh["next_page"])
		_place_counters(observation.get("entities", []))
		_refresh_panel()
		_redraw_layers()
		last_status = "堆叠翻到第 %d/%d 页（整堆 %d 枚，每页 4 枚）" % [
			int(expanded_stack_pages[hex]) + 1,
			StackFan.page_count((entities_by_hex.get(hex, []) as Array).size()),
			(entities_by_hex.get(hex, []) as Array).size()]
		_refresh_panel()
		return
	var ent_id := hit_entity
	if ent_id == "" and str(sh.get("kind", "")) == "slot":
		ent_id = _entity_id_from_slot(hex, int(sh["index"]))
	elif ent_id == "" and str(sh.get("kind", "")) == "extra":
		ent_id = str(sh.get("entity_id", ""))
	if ent_id != "":
		_click_counter(hex, ent_id)
		return
	_click_hex_face(hex)


## 点中某一枚算子：只选这一枚；再按引擎候选决定是开拔 / 开单位动作 / 只出卡
func _click_counter(hex: Vector2i, entity_id: String) -> void:
	if not hex_by_entity.has(entity_id):
		return
	active_stack_hex = hex
	selected = hex
	var active_side := str(observation.get("activeSide", ""))
	var hit_ent: Dictionary = {}
	for e in entities_by_hex.get(hex, []):
		if str((e as Dictionary).get("id", "")) == entity_id:
			hit_ent = e
	# 炮击进行中：图上直接办当前步的事
	#   supply ＝点补给站/补给车支付；outcome ＝点目标格某枚算子记它的损失
	if not barrage_state.is_empty():
		var bstep := str(barrage_state.get("step", ""))
		if bstep == "supply":
			var picked_supply := ""
			for candidate in candidates:
				if str((candidate as Dictionary).get("family", "")) != "barrageSupply":
					continue
				if str((candidate as Dictionary).get("key", "")) == "barrageSupply:none":
					continue
				if _barrage_supply_hex(str((candidate as Dictionary).get("key", ""))) == hex:
					picked_supply = str((candidate as Dictionary).get("key", ""))
					break
			if picked_supply != "":
				selected_entity = entity_id
				selection_ids = [entity_id]
				_send_step(picked_supply)
				_redraw_layers()
				return
		elif bstep == "outcome":
			var loss_key := _barrage_outcome_key_for(entity_id)
			if loss_key != "":
				selected = hex
				selected_entity = entity_id
				selection_ids = [entity_id]
				_send_step(loss_key)
				_redraw_layers()
				return
	# 移动中点正在移动的这一枚自己：单枚移动可发 moveFinish 停步（Web 同口径）
	if move_active and selection_ids.has(entity_id):
		if selection_ids.size() <= 1 and _has_candidate("moveFinish"):
			_send_step("moveFinish")
		else:
			last_status = "%s 正在移动：桥接端只有整次 moveFinish/moveUndo，没有分枚就地停下候选" % str(hit_ent.get("label", entity_id))
			_refresh_panel()
		return
	var ent_side := str(hit_ent.get("side", ""))
	if hex_actions.has(hex) and ent_side != "" and ent_side != active_side:
		selected_entity = entity_id
		selection_ids = [entity_id]
		var badge_key := str(((hex_actions[hex] as Array)[0] as Dictionary).get("key", ""))
		_send_step(badge_key)
		return
	selection_ids = [entity_id]
	selected_entity = entity_id
	focus_entity = entity_id
	if not move_active:
		if not _has_candidate("moveBegin:" + entity_id) and _has_candidate("unitOpen:" + entity_id):
			_build_hex_actions()
			_send_step("unitOpen:" + entity_id)
			return
		if _has_multi_action(entity_id):
			_build_hex_actions()
			last_status = "%s 有多种动作（见右栏「单位动作」）：要走路点「常规移动」，其余（铁路/装载等）直接点对应条目" % str(hit_ent.get("label", entity_id))
			_refresh_panel()
			_redraw_layers()
			return
		if _has_candidate("moveBegin:" + entity_id) and not rejected_units.has(entity_id):
			_build_hex_actions()
			_send_step("moveBegin:" + entity_id)
			_redraw_layers()
			return
	if _has_candidate("fuelPay:" + entity_id):
		_build_hex_actions()
		last_status = "%s 还没付油（4.5）：右栏「单位动作」里有「付油」，付完再点它开拔" % str(hit_ent.get("label", entity_id))
		_refresh_panel()
		_redraw_layers()
		return
	var tried_ids: Array = (observation.get("state", {}).get("move", {}) as Dictionary).get("triedUnits", [])
	if rejected_units.has(entity_id) or tried_ids.has(entity_id):
		last_status = "%s 在本段已尝试过开拔（引擎 triedUnits 记账），本段不再提供该候选；推进阶段或回退存档点后才会重新出现" % str(hit_ent.get("label", entity_id))
	_build_hex_actions()
	_refresh_panel()
	_redraw_layers()


## 点格面（没点中某一枚算子／空白）：整堆选中并展开堆叠条；单枚且可开拔时向下发 moveBegin
func _click_hex_face(hex: Vector2i) -> void:
	active_stack_hex = hex
	if hex_actions.has(hex):
		var badge_list: Array = hex_actions[hex]
		var badge_key := str((badge_list[0] as Dictionary).get("key", ""))
		selected = hex
		focus_entity = _focus_unit_at(hex)
		selected_entity = focus_entity
		if selected_entity != "":
			selection_ids = [selected_entity]
		if badge_list.size() > 1:
			last_status = "该格有 %d 个目标格动作，已下发第一条：%s" % [badge_list.size(), badge_key]
		_send_step(badge_key)
		return
	var stack: Array = entities_by_hex.get(hex, [])
	if stack.is_empty():
		_select_at(hex, [], "")
		return
	var ids: Array = []
	var top_id := ""
	var order: Array = StackFan.fan_order(stack)
	var ordered_ids: Array = []
	for idx in order:
		var e: Dictionary = stack[int(idx)]
		var kind := str(e.get("kind", ""))
		if kind == "dump":
			continue
		ordered_ids.append(str(e.get("id", "")))
		if kind == "ground" or kind == "air":
			ids.append(str(e.get("id", "")))
	if ids.is_empty():
		ids = ordered_ids
	if not ordered_ids.is_empty():
		top_id = str(ordered_ids[ordered_ids.size() - 1])
	var primary := top_id
	if ids.has(selected_entity) and selection_ids.size() == 1:
		primary = selected_entity
	_select_at(hex, ids, primary)
	if ids.size() == 1 and not move_active and not _has_multi_action(primary) and not rejected_units.has(primary):
		if _has_candidate("moveBegin:" + primary):
			_send_step("moveBegin:" + primary)
		elif _has_candidate("unitOpen:" + primary):
			_send_step("unitOpen:" + primary)


func _handle_double_click_at(world: Vector2) -> void:
	var hit := layout.nearest_hex(world)
	if not hit["ok"]:
		return
	var hex: Vector2i = hit["hex"]
	if move_active:
		if _has_candidate("moveFinish"):
			_send_step("moveFinish")
		else:
			last_status = "移动中：引擎当前没有 moveFinish 候选"
			_refresh_panel()
		return
	var ent_id := ""
	var sh := _stack_hit_at(hex, world)
	if str(sh.get("kind", "")) == "slot":
		ent_id = _entity_id_from_slot(hex, int(sh["index"]))
	elif str(sh.get("kind", "")) == "extra":
		ent_id = str(sh.get("entity_id", ""))
	if ent_id == "":
		# 没点中具体算子就取该格栈顶
		var stack: Array = entities_by_hex.get(hex, [])
		if not stack.is_empty():
			var order := StackFan.fan_order(stack)
			if not order.is_empty():
				ent_id = str((stack[int(order[order.size() - 1])] as Dictionary).get("id", ""))
	if ent_id != "" and _has_candidate("unitOpen:" + ent_id):
		_select_at(hex, [ent_id], ent_id)
		_send_step("unitOpen:" + ent_id)
		return
	if ent_id != "" and _has_candidate("moveBegin:" + ent_id):
		_select_at(hex, [ent_id], ent_id)
		_send_step("moveBegin:" + ent_id)
		return
	last_status = "双击：这一格当前没有可打开的单位动作候选（%s）" % layout.label_of(hex)
	_refresh_panel()


## 悬停预演：只用引擎给的路径（move_paths）；移动没开或悬停格不在可达集里就清空
func _update_path_preview() -> void:
	path_preview.clear()
	if not move_active:
		return
	var steps = move_paths.get(hover, null)
	if steps is Array:
		path_preview = steps


func _unhandled_key_input(event: InputEvent) -> void:
	if not (event is InputEventKey) or not event.pressed or event.echo:
		return
	var key_event := event as InputEventKey
	var code := key_event.keycode
	# 输入类控件聚焦放行；按钮聚焦时回车/空格归按钮自己
	var focus := get_viewport().gui_get_focus_owner()
	if focus is LineEdit or focus is TextEdit:
		return
	if focus is BaseButton and (code == KEY_ENTER or code == KEY_KP_ENTER or code == KEY_SPACE):
		return
	if question_modal != null and question_modal.visible:
		last_status = "待回答：请先在问题面板中选择答案（不能关闭或跳过）"
		_refresh_panel()
		return
	var ctrl := key_event.ctrl_pressed or key_event.meta_pressed
	if ctrl:
		if code == KEY_S:
			last_status = "Ctrl+S：桥接端当前只有内存存档点（右栏「存档点 / 回退」），文件存档读档尚未接入"
			_refresh_panel()
		return
	if key_event.alt_pressed:
		return
	match code:
		KEY_R:
			if bridge != null:
				bridge.request({"type": "observe"})
		KEY_1, KEY_M:
			last_status = "工具：移动（点己方算子或整堆开始移动）"
			_refresh_panel()
		KEY_2, KEY_B, KEY_F:
			last_status = "工具：战斗 / 炮击（点红圈 / 琥珀圈目标格）"
			_refresh_panel()
		KEY_S:
			_hotkey_toggle_stack()
		KEY_ENTER, KEY_KP_ENTER:
			_hotkey_enter()
		KEY_U, KEY_BACKSPACE:
			_hotkey_undo()
		KEY_ESCAPE:
			_hotkey_escape()
		KEY_T:
			last_status = "T（交给对手 / 热座切方）：桥接端没有切行动方候选，当前不可用"
			_refresh_panel()
		KEY_PLUS, KEY_EQUAL, KEY_KP_ADD:
			zoom_at(cam.position, 1.12)
		KEY_MINUS, KEY_UNDERSCORE, KEY_KP_SUBTRACT:
			zoom_at(cam.position, 1.0 / 1.12)
		KEY_0, KEY_KP_0:
			fit_board()
		KEY_H:
			_toggle_panel_by_hotkey()
		KEY_SLASH:
			if key_event.shift_pressed:
				_toggle_hotkey_help()
		_:
			pass


func _toggle_hotkey_help() -> void:
	if hotkey_help == null:
		return
	hotkey_help.visible = not hotkey_help.visible


func _toggle_panel_by_hotkey() -> void:
	panel_hidden_by_hotkey = not panel_hidden_by_hotkey
	last_status = "侧栏已%s（H / 顶栏「侧栏」开合）" % ("收起" if panel_hidden_by_hotkey else "展开")
	_refresh_panel()


func _hotkey_toggle_stack() -> void:
	var hex := active_stack_hex if layout.has_hex(active_stack_hex) else selected
	if not layout.has_hex(hex):
		last_status = "S：先选中一格算子堆"
		_refresh_panel()
		return
	var ids: Array = []
	for e in entities_by_hex.get(hex, []):
		var kind := str((e as Dictionary).get("kind", ""))
		if kind == "dump" or kind == "base":
			continue
		ids.append(str((e as Dictionary).get("id", "")))
	if ids.is_empty():
		last_status = "S：这一格没有可成堆选择的算子"
		_refresh_panel()
		return
	var all_selected := true
	for id in ids:
		if not selection_ids.has(id):
			all_selected = false
			break
	if all_selected:
		var keep: Array = []
		if selected_entity != "" and ids.has(selected_entity):
			keep = [selected_entity]
		_select_at(hex, keep, selected_entity)
		last_status = "整堆选择已关"
	else:
		var primary := selected_entity if ids.has(selected_entity) else str(ids[ids.size() - 1])
		_select_at(hex, ids, primary)
		last_status = "整堆选择已开：%d 枚（桥接端 moveBegin 仍按单枚候选下发）" % ids.size()
	_refresh_panel()


func _hotkey_enter() -> void:
	if move_active:
		if _has_candidate("moveFinish"):
			_send_step("moveFinish")
		else:
			last_status = "移动中：引擎当前没有 moveFinish 候选"
			_refresh_panel()
		return
	# 有待决（会话 / 战斗 / 炮击 / 盘面提问）时不推进环节（Web H4 同口径）
	var awaiting_state: Dictionary = observation.get("state", {}) if observation.get("state", {}) is Dictionary else {}
	var awaiting_prompt = observation.get("awaitingPrompt", awaiting_state.get("awaitingPrompt", null))
	var awaiting_opts = observation.get("awaitingOptionIds", awaiting_state.get("awaitingOptionIds", []))
	var awaiting = (awaiting_prompt != null and str(awaiting_prompt) != "") or (awaiting_opts is Array and not (awaiting_opts as Array).is_empty())
	var over_state: Dictionary = awaiting_state.get("overstack", {}) if awaiting_state.get("overstack", {}) is Dictionary else {}
	var over_active := bool(over_state.get("active", false))
	var special_pending := bool(awaiting_state.get("specialPending", false))
	var intercept_pending := observation.get("airInterception", null) != null or awaiting_state.get("airInterception", null) != null
	var ended := bool(observation.get("terminated", false)) or bool(awaiting_state.get("terminated", false))
	if panel_kind != "" or not combat_step.is_empty() or not barrage_state.is_empty() or awaiting or over_active or special_pending or intercept_pending or ended:
		last_status = "当前有待决事项，Enter 不推进；先办完或按 Esc 退出"
		_refresh_panel()
		return
	if _has_candidate("advance"):
		_send_step("advance")
	else:
		last_status = "引擎当前没有 advance 候选（该段还有待处理的盘面动作）"
		_refresh_panel()


func _hotkey_undo() -> void:
	if _has_candidate("moveUndo"):
		_send_step("moveUndo")
	elif _has_candidate("moveCancel") and move_active:
		_send_step("moveCancel")
	else:
		last_status = "U / Backspace：当前没有可撤销的一步（引擎未给 moveUndo 候选）"
		_refresh_panel()


func _hotkey_escape() -> void:
	# 按 Web 口径逐层退：会话 → 摊位（分页/选择集） → 浮窗/菜单 → 整次移动（不是结束移动）
	if hotkey_help != null and hotkey_help.visible:
		hotkey_help.visible = false
		return
	if panel_kind != "" and not move_active:
		_on_session_close_requested()
		return
	if not move_active and (not selection_ids.is_empty() or not expanded_stack_pages.is_empty()):
		# 收起就地摊开的堆叠与选择集（保留当前格）
		selection_ids.clear()
		selected_entity = ""
		focus_entity = ""
		expanded_stack_pages.clear()
		_place_counters(observation.get("entities", []))
		last_status = "已收起摊开的堆叠与选择集（Esc）"
		_refresh_panel()
		_redraw_layers()
		return
	if observation.get("state", {}).get("contextMenu", null) is Dictionary:
		if _has_candidate("contextClose"):
			_send_step("contextClose")
		elif menu_popover != null:
			menu_popover.visible = false
		return
	if move_active:
		# Web：Esc = 取消整次移动（moveCancel），结束移动走 Enter / 双击移动中算子
		if _has_candidate("moveCancel"):
			_send_step("moveCancel")
		elif _has_candidate("moveFinish"):
			_send_step("moveFinish")
		else:
			last_status = "移动中：引擎当前没有 moveCancel / moveFinish 候选"
			_refresh_panel()
		return
	last_status = "Esc：没有可退的会话、摊开堆叠或移动"
	_refresh_panel()


func _has_candidate(candidate_key: String) -> bool:
	for candidate in candidates:
		if str(candidate.get("key", "")) == candidate_key:
			return true
	return false


## 右键（与左键分开）：web 的 `MapActionPopover` —— 在点击的那一枚算子上弹动作菜单。
## 训练态里"右键"只是客户端自己的输入语义，规则侧只看候选：这一格有哪一枚设施带
## `contextOpen:<稳定id>` 就下发哪一枚；被拒的原因照旧走状态行。
func _right_click_hex(hex: Vector2i, screen_pos: Vector2 = Vector2(-1, -1), categories_only: bool = false) -> void:
	if move_active:
		last_status = "移动中：先落步（或 Esc 取消这次移动）再右键"
		_refresh_panel()
		return
	# 小浮窗贴在鼠标/手指落点；自动化演示没传屏幕点时退回锚格中心
	var world := _screen_to_world(screen_pos) if screen_pos.x >= 0 else Vector2.INF
	menu_anchor_screen = screen_pos if screen_pos.x >= 0 else _world_to_screen(layout.hex_centers.get(hex, layout.center(hex.x, hex.y)))
	if not layout.has_hex(hex):
		return
	# 先试当前点中的那一枚（堆叠扇面），再回退整格顺序；每一枚都只走引擎的 contextOpen 候选
	var candidates_ids: Array = []
	if screen_pos.x >= 0:
		var sh := _stack_hit_at(hex, world)
		if str(sh.get("kind", "")) == "slot":
			var hit_id := _entity_id_from_slot(hex, int(sh["index"]))
			if hit_id != "":
				candidates_ids.append(hit_id)
		elif str(sh.get("kind", "")) == "extra":
			var hit_extra := str(sh.get("entity_id", ""))
			if hit_extra != "":
				candidates_ids.append(hit_extra)
	var stack: Array = entities_by_hex.get(hex, [])
	for entity in stack:
		var sid := str((entity as Dictionary).get("id", ""))
		if sid != "" and not candidates_ids.has(sid):
			candidates_ids.append(sid)
	for facility_id in candidates_ids:
		var menu_key := "contextOpen:" + str(facility_id)
		if not _has_candidate(menu_key):
			continue
		selected = hex
		selection_ids = [str(facility_id)]
		focus_entity = str(facility_id)
		selected_entity = str(facility_id)
		active_stack_hex = hex
		menu_touch_mode = categories_only
		menu_built_version = -1
		_build_hex_actions()
		_send_step(menu_key)
		_redraw_layers()
		return
	last_status = "右键：这一格没有可弹的动作菜单（%s）" % layout.label_of(hex)
	_refresh_panel()


## 地图点选的唯一下发入口（鼠标点击与自动化演示共用，避免两套逻辑走偏）
func _click_hex(hex: Vector2i) -> void:
	# 手工/演示入口（按格派发，不按扇面槽位命中；鼠标点击走 _handle_left_click）
	active_stack_hex = hex
	# 1) 移动中点到可达格 → moveClick
	if move_active and move_reachable.has(hex):
		selected = hex
		var sel_ids: Array = (observation.get("state", {}).get("move", {}) as Dictionary).get("selectedIds", [])
		if not sel_ids.is_empty():
			selected_entity = str(sel_ids[0])
		_send_step("moveClick:%d.%d" % [hex.x, hex.y])
		return
	# 2) 该格有"目标格型动作"（建造/爆破/炮击/战斗落点）→ 点格即下发
	#    多条时先下发第一条，其余仍在面板/候选里可选，避免"点了没反应"
	if hex_actions.has(hex):
		var badge_list: Array = hex_actions[hex]
		var badge_key := str((badge_list[0] as Dictionary).get("key", ""))
		selected = hex
		# 徽标格上若压着自己"有多种动作"的单位，顺手设成焦点：右栏仍能看到装载/铁路，不用取消选中
		focus_entity = _focus_unit_at(hex)
		selected_entity = focus_entity
		if badge_list.size() > 1:
			last_status = "该格有 %d 个目标格动作，已下发第一条：%s" % [badge_list.size(), badge_key]
		_send_step(badge_key)
		return
	# 2) 点到能开拔的单位 → moveBegin（加油/MP/规则一律交引擎判定）
	#    同一格再点一次会换下一个单位：被 12.5a 拒过的先跳过，不用重复撞墙
	var stack: Array = entities_by_hex.get(hex, [])
	# 2.5-pre) 设施（SP / 运输点 / 编内卡车 / 延补队 / 空军基地 / 工事）：与 web 一致 ——
	#      **左键点这一枚设施**＝选中它并开它自己的动作会话（引擎候选 `unitOpen:<稳定id>`，
	#      web 的 `openUnitActionAt`）；**右键**才是动作菜单（`contextOpen` → `_right_click_hex`）。
	#      仅当这一格里没有任何能开拔的单位时才走这条路：混合堆叠仍按"点格先开拔"处理，
	#      与另一条候选（`facilityUnits` 清单）互不抢。
	if not move_active:
		var stack_has_move := false
		for entity in stack:
			if _has_candidate("moveBegin:" + str(entity.get("id", ""))):
				stack_has_move = true
				break
		if not stack_has_move:
			for entity in stack:
				var facility_id := str(entity.get("id", ""))
				var open_key := "unitOpen:" + facility_id
				if _has_candidate(open_key):
					selected = hex
					focus_entity = facility_id
					selected_entity = facility_id
					_build_hex_actions()
					_send_step(open_key)
					_redraw_layers()
					return
	# 例外：有"单位族动作"（铁路运输/装载/卸载…）的单位先只选中，不替你开拔。
	# 这类动作和常规移动是二选一，先开拔可能把选项吃掉；
	# 选中后右栏"单位动作"区第一项就是"常规移动"，代价只多一次点击
	if not move_active:
		for entity in stack:
			var multi_id := str(entity.get("id", ""))
			if _has_multi_action(multi_id):
				selected = hex
				focus_entity = multi_id
				selected_entity = multi_id
				_build_hex_actions()
				last_status = "%s 有多种动作（见右栏'单位动作'）：要走路点'常规移动'，其余（铁路/装载等）直接点对应条目" % str(entity.get("label", ""))
				_refresh_panel()
				_redraw_layers()
				return
	focus_entity = ""
	var tried_ids: Array = (observation.get("state", {}).get("move", {}) as Dictionary).get("triedUnits", [])
	for entity in stack:
		var entity_id := str(entity.get("id", ""))
		if rejected_units.has(entity_id):
			continue
		var begin_key := "moveBegin:" + entity_id
		if _has_candidate(begin_key):
			selected = hex
			selected_entity = entity_id
			_send_step(begin_key)
			_redraw_layers()
			return
	# 2.5) 设施见上面的 2.5-pre（同一格已有开拔候选时不来这里，避免抢走移动）
	# 没开拔候选但**有付油候选**：先把焦点落到这个单位，右栏就出「付油」
	# （付油是要花油料的决定，不替你扣；也不猜"没候选就是不能动"）
	for entity in stack:
		var fuel_id := str(entity.get("id", ""))
		if _has_candidate("fuelPay:" + fuel_id):
			selected = hex
			focus_entity = fuel_id
			selected_entity = fuel_id
			last_status = "%s 还没付油（4.5）：右栏「单位动作」里有「付油」，付完再点它开拔" % str(entity.get("label", ""))
			_build_hex_actions()
			_refresh_panel()
			_redraw_layers()
			return
	# 走到这里通常不是"没这个单位"，而是引擎本段已把它记入 triedUnits、候选里不再提供：
	# 这时如实说明，别让玩家以为点了没反应
	for entity in stack:
		if tried_ids.has(str(entity.get("id", ""))):
			last_status = "%s 在本段已尝试过开拔（引擎 triedUnits 记账），本段不再提供该候选；推进阶段或回退存档点后才会重新出现" % str(entity.get("label", ""))
			selected = hex
			_refresh_panel()
			_redraw_layers()
			return
	selected = hex
	_refresh_panel()
	_redraw_layers()


## 会话框的锚格：先取这次右键菜单的格（若开着），再取玩家点的格，最后取选中算子所在格
func _panel_anchor_hex() -> Vector2i:
	var menu_raw = observation.get("state", {}).get("contextMenu", null)
	if menu_raw is Dictionary:
		var mh: Dictionary = menu_raw.get("hex", {})
		if mh.has("col") and mh.has("row"):
			return Vector2i(int(mh["col"]), int(mh["row"]))
	if selected.x > -9000:
		return selected
	if selected_entity != "" and hex_by_entity.has(selected_entity):
		return hex_by_entity[selected_entity]
	return Vector2i(-9999, -9999)


## 世界坐标 → 屏幕坐标（Camera2D 默认 DRAG_CENTER：视口中心对准 `cam.position`）
func _world_to_screen(world: Vector2) -> Vector2:
	var view := get_viewport().get_visible_rect().size
	return (world - cam.position) * cam.zoom + view * 0.5


## 把会话框贴在锚格旁（web `MapPopover` 口径：优先放右侧，放不下翻到左侧，再整体钳进视口）
func _place_panel_near_hex(hex: Vector2i) -> void:
	if panel == null:
		return
	# Web `MapDock`：战斗窗默认贴左，其余默认右上；双击标题栏回到这个默认位
	if panel_kind == "combat":
		panel.position = _panel_home_position()
		return
	if hex.x < -9000:
		panel.position = _panel_home_position()
		return
	var view := get_viewport().get_visible_rect().size
	var anchor := _world_to_screen(layout.hex_centers.get(hex, layout.center(hex.x, hex.y)))
	var gap := 36.0
	var pos := Vector2(anchor.x + gap, anchor.y - panel.size.y * 0.30)
	if pos.x + panel.size.x > view.x - 8.0:
		pos.x = anchor.x - panel.size.x - gap
	pos.x = clampf(pos.x, 8.0, maxf(8.0, view.x - panel.size.x - 8.0))
	pos.y = clampf(pos.y, UI_BAR_HEIGHT + 8.0, maxf(UI_BAR_HEIGHT + 8.0, view.y - panel.size.y - 8.0))
	panel.position = pos


## 右栏原位（顶栏以下、贴右边）：视口变了也跟着走，不写死像素
func _panel_home_position() -> Vector2:
	var view := Vector2(1600, 900)
	if get_viewport() != null:
		view = get_viewport().get_visible_rect().size
	var w := panel.size.x if panel != null else 430.0
	# 战斗窗贴左（Web MapDock 默认），其余右上
	if panel_kind == "combat":
		return Vector2(12.0, UI_BAR_HEIGHT + 8.0)
	return Vector2(view.x - w - 8.0, UI_BAR_HEIGHT + 8.0)


## 会话框默认尺寸（web `WinShell` 三档：move=380 上限，战斗/轰炸/补给等=430，盒窗 720；高度按窗口可用高度）
func _default_panel_size(kind: String) -> Vector2:
	var width := 380.0 if kind == "move" else 430.0
	var view_h := 1080.0
	if get_viewport() != null:
		view_h = get_viewport().get_visible_rect().size.y
	return Vector2(width, minf(860.0, view_h - 20.0))


## 动作族名（候选 key 的第一段）：状态行只报族名，别再把人读不懂的长参数 key 糊上去
func _family_of(candidate_key: String) -> String:
	return candidate_key.split(":")[0]


func _send_step(candidate_key: String) -> void:
	bridge.request({"type": "step", "key": candidate_key})
	last_status = "下发 %s" % _family_of(candidate_key)
	_refresh_panel()


func _has_rail_action(entity_id: String) -> bool:
	for candidate in unit_actions.get(entity_id, []):
		var family := str((candidate as Dictionary).get("family", ""))
		if family == "railMove" or family == "railMoveSp":
			return true
	return false


## 该单位是否有"与常规移动互斥"的动作（铁路/装载/换模式），有就先只选中
## 注意：`unit_actions` 的键可能是运行中实体 id（`u-mwyknc4j-39`），而地图点下来的是稳定 id
## （`u:soviet:su-…:1`）——两套 id 不能混着查，所以查不到时按候选 key 里的稳定 id 再扫一遍
func _has_multi_action(entity_id: String) -> bool:
	for candidate in unit_actions.get(entity_id, []):
		if MULTI_ACTION_FAMILIES.has(str((candidate as Dictionary).get("family", ""))):
			return true
	for candidate in candidates:
		if not MULTI_ACTION_FAMILIES.has(str(candidate.get("family", ""))):
			continue
		if str(parse_key(str(candidate.get("key", "")))["stable"]) == entity_id:
			return true
	return false


## 该格上第一个"有互斥单位动作"的自己单位（用于把右栏单位动作区跟地图选中联动）
func _focus_unit_at(hex: Vector2i) -> String:
	for entity in entities_by_hex.get(hex, []):
		var entity_id := str(entity.get("id", ""))
		if _has_multi_action(entity_id):
			return entity_id
	return ""


func zoom_at(anchor: Vector2, factor: float) -> void:
	var old_zoom := cam.zoom.x
	var new_zoom := clampf(old_zoom * factor, 0.04, 8.0)
	cam.zoom = Vector2(new_zoom, new_zoom)
	cam.position = anchor - (anchor - cam.position) * (old_zoom / new_zoom)
	_redraw_layers()


## 单枚算子的信息卡：字段逐项对应 web「选中算子」卡，来源全部写在这里，不推断
##   名字 @ 格      ← entities[].label / entities[].hex
##   A/AR/MA·机动·RE·燃料 ← entities[].attack/ar/ma/mobility/re/fuelled（引擎按朝向面给）
##   已耗 MP / MA·模式·步·移动结束 ← entities[].mpSpent/ma/mode/steps/movementEnded
func _unit_card_lines(entity: Dictionary) -> PackedStringArray:
	var out := PackedStringArray()
	var label := str(entity.get("label", ""))
	var kind := str(entity.get("kind", ""))
	var hex = entity.get("hex", null)
	var at := "?"
	if hex is Dictionary:
		at = "%d.%d" % [int(hex.get("col", 0)), int(hex.get("row", 0))]
	out.append("%s @ %s" % [label, at])
	if kind == "ground":
		var fuel := "已加注" if bool(entity.get("fuelled", false)) else "未加注"
		var mobility := str(entity.get("mobility", "?"))
		out.append("A%s AR%s MA%s · %s · %sRE · %s" % [
			_fmt_num(entity.get("attack", "?")), _fmt_num(entity.get("ar", "?")), _fmt_num(entity.get("ma", "?")),
			mobility, _fmt_num(entity.get("re", "?")), fuel,
		])
		var tail := "已耗 MP %s / MA %s（印值）· %s · 步 %s" % [
			_fmt_num(entity.get("mpSpent", "?")), _fmt_num(entity.get("ma", "?")),
			str(entity.get("mode", "")), _fmt_num(entity.get("steps", "?")),
		]
		if bool(entity.get("movementEnded", false)):
			tail += " · 本轮移动已结束（4.5a-A/6.1c/6.2b）"
		out.append(tail)
	elif kind == "air":
		out.append("步 %s · %s" % [_fmt_num(entity.get("steps", "?")), str(entity.get("airStatus", ""))])
	else:
		out.append("%s · %s" % [kind, "SP %s" % _fmt_num(entity.get("sp", "?")) if kind == "dump" else "等级 %s" % _fmt_num(entity.get("level", "?"))])
	return out


## 堆叠里非选中单位的压缩行：只留能一眼区分的三项，不重复整张卡
func _unit_brief_line(entity: Dictionary) -> String:
	var kind := str(entity.get("kind", ""))
	if kind == "ground":
		return "%s · A%s AR%s MA%s · %s · %sRE · %s" % [
			str(entity.get("label", "")), _fmt_num(entity.get("attack", "?")), _fmt_num(entity.get("ar", "?")),
			_fmt_num(entity.get("ma", "?")), str(entity.get("mobility", "?")), _fmt_num(entity.get("re", "?")),
			str(entity.get("mode", "")),
		]
	return "%s · %s" % [str(entity.get("label", "")), kind]


## 印值是整数就不要显示成 8.0（web 卡的 A4 AR5 MA8 口径）
func _fmt_num(value) -> String:
	if value is float or value is int:
		var f := float(value)
		if is_equal_approx(f, round(f)):
			return str(int(round(f)))
		return "%.1f" % f
	return str(value)


## 单位名解析：图上实体 → 稳定 id（u:side:library:n）按单位库补 → 都没有就原样报 id
## （战损掉的单位已经不在 entities 里，只能靠稳定 id 拆 side/library 再查单位库）
func _name_of_entity(entity_id: String) -> String:
	if labels_by_id.has(entity_id):
		return str(labels_by_id[entity_id])
	var parts := entity_id.split(":")
	if parts.size() >= 4 and parts[0] == "u":
		var by_lib := str(names_by_library.get("%s|%s" % [parts[1], parts[2]], ""))
		if by_lib != "":
			return by_lib
		return str(parts[2])
	return entity_id


## 按稳定 id / 运行时 id 找当前盘面实体（损失分配里的 id 两种都可能是）
func _find_entity_any(entity_id: String) -> Dictionary:
	var ids: Array = [entity_id]
	if entity_by_stable.has(entity_id):
		ids.append(str(entity_by_stable[entity_id]))
	for uid in ids:
		if not hex_by_entity.has(uid):
			continue
		for entity in entities_by_hex.get(hex_by_entity[uid], []):
			if entity is Dictionary and str((entity as Dictionary).get("id", "")) == str(uid):
				return entity
	return {}


## 战斗损失阵列的 step 血条文本：●当前步 ○剩余印刷步；本次分配损失另写「−N」
func _step_pips_for(entity_id: String, allocated_loss: int = 0) -> String:
	var entity := _find_entity_any(entity_id)
	if entity.is_empty():
		return ""
	var side := str(entity.get("side", ""))
	var lib := str(entity.get("libraryId", ""))
	var printed := int(printed_steps_by_key.get("%s|%s" % [side, lib], 0))
	if printed <= 0:
		return ""
	var cur := clampi(int(entity.get("steps", 0)), 0, printed)
	var empty := printed - cur
	var pips := "●".repeat(cur) + "○".repeat(empty)
	var tail := " −%d" % allocated_loss if allocated_loss > 0 else ""
	return "[%s]%s" % [pips, tail]


## 战斗 / 炮击步骤的中文名（只做显示，步骤顺序由引擎的 state.step 说话）
const COMBAT_STEP_LABELS := {
	"combatSupply": "战斗补给（9.5b）",
	"declareAr": "宣布行动值（9.6）",
	"declareTerrain": "宣布地形（9.9）",
	"surprise": "突袭判定（8.x）",
	"battleDice": "掷骰（9.11）",
	"losses": "损失（9.12）",
	"options": "选项（9.10a）",
	"retreat": "撤退 / 推进（9.12b）",
	"advance": "推进（9.12b）",
	"done": "已结算",
}
const BARRAGE_STEP_LABELS := {
	"supply": "补给来源（10.1b）",
	"shifts": "横移（10.1c）",
	"dice": "掷骰（10.2）",
	"outcome": "结果（10.0a）",
	"done": "已结算（可收工）",
}


## 右栏"会话状态"里战斗/炮击那几行：字段全部来自引擎投影，缺字段就不写那一行
func _session_detail() -> String:
	var out := PackedStringArray()
	if combat_step != "":
		# 步骤的中文名与其"要办什么"已由引擎 `state.panel` 给（复用 web 文案）；
		# 这里只补面板没涵盖的事实：防御格 / 需求点数 / 补给确认 / 已宣布的行动值单位。
		var head := "⚔ 战斗"
		if combat_defender_hex != Vector2i(-9999, -9999):
			head += " · 防御格 %s" % layout.label_of(combat_defender_hex)
		if combat_finished:
			head += "（已结算，可继续选下一格或推进阶段）"
		if panel_step.is_empty():
			head += " · %s" % str(COMBAT_STEP_LABELS.get(combat_step, combat_step))
		out.append(head)
		if not combat_requirement.is_empty():
			var req_side := str(combat_requirement.get("side", ""))
			var req_line := "   需求：%s · 损失 %s 步 / 选项 %s" % [
				"守方" if req_side == "defender" else "攻方",
				_fmt_num(combat_requirement.get("losses", "?")), _fmt_num(combat_requirement.get("options", "?")),
			]
			if combat_option_capacity > 0:
				req_line += " · 选项容量 %d" % combat_option_capacity
			out.append(req_line)
		if not combat_retreat_plans.is_empty():
			var rbits := PackedStringArray()
			for row2 in combat_retreat_plans:
				var uid2 := str((row2 as Dictionary).get("unitId", ""))
				var chosen2 = (row2 as Dictionary).get("chosen", null)
				var state_txt := "已选" if chosen2 != null else "待选"
				var extra_txt := ""
				if int((row2 as Dictionary).get("forced", 0)) > 0:
					extra_txt = "（强制摧毁 %d 条）" % int((row2 as Dictionary).get("forced", 0))
				rbits.append("%s %s：可撤 %d 格%s" % [
					_name_of_entity(uid2), state_txt, int((row2 as Dictionary).get("dest_count", 0)), extra_txt])
			out.append("   撤退计划（9.12）：%s" % "；".join(rbits))
		if not loss_plan_canonical.is_empty():
			# 9.11c 规范分配：由 store 的 allocateBattleLosses 唯一确定，这里只翻译名字（不重算分配）
			var bits := PackedStringArray()
			for item in loss_plan_canonical:
				var loss_uid := str(item.get("unitId", ""))
				var loss_n := int(item.get("steps", 0))
				var pips := _step_pips_for(loss_uid)
				var bit := "%s −%d" % [_name_of_entity(loss_uid), loss_n]
				if pips != "":
					bit = "%s %s" % [bit, pips]
				bits.append(bit)
			out.append("   规范分配（9.11c）：%s" % "、".join(bits))
			if loss_plan_ignored > 0:
				out.append("   超出可承受军力：忽略 %d 点（9.11b）" % loss_plan_ignored)
		if extra_loss_points > 0 and not extra_loss_labels.is_empty():
			# 9.12e：承受者是 store 预演给的候选，未选时它自己退到第一枚 ⇒ 这里照它说的显示
			var taker_name2 := str(extra_loss_labels.get(extra_loss_selected, "（未定）"))
			var taker_pips := _step_pips_for(extra_loss_selected) if extra_loss_selected != "" else ""
			out.append("   额外 %d 点损失：由 %s%s 承受（可改派 %d 枚，9.12e）" % [
				extra_loss_points, taker_name2, (" " + taker_pips) if taker_pips != "" else "", extra_loss_labels.size()])
			if not loss_swap_labels.is_empty():
				out.append("   可改派：%s（9.11a 拥有人选择）" % "、".join(PackedStringArray(loss_swap_labels.values())))
		if combat_step == "combatSupply":
			out.append("   补给确认：攻方 %s · 守方 %s" % [
				"已确认" if bool(combat_supply["attacker"]) else "未确认",
				"已确认" if bool(combat_supply["defender"]) else "未确认"])
		else:
			# 9.5b 的这一步过了就进 declareAr：再显示两侧"未确认"会误导（那些标记只对补助步有意义）
			# 进一步：这条提示只在面板没拿到引擎步骤文字时补，避免和 `state.panel` 的 "why" 说两遍
			if panel_step.is_empty():
				out.append("   战斗补给：已过 9.5b 补给步（当前 %s）" % str(COMBAT_STEP_LABELS.get(combat_step, combat_step)))
		if combat_declared_ar != "":
			out.append("   攻方行动值单位：%s（9.6 守方后宣布）" % _name_of_entity(combat_declared_ar))
	if not barrage_state.is_empty():
		var bstep := str(barrage_state.get("step", ""))
		var line := "💣 炮击"
		if panel_step.is_empty():
			line += "：%s" % str(BARRAGE_STEP_LABELS.get(bstep, bstep))
		if barrage_target != Vector2i(-9999, -9999):
			line += " · 目标 %s" % layout.label_of(barrage_target)
		line += " · 成本 %sT · 参炸 %d 门" % [_fmt_num(barrage_cost_t), barrage_units.size()]
		out.append(line)
	elif not barrage_entry.is_empty():
		out.append("💣 炮击：可起炮击的目标 %d 格（琥珀圈＝引擎判过 10.0e/10.1b；点格选目标 → 选炮 → 开炮）" % barrage_entry.size())
	# G-5：补给阶段只读进度条（12.x）——字段全部来自 observation.state.supply，不做规则判断
	if str(observation.get("phase", "")) == "supply":
		var sup: Dictionary = observation.get("state", {}).get("supply", {})
		var bits2 := PackedStringArray()
		bits2.append("计划 %s" % ("已加载" if bool(sup.get("planLoaded", false)) else "未加载"))
		bits2.append("回收 %s" % ("已结算" if bool(sup.get("recoverySettled", false)) else "未结算"))
		bits2.append("喂送 %s" % ("已结算" if bool(sup.get("feedingSettled", false)) else "未结算"))
		var duties: Array = sup.get("duties", []) if sup.get("duties", []) is Array else []
		if not duties.is_empty():
			bits2.append("超限检定 %d 项" % duties.size())
		out.append("📦 补给阶段：%s" % " · ".join(bits2))
	return "\n".join(out)


func _refresh_panel() -> void:
	var lines := PackedStringArray()
	var title := "未选择格"
	if layout.has_hex(selected):
		var stack: Array = entities_by_hex.get(selected, [])
		title = "格 %s · %d 枚" % [layout.label_of(selected), stack.size()]
		# 选中单位出整张卡（web「选中算子」卡），同格其它单位只给压缩行
		var picked: Dictionary = {}
		for entity in stack:
			if str(entity.get("id", "")) == selected_entity:
				picked = entity
		if not picked.is_empty():
			lines.append_array(_unit_card_lines(picked))
		for entity in stack:
			if str(entity.get("id", "")) == selected_entity:
				continue
			lines.append(_unit_brief_line(entity))
	if panel != null:
		var status := last_status
		# 会话开着时，标题就是 web 的会话标题（`mapView.session.title`），不再用"格 x.y · n 枚"顶上
		if panel_title != "":
			title = panel_title
		# advance 已提升为阶段条主按钮，面板里一律不再重复列一条；
		# 付油（fuelPay）/ 开拔（moveBegin）是「选中算子才有的动作」（web 同口径：点算子出卡），
		# 全局列表里刷 50～90 条会把战斗/炮击条目埋掉；
		# combatSelect / barrageTarget 是「目标格」，地图上已有红圈/琥珀圈且点格即下发，也不再堆列表。
		var menu_open := observation.get("state", {}).get("contextMenu", null) is Dictionary
		var active_barrage_step := str(barrage_state.get("step", ""))
		var shown := candidates.filter(func(c: Dictionary) -> bool:
			var key := str(c.get("key", ""))
			var family := str(c.get("family", ""))
			# 菜单开着时（web 的 `MapActionPopover`）：菜单项**只**出现在贴点击处的小浮窗里，
			# 右栏这块大面板整块收起来 —— 小的才不挡屏幕，两套通道也就不会混
			if menu_open:
				return false
			# 炮击开盘后候选表仍保留其它步的旧候选（点了会被拒）：面板只列当前步真正可办的事
			if active_barrage_step != "":
				if family == "barrageBegin" or family == "barrageToggleUnit":
					return false
				if family == "barrageSupply" and active_barrage_step != "supply":
					return false
				if family == "barrageOutcome" and active_barrage_step != "outcome":
					return false
				if family == "barrageShifts" and active_barrage_step != "shifts":
					return false
				if family == "barrageDice" and active_barrage_step != "dice":
					return false
			return (
				key != "advance"
				and family != "fuelPay"
				and family != "moveBegin"
				and family != "combatSelect"
				and family != "barrageTarget"
				# 待答由 QuestionModal 承担；候选表不再重复摆作答按钮
				and family != "answer"
				# 超堆叠由顶部提示条提供唯一「摧毁超堆叠单位」按钮
				and family != "overstackDestroy"
				# F 阶段：设施入口照 web —— 是**点地图上的算子**（左键点它才开会话/菜单），
				# 列表里不摆 20 条"点选 XXX"，否则真正要办的事会被埋掉
				and family != "contextOpen"
				and family != "unitOpen"
			))
		if move_active:
			# 移动中的每个可达格都已变成 moveClick 候选，地图上直接点绿格更顺手，
			# 面板里就不再堆 20 个"moveClick"，只保留收尾动作
			status += "  ⟂ 移动中：可达 %d 格（圈内数字＝累计 MP，6.1a），点范围内的格逐格移动、「结束移动」收工" % move_reachable.size()
			shown = shown.filter(func(c: Dictionary) -> bool:
				var family := str(c.get("family", ""))
				# moveFinish 已在上方作为主按钮（web 也是按钮不是条目）；回退两族留在列表里
				return family != "moveClick" and family != "moveBegin" and family != "moveFinish")
		if hex_actions.has(selected):
			var kinds := PackedStringArray()
			for badge in hex_actions[selected]:
				kinds.append(str((badge as Dictionary).get("family", "")))
			status += "  ⟂ 该格有动作：%s（点该格即下发）" % ", ".join(kinds)
		# 地图上的目标圈数量：红圈＝9.1b 可打防御格（只在 combat.combat 段有效），琥珀圈＝10.0 可起炮击格
		if str(observation.get("segment", "")) == "combat.combat" and not combat_adjacent.is_empty():
			status += "  ⟂ 红圈＝可打防御格 %d 格（点格→选防御格→宣布进攻）" % combat_adjacent.size()
		if not barrage_entry.is_empty():
			status += "  ⟂ 琥珀圈＝可起炮击格 %d 格（点格→选炮→开炮）" % barrage_entry.size()
		# 有"单位族动作"的单位要点该单位才看得到清单，这里先报个数量，别让人以为没有
		if focus_entity == "" and not move_active:
			var on_map_units := 0
			for unit_id in unit_actions:
				if hex_by_entity.has(str(unit_id)) and _has_multi_action(str(unit_id)):
					on_map_units += 1
			if on_map_units > 0:
				status += "  ⟂ 另有 %d 个单位动作不同（铁路/装载，点该单位查看）" % on_map_units
		panel.set_labels(labels_by_id)
		panel.set_ar_labels(ar_labels)
		panel.set_loss_labels(loss_swap_labels)
		panel.set_extra_loss_labels(extra_loss_labels)
		panel.set_context_menu_labels(context_menu_labels, context_menu_target)
		panel.set_names(names_by_library)
		# 标题旁角标：优先 web 的规则号（`session.rule`）；没有会话就退回"阶段 / 环节"，只作只读指示
		var meta := panel_rule
		if meta == "":
			meta = "%s / %s" % [str(observation.get("phase", "")), str(observation.get("segment", ""))]
		elif panel_steps_count > 1 and panel_step_index >= 0:
			meta += " · %d/%d" % [panel_step_index + 1, panel_steps_count]
		panel.set_session_meta(meta)
		panel.set_move_state(move_active, _has_candidate("moveFinish"))
		panel.set_engine_step(panel_kind, panel_step, panel_steps, panel_step_index)
		panel.set_close_policy(panel_close_policy, panel_close_reason)
		_set_focus_actions()
		var detail := _session_detail()
		if detail != "":
			status += "\n" + detail
		panel.refresh(title, lines, shown, status)
		# 右键菜单开着 ⇒ 右栏整块收起，只留贴点击处的小浮窗（web 的 `MapActionPopover`）；H 也可手动收起
		panel.visible = not menu_open and not panel_hidden_by_hotkey
		_sync_menu_popover(menu_open)
	_refresh_stack_tray()
	_refresh_question_modal()
	_refresh_overstack_banner()
	_refresh_termination_banner()
	if phase_bar != null:
		phase_bar.sync(observation, candidates, last_status)


## 待答模态同步：只读观察里的 awaitingPrompt / awaitingOptionIds 与 answer 候选，不自己造答案
func _refresh_question_modal() -> void:
	if question_modal == null or question_body == null:
		return
	var st: Dictionary = observation.get("state", {})
	var prompt := str(st.get("awaitingPrompt", observation.get("awaitingPrompt", "")))
	var opt_ids: Array = st.get("awaitingOptionIds", observation.get("awaitingOptionIds", []))
	var responder := str(st.get("awaitingResponder", observation.get("awaitingResponder", "")))
	var answer_cands: Array = []
	for candidate in candidates:
		if str(candidate.get("family", "")) == "answer":
			answer_cands.append(candidate)
	var visible_now := prompt != "" or not opt_ids.is_empty() or not answer_cands.is_empty()
	question_modal.visible = visible_now
	if not visible_now:
		return
	var who := ""
	if responder == "axis":
		who = "轴心国"
	elif responder == "soviet":
		who = "苏联"
	question_title.text = ("%s应答\n%s" % [who, prompt if prompt != "" else "（引擎未给题面）"])
	var titles: Array = []
	for opt in opt_ids:
		titles.append(str(opt))
	var sig := "%s|%s|%s" % [prompt, responder, "|".join(titles)]
	for candidate in answer_cands:
		sig += "|" + str(candidate.get("key", ""))
	if sig == question_sig and question_body.get_child_count() > 0:
		return
	question_sig = sig
	for child in question_body.get_children():
		question_body.remove_child(child)
		child.queue_free()
	if answer_cands.is_empty():
		var none := Label.new()
		none.text = "当前引擎候选里没有作答选项；若一直停在本面板，请检查桥接端投影。"
		none.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		none.add_theme_font_size_override("font_size", Palette.FS_XS)
		none.add_theme_color_override("font_color", Palette.BLOCKED)
		question_body.add_child(none)
		return
	for candidate in answer_cands:
		var key := str(candidate.get("key", ""))
		var action: Dictionary = candidate.get("action", {})
		var option_id := str(action.get("optionId", ""))
		if option_id == "" and key.begins_with("answer:"):
			option_id = key.substr(7)
		var label := "作答 · %s" % (option_id if option_id != "" else "确认")
		var btn := Button.new()
		btn.text = label
		btn.custom_minimum_size = Vector2(0, 36)
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		btn.pressed.connect(_on_candidate_chosen.bind(key))
		question_body.add_child(btn)


## 小浮窗与引擎菜单同步：开着就按 `state.contextMenu` 重建并贴在点击处，关了就藏起来
func _sync_menu_popover(menu_open: bool) -> void:
	if menu_popover == null:
		return
	if not menu_open:
		menu_popover.visible = false
		menu_built_version = -1
		if menu_was_open:
			menu_touch_mode = false
		menu_was_open = false
		return
	menu_was_open = true
	var menu_block: Dictionary = observation.get("state", {}).get("contextMenu", {})
	var items: Array = menu_block.get("items", []) as Array
	if menu_built_version != obs_version or not menu_popover.visible:
		menu_popover.show_menu(str(menu_block.get("targetLabel", "")), items, menu_touch_mode)
		menu_built_version = obs_version
	menu_popover.place_at(menu_anchor_screen, UI_BAR_HEIGHT, 32.0)


## 推进阶段：只在候选里真的存在 advance 时才下发（按钮禁用已挡住误点）
## 右栏"单位动作"区：只列 unit_actions 里的候选（全是真候选，点一下就是 step）
## 选中单位时先给"常规移动"入口，再列铁路/装载等；没有焦点单位就只列挂不到图上的那批
func _set_focus_actions() -> void:
	if panel == null:
		return
	var head := ""
	var entries: Array = []
	if focus_entity != "" and unit_actions.has(focus_entity):
		head = "单位动作 · %s" % str(labels_by_id.get(focus_entity, focus_entity))
		var begin_key := "moveBegin:" + focus_entity
		if _has_candidate(begin_key):
			entries.append({"key": begin_key, "text": "常规移动（逐格，点绿格走）"})
		for candidate in unit_actions[focus_entity]:
			entries.append({"key": str((candidate as Dictionary).get("key", "")), "text": unit_action_text(candidate)})
	else:
		# 没有选中单位时，把"有动作但不在图上"的单位（铁路入场编队、仓库里的运输点）也列出来，
		# 否则这些候选只能在下方的原始候选列表里靠 key 认
		for unit_id in unit_actions:
			if hex_by_entity.has(str(unit_id)):
				continue
			for candidate3 in unit_actions[unit_id]:
				entries.append({"key": str((candidate3 as Dictionary).get("key", "")), "text": unit_action_text(candidate3)})
		for candidate2 in loose_unit_actions:
			entries.append({"key": str((candidate2 as Dictionary).get("key", "")), "text": unit_action_text(candidate2)})
		if not entries.is_empty():
			head = "单位动作（单位不在图上：铁路入场/仓库/运输点）"
	if entries.size() > 8:
		head += "（共 %d 条，此处列前 8 条）" % entries.size()
		entries = entries.slice(0, 8)
	panel.set_unit_actions(head, entries)


func _on_advance_pressed() -> void:
	if _has_candidate("advance"):
		_send_step("advance")
	else:
		last_status = "引擎当前没有 advance 候选（该段还有待处理的盘面动作）"
		_refresh_panel()


func _on_candidate_chosen(candidate_key: String) -> void:
	if bridge == null:
		return
	bridge.request({"type": "step", "key": candidate_key})
	last_status = "已下发：%s" % candidate_key
	_refresh_panel()


func _on_checkpoint_requested() -> void:
	if bridge == null:
		return
	bridge.request({"type": "checkpoint"})
	last_status = "已写入存档点（引擎内存态）"


## 收工按钮：只在候选里真有 moveFinish 时才下发（没有就如实说，不硬发 key）
## 会话框右上角 ✕：不是"取消动作"，只是收起这次选中（web 的 cancelSession 在没有对应候选时不假装取消）
func _on_session_close_requested() -> void:
	# refused：域已提交/待结算，web 约定是**不给关闭路径**（连 Esc 也吞），只报原因
	if panel_close_policy == "refused":
		last_status = "暂不可关闭" if panel_close_reason == "" else "暂不可关闭：%s" % panel_close_reason
		_refresh_panel()
		return
	selected = Vector2i(-9999, -9999)
	selected_entity = ""
	focus_entity = ""
	last_status = "已关闭会话框（只清空选中，不撤回已下发的动作）"
	_build_hex_actions()
	_refresh_panel()
	_redraw_layers()


func _on_move_finish_requested() -> void:
	if _has_candidate("moveFinish"):
		_send_step("moveFinish")
	else:
		last_status = "引擎当前没有 moveFinish 候选（这一段移动已经结束或还没开始）"
		_refresh_panel()


func _on_restore_requested() -> void:
	if bridge == null:
		return
	bridge.request({"type": "restore"})
	last_status = "已回退到最近存档点"


func _reject_anchor_of(action_key: String) -> Vector2i:
	var family := _family_of(action_key)
	if family == "moveClick" or family == "barrageTarget":
		var tail := action_key.substr(family.length() + 1)
		var bits := tail.split(".")
		if bits.size() >= 2 and bits[0].is_valid_int() and bits[1].is_valid_int():
			return Vector2i(int(bits[0]), int(bits[1]))
		return selected
	var suffix := action_key.substr(family.length() + 1) if action_key.contains(":") else ""
	if suffix != "" and hex_by_entity.has(suffix):
		return hex_by_entity[suffix]
	# 已知稳定 id（u:...）转运行时实体
	if entity_by_stable.has(suffix) and hex_by_entity.has(str(entity_by_stable[suffix])):
		return hex_by_entity[str(entity_by_stable[suffix])]
	if layout.has_hex(selected):
		return selected
	return Vector2i(-9999, -9999)


func _on_step_result(info: Dictionary, action_key: String) -> void:
	var ok := bool(info.get("ok", true))
	var rule = info.get("rule", null)
	var reason = info.get("reason", null)
	# 被拒的 moveBegin 记下来，同格再点就换下一个单位（提示原文照旧透传）
	if not ok and action_key.begins_with("moveBegin:"):
		var rejected_id := action_key.substr("moveBegin:".length())
		if not rejected_units.has(rejected_id):
			rejected_units.append(rejected_id)
	if ok and action_key.begins_with("moveBegin:"):
		# 从"单位动作"区点的常规移动，开拔成功后焦点单位交回地图上的绿格流程
		focus_entity = ""
	if ok and (action_key == "moveFinish" or action_key == "moveCancel"):
		# 一次移动收束/取消：清选择集、堆叠翻页记忆与当前堆叠条锚点（Web 同口径）
		selection_ids.clear()
		selected_entity = ""
		active_stack_hex = Vector2i(-9999, -9999)
		expanded_stack_pages.clear()
		pending_drop_hex = Vector2i(-9999, -9999)
	# 但"未加油不能动"是会被加油解开的：燃料/补给一有结果就清空这份记忆，
	# 否则加完油的单位会被永久跳过（这是真实可复现的死锁）
	if ok and (action_key.begins_with("fuelPay:") or action_key.begins_with("supply")):
		rejected_units.clear()
	# 开拔被拒（最常见：未付油）时把焦点落在这个单位上，右栏"单位动作"区就会出「付油」，
	# 不至于让玩家只能看着候选列表里的 fuelPay 一堆 key 猜
	if not ok and action_key.begins_with("moveBegin:"):
		var unit_id := action_key.substr("moveBegin:".length())
		if unit_actions.has(unit_id):
			focus_entity = unit_id
	last_status = "上一步 %s · %s%s" % [
		# 只报动作族：带参 key（combatSupply:advance:d:axis:ground:5.27:1:…）在状态行里没法读
		_family_of(action_key if action_key != "" else str(info.get("executedKey", ""))),
		"OK" if ok else "被拒",
		("" if rule == null else " · 规则 %s" % str(rule)),
	]
	if reason != null and str(reason) != "":
		last_status += " · %s" % str(reason)
	if ok:
		_clear_reject()
	else:
		var failed_key := action_key if action_key != "" else str(info.get("executedKey", ""))
		var anchor := _reject_anchor_of(failed_key)
		var obj_text := layout.label_of(anchor) if layout.has_hex(anchor) else "当前动作"
		var suffix := failed_key.substr(_family_of(failed_key).length() + 1) if failed_key.contains(":") else ""
		if suffix != "" and hex_by_entity.has(suffix):
			obj_text = "%s @ %s" % [str(labels_by_id.get(suffix, suffix)), layout.label_of(anchor)]
		elif panel_title != "":
			obj_text = panel_title
		var why := str(reason) if reason != null and str(reason) != "" else "当前不可执行"
		var clause := "" if rule == null or str(rule) == "" else "（%s）" % str(rule)
		_show_reject("%s 不可选：%s%s" % [obj_text, why, clause], anchor)
	_refresh_panel()


func _capture() -> void:
	var waited := 0
	while not obs_ready and waited < 4000:
		await get_tree().process_frame
		waited += 1
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)

	fit_board()
	await _settle()
	_save(dir.path_join("11_bridge_board_full.png"))

	cam.zoom = Vector2(1.0, 1.0)
	cam.position = layout.center(34, 17)
	selected = Vector2i(34, 17)
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("12_bridge_smolensk.png"))

	cam.zoom = Vector2(1.7, 1.7)
	cam.position = layout.center(34, 17)
	_redraw_layers()
	await _settle()
	_save(dir.path_join("14_bridge_stack_zoom.png"))

	# 真落子：下发 advance（候选里第一条），等引擎回新 observation 再截图
	cam.zoom = Vector2(1.0, 1.0)
	var version := obs_version
	bridge.request({"type": "step", "key": "advance"})
	var frames := 0
	while obs_version == version and frames < 2400:
		await get_tree().process_frame
		frames += 1
	cam.position = Vector2(cam.position.x, cam.position.y)
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("15_after_step_advance.png"))
	print("[MapView] step advance 后 phase=%s segment=%s 候选=%d" % [
		str(observation.get("phase", "?")), str(observation.get("segment", "")), candidates.size(),
	])

	cam.zoom = Vector2(0.72, 0.72)
	cam.position = layout.center(1, 1)
	selected = Vector2i(1, 1)
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("13_bridge_entry_a.png"))

	print("[MapView] 截图完成 · 棋子 %d 枚 · 缺图 %d" % [counter_count, missing_counters])
	get_tree().quit()


func _selftest() -> void:
	await _await_version(0, 4000)
	var phase_before := str(observation.get("phase", "?"))
	var seg_before := str(observation.get("segment", ""))
	bridge.request({"type": "checkpoint"})
	bridge.request({"type": "step", "key": "advance"})
	await _await_version(obs_version, 2400)
	var phase_after := str(observation.get("phase", "?"))
	bridge.request({"type": "restore"})
	await _await_version(obs_version, 1200)
	var phase_restored := str(observation.get("phase", "?"))
	var seg_restored := str(observation.get("segment", ""))
	print("[Selftest] 初始 %s / %s → step 后 %s → restore 后 %s / %s" % [
		phase_before, seg_before, phase_after, phase_restored, seg_restored,
	])
	print("[Selftest] 回退一致：%s" % str(phase_before == phase_restored and seg_before == seg_restored))
	get_tree().quit()


func _capture_move_demo() -> void:
	await _await_version(0, 5000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)

	# 推进到移动阶段：advance 走到 movement.movement
	for i in 6:
		if str(observation.get("phase", "")) == "movement":
			break
		var v := obs_version
		if i == 0 and phase_bar != null:
			phase_bar.advance_requested.emit()  # 第一次走"阶段条按钮"的同一条信号路径
		else:
			bridge.request({"type": "step", "key": "advance"})
		await _await_version(v, 2400)
	print("[Demo] 阶段 %s / %s · 候选 %d" % [
		str(observation.get("phase", "?")), str(observation.get("segment", "")), candidates.size(),
	])

	# 用真实的点选入口挑一个能开拔的单位：先点名 90 Arty，被拒就让同格再点一次换下一个
	var arty_id := "u:axis:ax-armor_pz-ge-10-pz-90-arty:1"
	var arty_hex := Vector2i(-9999, -9999)
	for key in entities_by_hex:
		for entity in entities_by_hex[key]:
			if str(entity.get("id", "")) == arty_id:
				arty_hex = key
	if layout.has_hex(arty_hex):
		for attempt in 4:
			var v0 := obs_version
			_click_hex(arty_hex)
			await _await_version(v0, 1200)
			if move_active:
				break
			print("[Demo] 第 %d 次点击被拒：%s" % [attempt + 1, last_status])
	print("[Demo] 选中 %s · 可达 %d 格" % [
		str(observation.get("state", {}).get("move", {}).get("selectedIds", [])),
		move_reachable.size(),
	])

	# 镜头对准被选中的单位
	var sel_ids: Array = observation.get("state", {}).get("move", {}).get("selectedIds", [])
	if not sel_ids.is_empty():
		var entity_id := str(sel_ids[0])
		for key in entities_by_hex:
			for entity in entities_by_hex[key]:
				if str(entity.get("id", "")) == entity_id:
					selected = key
	if selected == Vector2i(-9999, -9999) and not move_reachable.is_empty():
		selected = move_reachable[0]
	cam.zoom = Vector2(1.15, 1.15)
	if layout.has_hex(selected):
		cam.position = layout.hex_centers[selected]
	_redraw_layers()
	_refresh_panel()
	await _settle()
	_save(dir.path_join("21_move_reachable.png"))

	# 图例面板（默认收起，这里拉开拍一张当证据）
	if legend_panel != null:
		legend_panel.visible = true
		await _settle()
		_save(dir.path_join("24_legend.png"))
		legend_panel.visible = false

	# 悬停预演（引擎给的路径）：挑路径最长的一格悬停，拍一张
	if not move_paths.is_empty():
		var hover_target: Vector2i = move_reachable[0]
		var best_len := 0
		for h in move_paths:
			var steps: Array = move_paths[h]
			if steps.size() > best_len:
				best_len = steps.size()
				hover_target = h
		hover = hover_target
		_update_path_preview()
		_redraw_layers()
		await _settle()
		_save(dir.path_join("25_path_preview.png"))
		print("[Demo] 悬停预演：格 %s · 路径 %d 步（引擎 move.reachableHexes[].path）" % [
			layout.label_of(hover), path_preview.size(),
		])
		hover = Vector2i(-9999, -9999)
		_update_path_preview()
		_redraw_layers()

	# 逐格落点：每次点"离当前位置最近"的可达格 —— 验证引擎按路径扣 MP 后仍能给下一批可达格
	var seg := 0
	while seg < 2 and move_active and not move_reachable.is_empty():
		var current_point := cam.position
		if layout.has_hex(selected):
			current_point = layout.hex_centers[selected]
		var target: Vector2i = move_reachable[0]
		var best := INF
		for h in move_reachable:
			var d: float = (layout.hex_centers[h] - current_point).length()
			if d < best:
				best = d
				target = h
		var click_key := "moveClick:%d.%d" % [target.x, target.y]
		if not _has_candidate(click_key):
			print("[Demo] 候选里没有 %s，停止" % click_key)
			break
		var v1 := obs_version
		_click_hex(target)
		await _await_version(v1, 1500)
		seg += 1
		print("[Demo] 第 %d 格 moveClick %s → 剩余可达 %d 格" % [
			seg, click_key, move_reachable.size(),
		])
		# 镜头跟着走
		var mv_state: Dictionary = observation.get("state", {}).get("move", {})
		var still_ids: Array = mv_state.get("selectedIds", [])
		if not still_ids.is_empty():
			for key2 in entities_by_hex:
				for entity2 in entities_by_hex[key2]:
					if str(entity2.get("id", "")) == str(still_ids[0]):
						selected = key2
		if layout.has_hex(selected):
			cam.position = layout.hex_centers[selected]
		_redraw_layers()
		_refresh_panel()
		await _settle()
		_save(dir.path_join("22_after_move.png" if seg == 1 else "23_after_move_step2.png"))
	# 收尾：结束移动
	if _has_candidate("moveFinish"):
		var v2 := obs_version
		_send_step("moveFinish")
		await _await_version(v2, 1200)
		print("[Demo] moveFinish → 阶段 %s / %s · 候选 %d" % [
			str(observation.get("phase", "?")), str(observation.get("segment", "")), candidates.size(),
		])
	print("[Demo] 完成")
	get_tree().quit()


## 自检：验证"被拒记忆"不会在加油后变成死锁
## 步骤：点未加油单位（应被 12.5a 拒）→ 加油 → 同格再点（应真的开拔）
func _selftest_fuel() -> void:
	await _await_version(0, 5000)
	for i in 6:
		if str(observation.get("phase", "")) == "movement":
			break
		var v := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v, 2400)

	var unit_id := "u:axis:ax-armor_pz-ge-10-pz-10-mc:1"
	var unit_hex := Vector2i(-9999, -9999)
	for key in entities_by_hex:
		for entity in entities_by_hex[key]:
			if str(entity.get("id", "")) == unit_id:
				unit_hex = key
	print("[FuelTest] 阶段 %s · 目标 %s 在 %s" % [
		str(observation.get("phase", "?")), unit_id, str(unit_hex)])

	_click_hex(unit_hex)
	await _await_version(obs_version, 1200)
	print("[FuelTest] ① 首次点击 → move_active=%s · 记忆=%s · %s" % [
		str(move_active), str(rejected_units), last_status])

	# 同格再点一次会把记忆里的 10 MC 跳过，换 69 PG（也被拒）
	_click_hex(unit_hex)
	await _await_version(obs_version, 1200)
	print("[FuelTest] ② 再点（应跳过已拒单位）→ 记忆=%s · %s" % [str(rejected_units), last_status])

	var fuel_key := "fuelPay:" + unit_id
	var has_fuel := _has_candidate(fuel_key)
	print("[FuelTest] ③ 加油候选 %s 存在=%s" % [fuel_key, str(has_fuel)])
	if has_fuel:
		_send_step(fuel_key)
		await _await_version(obs_version, 1500)
		print("[FuelTest]    加油后 记忆=%s · %s" % [str(rejected_units), last_status])

	_click_hex(unit_hex)
	await _await_version(obs_version, 1500)
	print("[FuelTest] ④ 坏顺序（先点后被拒、再加油、再点）→ move_active=%s 可达=%d" % [str(move_active), move_reachable.size()])
	print("[FuelTest]    状态行：%s" % last_status)

	# ⑤ 正确顺序：先加油、再开拔（换一辆从没被点过的未加油单位）
	var st_move: Dictionary = observation.get("state", {}).get("move", {})
	var tried_ids: Array = st_move.get("triedUnits", [])
	var unfuelled: Array = (observation.get("state", {}).get("fuel", {}) as Dictionary).get("unfuelledUnitIds", [])
	var pick := ""
	for uid in unfuelled:
		if tried_ids.has(str(uid)):
			continue
		if _has_candidate("fuelPay:" + str(uid)) and _has_candidate("moveBegin:" + str(uid)):
			pick = str(uid)
			break
	print("[FuelTest] ⑤ 挑选未试过的未加油单位：%s" % (pick if pick != "" else "(无)"))
	var pick_hex := Vector2i(-9999, -9999)
	if pick != "":
		for key in entities_by_hex:
			for entity in entities_by_hex[key]:
				if str(entity.get("id", "")) == pick:
					pick_hex = key
		if _has_candidate("fuelPay:" + pick):
			_send_step("fuelPay:" + pick)
			await _await_version(obs_version, 1500)
			print("[FuelTest]    先加油 → %s" % last_status)
		if layout.has_hex(pick_hex):
			_click_hex(pick_hex)
			await _await_version(obs_version, 1500)
			print("[FuelTest]    再点该格 → move_active=%s 可达=%d · %s" % [
				str(move_active), move_reachable.size(), last_status])
	print("[FuelTest] 结论：坏顺序 %s；正确顺序 %s" % [
		"本段内救不回来（引擎 triedUnits 记账，如实提示已在 UI 显示）",
		"先加油再点即可开拔" if move_active else "仍不成 —— 需再查",
	])
	get_tree().quit()


## 整回合回归门禁：从 reset 起连续 advance 到回合翻面，逐段记录 phase/segment/候选数
## 产出 _captures/regress-turnN.json；同一 seed 两次输出必须逐字节一致（方案 B2 验收）
func _regress() -> void :
	await _await_version(0, 6000)
	var dir_base := ProjectSettings.globalize_path("res://docs/regress")
	DirAccess.make_dir_recursive_absolute(dir_base)

	var start_turn = observation.get("turn", null)
	var turn_text := str(start_turn)
	var rows: Array = []
	var guard := 0
	var stopped := ""
	while guard < 90:
		var v := obs_version
		if not _has_candidate("advance"):
			# 引擎没给 advance：本段还有盘面动作没处理，记下来就停，绝不硬推
			stopped = "no-advance"
			break
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v, 2600)
		if obs_version <= v:
			stopped = "timeout"
			break
		guard += 1
		rows.append({
			"i": rows.size(),
			"turn": str(observation.get("turn", "")),
			"phase": str(observation.get("phase", "")),
			"segment": str(observation.get("segment", "")),
			"side": str(observation.get("activeSide", "")),
			"candidates": candidates.size(),
			"entities": entities_by_hex.size(),
		})
		if str(observation.get("turn", "")) != turn_text:
			stopped = "turn-rolled"
			break

	var payload := {
		"scenario": str((bridge.config as Dictionary).get("scenario", "")) if bridge != null else "",
		"seed": int((bridge.config as Dictionary).get("seed", 0)) if bridge != null else 0,
		"start_turn": turn_text,
		"end_turn": str(observation.get("turn", "")),
		"advances": rows.size(),
		"stopped": stopped,
		"rows": rows,
	}
	var path := dir_base.path_join("regress-T%s.json" % turn_text.replace(".", "_"))
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify(payload, "  ", false))
	file.close()

	print("[Regress] T%s → T%s · %d 次 advance · 停止原因 %s" % [
		turn_text, str(observation.get("turn", "")), rows.size(), stopped])
	for row in rows:
		print("[Regress]   %2d  %-16s %-30s %-7s 候选 %d  占格 %d" % [
			int(row["i"]), str(row["phase"]), str(row["segment"]), str(row["side"]),
			int(row["candidates"]), int(row["entities"])])
	print("[Regress] 基准写入 %s" % path)
	get_tree().quit()


## B1 演示：目标格徽标 → 点格下发（建造标记、爆破补给堆），全程只用候选 key
func _capture_b1_demo() -> void:
	await _await_version(0, 6000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)
	for i in 6:
		if str(observation.get("phase", "")) == "movement":
			break
		var v := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v, 2400)

	print("[B1] 阶段 %s / %s · 目标格候选 %d 格" % [
		str(observation.get("phase", "")), str(observation.get("segment", "")), hex_actions.size()])
	for key in hex_actions:
		var names := PackedStringArray()
		for badge in hex_actions[key]:
			names.append(str((badge as Dictionary).get("key", "")))
		print("[B1]   格 %s → %s" % [layout.label_of(key), ", ".join(names)])

	# ① 建造标记（例：bridge @ 1.19）
	var build_hex := Vector2i(1, 19)
	if hex_actions.has(build_hex):
		cam.zoom = Vector2(1.5, 1.5)
		cam.position = layout.hex_centers[build_hex]
		selected = build_hex
		_redraw_layers()
		_refresh_panel()
		await _settle()
		_save(dir.path_join("31_b1_badge_build.png"))
		var v := obs_version
		_click_hex(build_hex)
		await _await_version(v, 1500)
		print("[B1] 点 1.19 建造 → %s" % last_status)

	# ② 爆破补给堆（dump 候选只给 dumpId，靠实体反查格子）
	var dump_hex := Vector2i(-9999, -9999)
	for key in hex_actions:
		for badge in hex_actions[key]:
			if str((badge as Dictionary).get("family", "")) == "dumpBlow":
				dump_hex = key
	if layout.has_hex(dump_hex):
		cam.zoom = Vector2(1.6, 1.6)
		cam.position = layout.hex_centers[dump_hex]
		selected = dump_hex
		_redraw_layers()
		_refresh_panel()
		await _settle()
		_save(dir.path_join("32_b1_badge_dump.png"))
		var v2 := obs_version
		_click_hex(dump_hex)
		await _await_version(v2, 1500)
		print("[B1] 点 %s 爆破 → %s" % [layout.label_of(dump_hex), last_status])
	print("[B1] 完成")
	get_tree().quit()


## B1 单位族演示：装载（运输点）与铁路运输（苏军），全程只用候选 key
func _capture_unit_demo() -> void:
	await _await_version(0, 6000)
	var dir := ProjectSettings.globalize_path("res://_captures")
	DirAccess.make_dir_recursive_absolute(dir)

	for i in 6:
		if str(observation.get("phase", "")) == "movement":
			break
		var v := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v, 2400)

	# ── ① 装载：轴心运输点候选 —— 先点该运输单位（应只选中不开拔），右栏出"单位动作"
	var load_key := ""
	var load_owner := ""
	for unit_id2 in unit_actions:
		for candidate2 in unit_actions[unit_id2]:
			if str((candidate2 as Dictionary).get("family", "")) == "transportLoad":
				load_key = str((candidate2 as Dictionary).get("key", ""))
				load_owner = str(unit_id2)
				break
		if load_key != "":
			break
	print("[UnitDemo] 阶段 %s / %s · 单位动作单位数 %d · 挂不上的 %d 条 · 铁路单位 %d" % [
		str(observation.get("phase", "")), str(observation.get("segment", "")),
		unit_actions.size(), loose_unit_actions.size(), _rail_unit_count()])
	if load_key != "":
		var load_hex := _hex_of_entity(load_owner)
		# 这个运输单位正好压在 dumpBlow 徽标格上，点它会先下发爆破；这里直接选中该单位看"单位动作"区
		focus_entity = load_owner
		selected = load_hex if layout.has_hex(load_hex) else Vector2i(-9999, -9999)
		if layout.has_hex(load_hex):
			cam.zoom = Vector2(1.5, 1.5)
			cam.position = layout.hex_centers[load_hex]
		_redraw_layers()
		_refresh_panel()
		await _settle()
		_save(dir.path_join("41_unit_action_load.png"))
		var v_load := obs_version
		_send_step(load_key)
		await _await_version(v_load, 1500)
		print("[UnitDemo] 装载 %s → %s" % [load_key, last_status])
		await _settle()
		_save(dir.path_join("42_unit_action_load_done.png"))
	else:
		print("[UnitDemo] 本段没有 transportLoad 候选，跳过装载")

	# ── ② 铁路运输：推到苏军 movement，点该单位应"只选中不开拔"
	var rail_key := ""
	var rail_hex := Vector2i(-9999, -9999)
	var rail_owner := ""
	var guard := 0
	while guard < 40:
		if str(observation.get("phase", "")) == "movement" and str(observation.get("activeSide", "")) == "soviet":
			break
		if not _has_candidate("advance"):
			break
		var v2 := obs_version
		bridge.request({"type": "step", "key": "advance"})
		await _await_version(v2, 2400)
		guard += 1
	print("[UnitDemo] 到 %s / %s · 走 %d 次 advance" % [
		str(observation.get("activeSide", "")), str(observation.get("phase", "")), guard])
	for unit_id in unit_actions:
		if _has_rail_action(str(unit_id)):
			rail_owner = str(unit_id)
			rail_key = str((unit_actions[unit_id][0] as Dictionary).get("key", ""))
			rail_hex = _hex_of_entity(rail_owner)
			break
	if layout.has_hex(rail_hex):
		cam.zoom = Vector2(1.4, 1.4)
		cam.position = layout.hex_centers[rail_hex]
		var v3 := obs_version
		_click_hex(rail_hex)
		await _await_version(v3, 1200)
		print("[UnitDemo] 点铁路单位（应只选中不开拔）：move_active=%s · focus=%s" % [str(move_active), focus_entity])
		_redraw_layers()
		_refresh_panel()
		await _settle()
		_save(dir.path_join("43_unit_action_rail.png"))
	else:
		print("[UnitDemo] 铁路单位 %s 不在图上（rail 入场），走'单位动作'区直接下发" % rail_owner)
		focus_entity = ""
		selected = Vector2i(-9999, -9999)
		_refresh_panel()
		await _settle()
		_save(dir.path_join("43_unit_action_rail.png"))
	if rail_key != "":
		# 与 web 同一条路：选中单位后，**点地图上的目的地格**（那格有"铁"徽标）才下发 railMove；
		# 不直接扔 key，免得"地图上点不动、只能从右栏点条目"这种偏差被掩盖
		var dest := _hex_of_candidate(unit_actions[rail_owner][0] as Dictionary)
		var v4 := obs_version
		if layout.has_hex(dest):
			print("[UnitDemo] 点目的地格 %d.%d（铁徽标）" % [dest.x, dest.y])
			_click_hex(dest)
		else:
			print("[UnitDemo] 目的地格不在图上，退回直接下发 %s" % rail_key)
			_send_step(rail_key)
		await _await_version(v4, 1500)
		print("[UnitDemo] 铁路 %s → %s" % [rail_key, last_status])
		var moved_hex := _hex_of_entity(rail_owner)
		print("[UnitDemo] 铁路后该单位在 %s（%s）" % [str(moved_hex), "图上" if layout.has_hex(moved_hex) else "仍不在图上"])
		if layout.has_hex(moved_hex):
			cam.zoom = Vector2(1.4, 1.4)
			cam.position = layout.hex_centers[moved_hex]
			selected = moved_hex
		_redraw_layers()
		_refresh_panel()
		await _settle()
		_save(dir.path_join("44_unit_action_rail_done.png"))
	else:
		print("[UnitDemo] 苏军本段没有 railMove 候选")
	print("[UnitDemo] modeChange 候选 %d 条 · reserveRelease 候选 %d 条（无则按方案不实现）" % [
		_count_family("modeChange"), _count_family("reserveRelease")])
	print("[UnitDemo] 完成")
	get_tree().quit()


func _count_family(family: String) -> int:
	var n := 0
	for candidate in candidates:
		if str(candidate.get("family", "")) == family:
			n += 1
	return n


func _rail_unit_count() -> int:
	var n := 0
	for unit_id in unit_actions:
		if _has_rail_action(str(unit_id)):
			n += 1
	return n


func entities_by_hex_has_id(entity_id: String) -> bool:
	return hex_by_entity.has(entity_id)


func _hex_of_entity(entity_id: String) -> Vector2i:
	return hex_by_entity.get(entity_id, Vector2i(-9999, -9999))


func _await_version(version: int, max_frames: int) -> void:
	var frames := 0
	while obs_version <= version and frames < max_frames:
		await get_tree().process_frame
		frames += 1


func _settle() -> void:
	await get_tree().process_frame
	await get_tree().process_frame
	await RenderingServer.frame_post_draw


func _save(path: String) -> void:
	var image := get_viewport().get_texture().get_image()
	image.save_png(path)
	print("[MapView] 保存 %s" % path)














