extends Control

const Palette = preload("res://scripts/palette.gd")

## 右栏**会话框**（照 web 版 `MapDock` + `BasePanel` 的口径）
##
## 结构：顶部 3px 强调色条 + 标题栏（标题 / 规则标签 / 折叠 / 关闭）+ 可滚动内容区。
## 标题栏可拖动（web 版「拖动只走标题栏、双击复位」的简化：拖到哪停哪）。
## 内容区自下而上分四段：选中算子卡 → 单位动作 → 会话状态 → 候选动作。
## 纪律：本文件只负责显示与回传 key，判定全部在引擎（候选里没有的 key 不产生按钮）。

signal candidate_chosen(candidate_key: String)
signal checkpoint_requested()
signal restore_requested()
signal move_finish_requested()
signal close_requested()
signal reset_position_requested()

const FAMILY_LABELS := {
	"advance": "推进阶段",
	"fuelPay": "付油",
	"move": "移动",
	"barrage": "炮击",
	"combat": "战斗",
	"airMission": "空中任务",
	"airRefit": "飞机整备",
	"supply": "补给",
	"reserve": "预备",
	"construction": "构筑",
	"repair": "修复",
}

## C 阶段（战斗 / 炮击）候选的固定文案：只用引擎回包里已有的字段拼，不写规则判断
const COMBAT_FAMILY_TEXT := {
	"combatBegin": "宣布进攻（9.1b）",
	"combatSkip": "放弃本场战斗",
	"combatAutoResolve": "结算地形 / 突袭 / 骰（combatAutoResolve）",
	"combatLosses": "确认损失（combatLosses）",
	"combatAdvance": "战后推进（9.12b）",
	"combatRetreatPaths": "撤退路径（9.10a）",
	"barrageBegin": "开炮（宣布炮击，10.0）",
	"barrageCancel": "取消炮击 / 收工",
	"barrageShifts": "确认横移（10.1c）",
	"barrageDice": "掷骰（10.2）",
	"supplyPlan": "补给阶段：加载补给计划（12.0）",
	"supplyRecovery": "补给恢复（12.10e）",
	"supplyFeeding": "补给喂送 / 断补结算（12.6）",
	"overstackDestroy": "摧毁超堆叠单位（4.8a）",
	"setupPreset": "初设预设方案",
	"setupDraw": "执行初设抽签（专规）",
	"setupConfirm": "确认初设完成（5.1）",
	"specialConfirm": "确认战斗专规（9.4）",
	"interceptAnswer": "截击应答（14.2f）",
}

var _title: Label
var _rule_tag: Label
var _body: VBoxContainer
var _units: Label
var _step_title: Label
var _step_strip: HFlowContainer
var _step_detail: Label
var _status: Label
var _count: Label
var _list: VBoxContainer
var _focus_title: Label
var _focus_list: VBoxContainer
var _btn_move_finish: Button
var _btn_close: Button
var _locked: Label
var _btn_collapse: Button
var _labels_by_id: Dictionary = {}
## 9.6 行动值候选：运行时实例 id → 引擎标签（含 AR 值；候选 action.unitId 用同一套 id）
var _ar_labels: Dictionary = {}
## 9.11a/c 损失分担：可改派单位同样用引擎标签（含 AR）
var _loss_labels: Dictionary = {}
## 9.12e 撤退额外损失：承受者 label（引擎给的，未选时的默认由 store 决定）
var _extra_loss_labels: Dictionary = {}
## F 阶段右键菜单：项 key → {label,rule,group}，以及菜单目标的显示名
var _context_menu_labels: Dictionary = {}
var _context_menu_target := ""
var _names_by_library: Dictionary = {}
var _collapsed := false
var _dragging := false
var _drag_from := Vector2.ZERO
var _resize_handle: Control
var _resizing := false
var _resize_from := Vector2.ZERO
## 用户手动缩过窗 ⇒ 之后不再按内容自动定高（web 也是"你调过就按你的来"）
var _user_sized := false
const MIN_SIZE := Vector2(340, 320)


func _ready() -> void:
	theme = _light_theme()
	custom_minimum_size = Vector2(430, 0)

	var bg := Panel.new()
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.97)
	box.border_color = Palette.LINE
	box.set_border_width_all(1)
	box.border_width_top = 3
	box.set_corner_radius_all(6)
	box.shadow_color = Color(0, 0, 0, 0.18)
	box.shadow_size = 6
	bg.add_theme_stylebox_override("panel", box)
	add_child(bg)

	# 强调色条（与面板顶边框同色，单独画一层保证不会被内容压住）
	# 宽度跟窗体走（可 resize），所以用锚定而不是写死 428
	var accent := ColorRect.new()
	accent.color = Palette.HIGHLIGHT
	accent.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	accent.offset_left = 1
	accent.offset_right = -1
	accent.offset_top = 1
	accent.offset_bottom = 4
	accent.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(accent)

	# 右下角缩放把手（web `WinShell` 的 resize；只改窗体尺寸，不动任何状态）
	_resize_handle = Control.new()
	_resize_handle.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	_resize_handle.offset_left = -16
	_resize_handle.offset_top = -16
	_resize_handle.mouse_filter = Control.MOUSE_FILTER_STOP
	_resize_handle.tooltip_text = "拖动缩放窗体"
	_resize_handle.gui_input.connect(_on_resize_input)
	add_child(_resize_handle)

	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 10)
	margin.add_theme_constant_override("margin_right", 10)
	margin.add_theme_constant_override("margin_top", 6)
	margin.add_theme_constant_override("margin_bottom", 8)
	add_child(margin)

	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 6)
	margin.add_child(column)

	# ── 标题栏（可拖动）
	var head := HBoxContainer.new()
	head.add_theme_constant_override("separation", 6)
	head.mouse_filter = Control.MOUSE_FILTER_STOP
	head.gui_input.connect(_on_head_input)
	column.add_child(head)

	_title = _label(Palette.FS_LG, Palette.INK)
	_title.text = "未选择格"
	_title.clip_text = true
	_title.mouse_filter = Control.MOUSE_FILTER_IGNORE
	head.add_child(_title)

	_rule_tag = _label(Palette.FS_XS, Palette.MUTED)
	_rule_tag.text = ""
	_rule_tag.mouse_filter = Control.MOUSE_FILTER_IGNORE
	head.add_child(_rule_tag)

	_btn_collapse = _icon_button("⌄", "收起 / 展开")
	_btn_collapse.pressed.connect(_toggle_body)
	head.add_child(_btn_collapse)

	_btn_close = _icon_button("✕", "关闭本次会话（清空选择）")
	_btn_close.pressed.connect(func() -> void: close_requested.emit())
	head.add_child(_btn_close)

	# refused（域已提交/待结算）：按 web 约定**不给关闭路径**，这里换成不可点的「▣」
	_locked = _label(Palette.FS_SM, Palette.MUTED)
	_locked.text = "▣"
	_locked.tooltip_text = "暂不可关闭"
	_locked.visible = false
	_locked.mouse_filter = Control.MOUSE_FILTER_STOP
	head.add_child(_locked)

	var divider := HSeparator.new()
	column.add_child(divider)

	# ── 内容区（可滚动）
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(scroll)

	_body = VBoxContainer.new()
	_body.add_theme_constant_override("separation", 6)
	_body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(_body)

	# ① 选中算子卡
	_units = _label(Palette.FS_SM, Palette.INK)
	_units.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_units.custom_minimum_size = Vector2(0, 36)
	_body.add_child(_units)

	# ①-b 引擎给的「本步要办什么」（`state.panel`：文字复用 web 版 session-steps，本端不造句）
	_step_title = _label(Palette.FS_BASE, Palette.INK)
	_step_title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_step_title.visible = false
	_body.add_child(_step_title)

	# 步骤条：只列引擎 `state.panel.steps` 里真实出现的段（不摆灰段、不预占编号），当前段高亮
	_step_strip = HFlowContainer.new()
	_step_strip.add_theme_constant_override("h_separation", 4)
	_step_strip.add_theme_constant_override("v_separation", 4)
	_step_strip.visible = false
	_body.add_child(_step_strip)

	_step_detail = _label(Palette.FS_XS, Palette.MUTED)
	_step_detail.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_step_detail.visible = false
	_body.add_child(_step_detail)

	# ② 单位动作区（铁路运输/装载这类"动作对象是单位"的候选）
	_focus_title = _label(Palette.FS_XS, Palette.MUTED)
	_focus_title.text = ""
	_focus_title.visible = false
	_body.add_child(_focus_title)
	_focus_list = VBoxContainer.new()
	_focus_list.add_theme_constant_override("separation", 3)
	_focus_list.visible = false
	_body.add_child(_focus_list)

	# ③ 会话状态 + 收工按钮
	_status = _label(Palette.FS_XS, Palette.HIGHLIGHT)
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_body.add_child(_status)

	_btn_move_finish = _button("结束移动（moveFinish）")
	_btn_move_finish.visible = false
	_btn_move_finish.pressed.connect(func() -> void: move_finish_requested.emit())
	_body.add_child(_btn_move_finish)

	var util := HBoxContainer.new()
	util.add_theme_constant_override("separation", 8)
	_body.add_child(util)
	var btn_checkpoint := _button("存档点")
	btn_checkpoint.pressed.connect(func() -> void: checkpoint_requested.emit())
	util.add_child(btn_checkpoint)
	var btn_restore := _button("回退")
	btn_restore.pressed.connect(func() -> void: restore_requested.emit())
	util.add_child(btn_restore)

	_body.add_child(HSeparator.new())

	# ④ 候选动作
	_count = _label(Palette.FS_XS, Palette.MUTED)
	_count.text = "候选动作 0"
	_body.add_child(_count)

	_list = VBoxContainer.new()
	_list.add_theme_constant_override("separation", 3)
	_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_body.add_child(_list)


func _light_theme() -> Theme:
	var t := Theme.new()
	var normal := StyleBoxFlat.new()
	normal.bg_color = Palette.RAISED
	normal.border_color = Palette.LINE
	normal.set_border_width_all(1)
	normal.set_corner_radius_all(Palette.RADIUS_SM)
	normal.content_margin_left = 8
	normal.content_margin_right = 8
	normal.content_margin_top = 3
	normal.content_margin_bottom = 3
	var hover: StyleBoxFlat = normal.duplicate()
	hover.bg_color = Color(Palette.TEAL, 0.18)
	var pressed: StyleBoxFlat = normal.duplicate()
	pressed.bg_color = Color(Palette.TEAL, 0.32)
	t.set_stylebox("normal", "Button", normal)
	t.set_stylebox("hover", "Button", hover)
	t.set_stylebox("pressed", "Button", pressed)
	t.set_stylebox("focus", "Button", pressed)
	t.set_color("font_color", "Button", Palette.INK)
	t.set_color("font_hover_color", "Button", Palette.TEAL)
	t.set_color("font_pressed_color", "Button", Palette.INK)
	t.set_font_size("font_size", "Button", Palette.FS_SM)
	return t


## 数值显示：引擎给的可能是 1.0 / 1.5，去掉整数尾巴，别印成 "-1.0"
func _fmt_num(value) -> String:
	if value == null:
		return "?"
	if value is int:
		return str(value)
	if value is float:
		var f: float = value
		return str(int(f)) if is_equal_approx(f, round(f)) else "%.1f" % f
	return str(value)


func _label(size_px: int, color: Color) -> Label:
	var label := Label.new()
	label.add_theme_font_size_override("font_size", size_px)
	label.add_theme_color_override("font_color", color)
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return label


func _button(text: String) -> Button:
	var button := Button.new()
	button.text = text
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	button.custom_minimum_size = Vector2(0, 26)
	return button


func _icon_button(text: String, hint: String) -> Button:
	var button := Button.new()
	button.text = text
	button.tooltip_text = hint
	button.focus_mode = Control.FOCUS_NONE
	button.custom_minimum_size = Vector2(26, 22)
	button.size_flags_horizontal = Control.SIZE_SHRINK_END
	return button


func _toggle_body() -> void:
	_collapsed = not _collapsed
	_body.visible = not _collapsed
	_btn_collapse.text = "⌃" if _collapsed else "⌄"


## 标题栏拖动（web 版"拖动只走标题栏"）
func _on_head_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mouse := event as InputEventMouseButton
		if mouse.button_index == MOUSE_BUTTON_LEFT:
			if mouse.pressed and mouse.double_click:
				_dragging = false
				reset_position_requested.emit()
				get_viewport().set_input_as_handled()
				return
			_dragging = mouse.pressed
			_drag_from = mouse.global_position
			get_viewport().set_input_as_handled()
	elif event is InputEventMouseMotion and _dragging:
		var motion := event as InputEventMouseMotion
		position += motion.global_position - _drag_from
		_drag_from = motion.global_position
		get_viewport().set_input_as_handled()


func _on_resize_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mouse := event as InputEventMouseButton
		if mouse.button_index == MOUSE_BUTTON_LEFT:
			_resizing = mouse.pressed
			_resize_from = mouse.global_position
			get_viewport().set_input_as_handled()
	elif event is InputEventMouseMotion and _resizing:
		var motion := event as InputEventMouseMotion
		var delta := motion.global_position - _resize_from
		_resize_from = motion.global_position
		size = Vector2(maxf(size.x + delta.x, MIN_SIZE.x), maxf(size.y + delta.y, MIN_SIZE.y))
		_user_sized = true
		get_viewport().set_input_as_handled()


func set_labels(labels: Dictionary) -> void:
	_labels_by_id = labels


func set_ar_labels(labels: Dictionary) -> void:
	_ar_labels = labels


func set_loss_labels(labels: Dictionary) -> void:
	_loss_labels = labels


func set_extra_loss_labels(labels: Dictionary) -> void:
	_extra_loss_labels = labels


func set_context_menu_labels(labels: Dictionary, target: String = "") -> void:
	_context_menu_labels = labels
	_context_menu_target = target


func set_names(names: Dictionary) -> void:
	_names_by_library = names


## 标题右侧的规则标签（照 web `dock` 的 `rule` 角标：只显示，不参与判定）
func set_session_meta(rule_text: String) -> void:
	if _rule_tag != null:
		_rule_tag.text = rule_text


## 会话框「这一步要办什么」：文字整段由引擎投影（web 版 session-steps 复用而来）
## kind / step 为空＝本环节没有待决事项，整块隐藏（与 web「无待决就不渲染」同口径）
func set_engine_step(kind: String, step: Dictionary, steps: Array = [], step_index: int = -1) -> void:
	var has_step := kind != "" and not step.is_empty() and str(step.get("title", "")) != ""
	_step_title.visible = has_step
	_step_detail.visible = has_step
	for child in _step_strip.get_children():
		_step_strip.remove_child(child)
		child.queue_free()
	_step_strip.visible = false
	if not has_step:
		_step_title.text = ""
		_step_detail.text = ""
		return
	# 步骤条：steps 每项 {id,title,why,decision,optional}；只有 >1 步才摆，当前步高亮
	if steps.size() > 1:
		var cur := step_index
		if cur < 0:
			var cur_id := str(step.get("id", ""))
			for i in steps.size():
				if steps[i] is Dictionary and str((steps[i] as Dictionary).get("id", "")) == cur_id:
					cur = i
					break
		for i in steps.size():
			var item = steps[i]
			if not (item is Dictionary):
				continue
			var chip := Label.new()
			var text := "%d %s" % [i + 1, str((item as Dictionary).get("title", ""))]
			if bool((item as Dictionary).get("optional", false)):
				text += "·选做"
			chip.text = text
			chip.add_theme_font_size_override("font_size", Palette.FS_XS)
			var box := StyleBoxFlat.new()
			box.set_corner_radius_all(3)
			box.content_margin_left = 6
			box.content_margin_right = 6
			box.content_margin_top = 2
			box.content_margin_bottom = 2
			if i == cur:
				box.bg_color = Color(Palette.HIGHLIGHT, 0.20)
				box.border_color = Palette.HIGHLIGHT
				box.set_border_width_all(1)
				chip.add_theme_color_override("font_color", Palette.INK)
			else:
				box.bg_color = Color(Palette.RAISED, 0.7)
				chip.add_theme_color_override("font_color", Palette.MUTED)
			chip.add_theme_stylebox_override("normal", box)
			chip.mouse_filter = Control.MOUSE_FILTER_IGNORE
			_step_strip.add_child(chip)
		_step_strip.visible = true
	var title := str(step.get("title", ""))
	if bool(step.get("optional", false)):
		title += "（选做）"
	_step_title.text = title
	var detail := ""
	if str(step.get("why", "")) != "":
		detail = str(step.get("why", ""))
	if str(step.get("decision", "")) != "":
		detail += ("\n" if detail != "" else "") + "▸ " + str(step.get("decision", ""))
	_step_detail.text = detail


## 关闭语义（引擎 `state.panel.close`，与 web `closePolicyOf` 同口径）
## refused：真的没有关闭路径（✕ 藏掉改「▣」），Esc 也要在 map_view 里吞掉；不许用 disabled 装样子。
func set_close_policy(policy: String, reason: String) -> void:
	var refused := policy == "refused"
	if _btn_close != null:
		_btn_close.visible = not refused
	if _locked != null:
		_locked.visible = refused
		_locked.tooltip_text = "暂不可关闭" if reason == "" else "暂不可关闭：%s" % reason


## 移动中才出「结束移动」按钮（引擎没给 moveFinish 候选时按钮禁用）
func set_move_state(active: bool, can_finish: bool) -> void:	if _btn_move_finish != null:
		_btn_move_finish.visible = active
		_btn_move_finish.disabled = not can_finish


## 单位动作区：entries = [{key, text}]；title 为空即整块隐藏
func set_unit_actions(title: String, entries: Array) -> void:
	for child in _focus_list.get_children():
		child.queue_free()
	if title == "" or entries.is_empty():
		_focus_title.visible = false
		_focus_list.visible = false
		return
	_focus_title.text = title
	_focus_title.visible = true
	_focus_list.visible = true
	for entry in entries:
		var button := _button(str((entry as Dictionary).get("text", "")))
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		button.tooltip_text = str((entry as Dictionary).get("key", ""))
		var key := str((entry as Dictionary).get("key", ""))
		button.pressed.connect(func() -> void: candidate_chosen.emit(key))
		_focus_list.add_child(button)


func refresh(title: String, unit_lines: PackedStringArray, candidates: Array, status: String) -> void:
	_title.text = title
	_units.text = "\n".join(unit_lines) if unit_lines.size() > 0 else "（此格无棋子）"
	_status.text = status
	_count.text = "可选动作 %d（点击下发 step）" % candidates.size()

	for child in _list.get_children():
		child.queue_free()
	if candidates.is_empty():
		var empty := _label(Palette.FS_XS, Palette.MUTED)
		empty.text = "当前阶段没有可下发的候选动作"
		_list.add_child(empty)
		if not _user_sized:
			_fit_height.call_deferred()
		return

	for candidate in candidates:
		var button := _button(_candidate_text(candidate))
		button.custom_minimum_size = Vector2(0, 26)
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		button.tooltip_text = str(candidate.get("key", ""))
		var key := str(candidate.get("key", ""))
		button.pressed.connect(func() -> void: candidate_chosen.emit(key))
		_list.add_child(button)
	# web 的会话框是**内容多高就多高**（不是右栏占满整高）：内容变了就重新量一次
	if not _user_sized:
		_fit_height.call_deferred()


## 按内容定高（标题栏 + 分隔 + 内容；上限＝视口高 − 20，下限 240）
func _fit_height() -> void:
	if _collapsed or not is_inside_tree():
		return
	var need := _body.get_combined_minimum_size().y + 96.0
	var view_h := 1080.0
	if get_viewport() != null:
		view_h = get_viewport().get_visible_rect().size.y
	size = Vector2(size.x, clampf(need, 240.0, maxf(240.0, view_h - 20.0)))


func _candidate_text(candidate: Dictionary) -> String:
	var family := str(candidate.get("family", ""))
	var action: Dictionary = candidate.get("action", {})
	var kind := str(action.get("kind", ""))
	var key := str(candidate.get("key", ""))
	var parts := key.split(":")
	var named := ""
	if parts.size() >= 5 and parts[1] == "u":
		named = str(_names_by_library.get("%s|%s" % [parts[2], parts[3]], parts[3]))
	# ── C 阶段：战斗 / 炮击（key 形态复杂，逐族给能读的文案）
	if family == "combatSelect" or family == "barrageTarget":
		var hex_field: Dictionary = action.get("hex", {})
		var to := ""
		if hex_field.has("col") and hex_field.has("row"):
			to = "%d.%d" % [int(hex_field["col"]), int(hex_field["row"])]
		elif parts.size() == 2:
			to = parts[1]
		var head0 := "选防御格" if family == "combatSelect" else "炮击目标"
		return "%s → %s" % [head0, to]
	if family == "combatArUnit":
		# 9.6：点它只换预选（宣布仍是另一条）；名字用引擎给的「名字（ARx）」，别查运行时不稳定的 id
		var run_id := str(action.get("unitId", ""))
		var who := str(_ar_labels.get(run_id, ""))
		if who == "":
			who = str(_labels_by_id.get(run_id, run_id))
		return "换成 %s 担任行动值（9.6）" % who
	if family == "combatDeclareAr":
		return "宣布行动值 · %s（9.6）" % ("攻方" if str(action.get("side", "")) == "attacker" else "守方")
	if family == "combatSupply":
		var side_name := str(action.get("side", ""))
		if side_name == "advance":
			return "两侧补给已确认 → 进入行动值（9.6）"
		return "战斗补给确认 · %s（9.5b）" % ("攻方" if side_name == "attacker" else "守方")
	if family == "moveUndo":
		return "撤销上一步（6.1 · 还原该步快照）"
	if family == "moveCancel":
		return "取消整次移动（6.1 · 回到开拔前）"
	if family == "combatRetreatPaths":
		# 9.10a：一条候选＝「每个要撤的单位各选一条安全路线」的一份组合，只印单位和落点，
		# 不把整条路径摊开（路径线上的事归地图层，列表里要能一眼分辨组合）
		var entries: Array = action.get("paths", [])
		var bits := PackedStringArray()
		for entry in entries:
			if not (entry is Dictionary):
				continue
			var uid := str(entry.get("unitId", ""))
			var who2 := str(_labels_by_id.get(uid, ""))
			if who2 == "":
				who2 = uid
			var route: Array = entry.get("path", [])
			var dest := ""
			if route.size() > 0 and route[route.size() - 1] is Dictionary:
				var last: Dictionary = route[route.size() - 1]
				if last.has("col") and last.has("row"):
					dest = "%d.%d" % [int(last["col"]), int(last["row"])]
			bits.append("%s → %s" % [who2, dest] if dest != "" else who2)
		if bits.is_empty():
			return str(COMBAT_FAMILY_TEXT[family])
		return "撤退：%s（9.10a）" % "；".join(bits)
	if family == "combatLossTaker":
		# 9.11a/c：unitId 为空＝回到规范分配（web 的「规范分配」按钮就是置 null）
		var taker: Variant = action.get("unitId", null)
		if taker == null:
			return "回到规范分配（9.11a）"
		var taker_id: String = str(taker)
		var taker_name := str(_loss_labels.get(taker_id, ""))
		if taker_name == "":
			taker_name = str(_labels_by_id.get(taker_id, taker_id))
		return "多受的那一点改派给 %s（9.11a）" % taker_name
	if family == "combatExtraLossTaker":
		# 9.12e：候选池由 store 的撤退预演给（落点选齐才成立），label 直接用引擎给的
		var extra_id2 := str(action.get("unitId", ""))
		var extra_name := str(_extra_loss_labels.get(extra_id2, ""))
		if extra_name == "":
			extra_name = str(_labels_by_id.get(extra_id2, extra_id2))
		return "额外损失改由 %s 承受（9.12e）" % extra_name
	if family == "contextOpen":
		# F 阶段：与 web 一致 —— 点这一枚设施就是打开它的右键菜单（名字优先运行时标签，再退单位库）
		var open_id := str(action.get("unitId", ""))
		var open_name := str(_labels_by_id.get(open_id, ""))
		if open_name == "" and named != "":
			open_name = named
		return "点选 %s（打开右键菜单）" % open_name
	if family == "unitOpen":
		# 左键与右键分开：左键＝选中它并开它自己的动作会话（web `openUnitActionAt`）
		var pick_id := str(action.get("unitId", ""))
		var pick_name := str(_labels_by_id.get(pick_id, ""))
		if pick_name == "" and named != "":
			pick_name = named
		return "选中 %s（开它的动作会话）" % pick_name
	if family == "contextAct":
		# 菜单项的措辞与分组原样取引擎（web `contextOptions` 同一份）；客户端不另写一份动作名
		var menu_key := str(action.get("key", ""))
		var item: Dictionary = _context_menu_labels.get(menu_key, {})
		var body := str(item.get("label", menu_key))
		var group := str(item.get("group", ""))
		var rule := str(item.get("rule", ""))
		var suffix := "" if rule == "" else "（%s）" % rule
		# 引擎给的 label 常常自带条款号（「合并 / 拆分运输点数（13.2c）」）⇒ 不要印第二遍
		if rule != "" and body.contains(rule):
			suffix = ""
		if group == "":
			return "%s%s" % [body, suffix]
		return "【%s】%s%s" % [group, body, suffix]
	if family == "contextClose":
		return "收起右键菜单（%s）" % (_context_menu_target if _context_menu_target != "" else "设施")
	if family == "constructionMarker":
		# 专规 3.5：key 里带用途与格（`constructionMarker:bridge:8.12`），文案照 web 的菜单项措辞
		var use_kind := str(action.get("marker", ""))
		var m_hex: Dictionary = action.get("hex", {})
		var m_to := "-"
		if m_hex.has("col") and m_hex.has("row"):
			m_to = "%d.%d" % [int(m_hex["col"]), int(m_hex["row"])]
		var use_word := "桥" if use_kind == "bridge" else "简易机场"
		return "建造标记：%s → 格 %s（专规 3.5）" % [use_word, m_to]
	if family == "dumpBlow":
		# 12.11a：销毁补给站全部 SP（名单与持有量由引擎按 id 给，客户端不猜）
		var raw_dump := str(action.get("dumpId", ""))
		var dump_name := str(_labels_by_id.get(raw_dump, ""))
		if dump_name == "":
			# 补给站的稳定 id 就是 `sp:<格号>`（如 sp:2.02）⇒ 退回"格 2.2 的补给站"
			dump_name = ("格 %s 的补给站" % raw_dump.substr(3)) if raw_dump.begins_with("sp:") else raw_dump
		return "销毁 %s 的全部 SP（12.11a）" % dump_name
	if family == "supplyPlan":
		return "加载补给计划（12.0）"
	if family == "supplyRecovery":
		return "补给恢复（12.10e）"
	if family == "supplyFeeding":
		return "补给喂送 / 断补结算（12.6）"
	if family == "fuelPay":
		return "付 1T 燃料 · %s（12.5c）" % named
	if family == "modeChange" or family == "modeChangeTo":
		var to_mode := str(action.get("mode", ""))
		if to_mode == "":
			return "改变模式 · %s（5.4）" % named
		return "%s · %s（5.4）" % ["转入战斗模式" if to_mode == "combat" else "转入移动模式", named]
	if family == "combatOptions":
		return "选项：撤退 %d 格 / 损失 %d 点" % [int(action.get("retreatHexes", 0)), int(action.get("lossPoints", 0))]
	if family == "barrageToggleUnit":
		# 候选 action 里的 unitId 是运行时实例 id（u-mwyk…），key 里才是稳定 id（u:soviet:…）
		# ⇒ 名字必须从 key 取，别拿 action 去查（查不到就印裸运行时 id）
		return "参炸 · %s" % str(_labels_by_id.get(":".join(parts.slice(1)), ":".join(parts.slice(1))))
	if family == "barrageSupply":
		var dump = action.get("dumpId", null)
		if dump == null:
			return "补给来源：不付（0T）"
		var dump_key := ":".join(parts.slice(1))
		var dump_name := str(_labels_by_id.get(dump_key, ""))
		if dump_name == "":
			dump_name = str(_labels_by_id.get(str(dump), str(dump)))
		return "补给来源 · %s" % dump_name
	if family == "barrageOutcome":
		var losses: Array = action.get("losses", [])
		if losses.is_empty():
			return "确认结果 · 无损失（10.0a）"
		# 分配方案本身由引擎候选给定；这里只报"给几个单位分配"，不把它翻译成名单
		# （名单要另查 lossTargets，key 与 action 各是一套 id，混用必错）
		return "确认结果 · 按候选分配损失（%d 个单位 · 各 1 步）" % losses.size()
	if family == "answer":
		var oid := str(action.get("optionId", ""))
		if oid == "" and parts.size() >= 2:
			oid = ":".join(parts.slice(1))
		return "作答 · %s" % (oid if oid != "" else "盘面提问选项")
	if COMBAT_FAMILY_TEXT.has(family):
		return str(COMBAT_FAMILY_TEXT[family])
	if family == "railMove" or family == "railMoveSp":
		var to_hex: Dictionary = action.get("toHex", {})
		var dest := ""
		if to_hex.has("col") and to_hex.has("row"):
			dest = "%d.%d" % [int(to_hex["col"]), int(to_hex["row"])]
		elif parts.size() >= 6:
			dest = parts[5]
		return "铁路运输 → %s · %s" % [dest, named]
	if family == "transportLoad" or family == "transportUnload":
		var word := "装载" if family == "transportLoad" else "卸载"
		return "%s %d SP · %s" % [word, int(action.get("amount", 0)), named]
	if family == "reserveRelease":
		return "释放储备 · %s" % named
	var head := str(FAMILY_LABELS.get(family, FAMILY_LABELS.get(kind, family)))
	var label := ""
	# key 形如 "fuelPay:u:axis:ax-...:1"，冒号之后就是引擎实体 id
	if parts.size() >= 2:
		var entity_id := ":".join(parts.slice(1))
		label = str(_labels_by_id.get(entity_id, ""))
	if family == "moveClick" and parts.size() >= 2:
		# moveClick 的参数是目标格 "col.row"，没有实体可查
		label = "→ %s" % str(parts[1])
	if label == "":
		label = str(action.get("kind", kind))
	return "%s · %s" % [head, label]
