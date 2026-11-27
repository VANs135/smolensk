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

var _title: Label
var _rule_tag: Label
var _body: VBoxContainer
var _units: Label
var _status: Label
var _count: Label
var _list: VBoxContainer
var _focus_title: Label
var _focus_list: VBoxContainer
var _btn_move_finish: Button
var _btn_collapse: Button
var _labels_by_id: Dictionary = {}
var _names_by_library: Dictionary = {}
var _collapsed := false
var _dragging := false
var _drag_from := Vector2.ZERO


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
	var accent := ColorRect.new()
	accent.color = Palette.HIGHLIGHT
	accent.position = Vector2(1, 1)
	accent.size = Vector2(428, 3)
	accent.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(accent)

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

	var btn_close := _icon_button("✕", "关闭本次会话（清空选择）")
	btn_close.pressed.connect(func() -> void: close_requested.emit())
	head.add_child(btn_close)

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
			_dragging = mouse.pressed
			_drag_from = mouse.global_position
			get_viewport().set_input_as_handled()
	elif event is InputEventMouseMotion and _dragging:
		var motion := event as InputEventMouseMotion
		position += motion.global_position - _drag_from
		_drag_from = motion.global_position
		get_viewport().set_input_as_handled()


func set_labels(labels: Dictionary) -> void:
	_labels_by_id = labels


func set_names(names: Dictionary) -> void:
	_names_by_library = names


## 标题右侧的规则标签（照 web `dock` 的 `rule` 角标：只显示，不参与判定）
func set_session_meta(rule_text: String) -> void:
	if _rule_tag != null:
		_rule_tag.text = rule_text


## 移动中才出「结束移动」按钮（引擎没给 moveFinish 候选时按钮禁用）
func set_move_state(active: bool, can_finish: bool) -> void:
	if _btn_move_finish != null:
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
	_count.text = "候选动作 %d（点击下发 step）" % candidates.size()

	for child in _list.get_children():
		child.queue_free()
	if candidates.is_empty():
		var empty := _label(Palette.FS_XS, Palette.MUTED)
		empty.text = "当前阶段没有可下发的候选动作"
		_list.add_child(empty)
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


func _candidate_text(candidate: Dictionary) -> String:
	var family := str(candidate.get("family", ""))
	var action: Dictionary = candidate.get("action", {})
	var kind := str(action.get("kind", ""))
	var key := str(candidate.get("key", ""))
	var parts := key.split(":")
	# 单位族：key = <family>:u:<side>:<library>:<n>[:参数]，名字从单位库补，参数就是目的地/装载量
	var named := ""
	if parts.size() >= 5 and parts[1] == "u":
		named = str(_names_by_library.get("%s|%s" % [parts[2], parts[3]], parts[3]))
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
