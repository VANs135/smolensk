extends Control

const Palette = preload("res://scripts/palette.gd")

## 右侧操作面板：当前格单位清单 + 候选动作列表（点击下发 step）+ 存档/回退
## 候选动作来自引擎 observation 的 candidates（每条 = {key, action, family, source}），
## 点击即把 key 回传给 map_view → bridge 发 {"type":"step","key":...}
## 布局用容器自适应，文字长短变化不会互相压住

signal candidate_chosen(candidate_key: String)
signal checkpoint_requested()
signal restore_requested()
signal move_finish_requested()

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
var _units: Label
var _status: Label
var _count: Label
var _list: VBoxContainer
var _focus_title: Label
var _focus_list: VBoxContainer
var _btn_move_finish: Button
var _labels_by_id: Dictionary = {}
var _names_by_library: Dictionary = {}


func _ready() -> void:
	theme = _light_theme()

	var bg := ColorRect.new()
	bg.color = Color(Palette.PANEL, 0.94)
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(bg)

	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 12)
	margin.add_theme_constant_override("margin_right", 12)
	margin.add_theme_constant_override("margin_top", 10)
	margin.add_theme_constant_override("margin_bottom", 10)
	add_child(margin)

	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 6)
	margin.add_child(column)

	_title = _label(20, Palette.INK)
	_title.text = "未选择格"
	column.add_child(_title)

	_units = _label(14, Palette.INK)
	_units.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_units.custom_minimum_size = Vector2(0, 40)
	column.add_child(_units)

	# 单位动作区（铁路运输/装载/卸载这类"动作对象是单位"的候选；没有就整块隐藏）
	_focus_title = _label(13, Palette.MUTED)
	_focus_title.text = ""
	_focus_title.visible = false
	column.add_child(_focus_title)
	_focus_list = VBoxContainer.new()
	_focus_list.add_theme_constant_override("separation", 3)
	_focus_list.visible = false
	column.add_child(_focus_list)

	var buttons := HBoxContainer.new()
	buttons.add_theme_constant_override("separation", 8)
	column.add_child(buttons)

	var btn_checkpoint := _button("存档点 checkpoint")
	btn_checkpoint.pressed.connect(func() -> void: checkpoint_requested.emit())
	buttons.add_child(btn_checkpoint)
	var btn_restore := _button("回退 restore")
	btn_restore.pressed.connect(func() -> void: restore_requested.emit())
	buttons.add_child(btn_restore)

	# web 版口径：「结束移动」收工，不用去候选列表里找 moveFinish
	_btn_move_finish = _button("结束移动（moveFinish）")
	_btn_move_finish.visible = false
	_btn_move_finish.pressed.connect(func() -> void: move_finish_requested.emit())
	column.add_child(_btn_move_finish)

	_status = _label(13, Palette.HIGHLIGHT)
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	column.add_child(_status)

	var divider := HSeparator.new()
	column.add_child(divider)

	_count = _label(14, Palette.MUTED)
	_count.text = "候选动作 0"
	column.add_child(_count)

	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(scroll)

	_list = VBoxContainer.new()
	_list.add_theme_constant_override("separation", 3)
	_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(_list)


func _light_theme() -> Theme:
	var t := Theme.new()
	var normal := StyleBoxFlat.new()
	normal.bg_color = Palette.RAISED
	normal.border_color = Palette.LINE
	normal.set_border_width_all(1)
	normal.set_corner_radius_all(3)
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
	t.set_font_size("font_size", "Button", 12)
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


func set_labels(labels: Dictionary) -> void:
	_labels_by_id = labels


func set_names(names: Dictionary) -> void:
	_names_by_library = names


## 移动中才出「结束移动」按钮（引擎没给 moveFinish 候选时也不该按得动）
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
		var empty := _label(12, Palette.MUTED)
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




