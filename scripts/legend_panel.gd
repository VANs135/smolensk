extends Control

const Palette = preload("res://scripts/palette.gd")

## 图例面板（照 web 版 dock 的形态）：
##   数据来自 `res://data/charts-tec.json` 的 `legend`（TEC 表自带的符号说明，不是本地编出来的文案）。
##   默认收起；阶段条上的「图例」按钮开关它。
## 只放"引擎/数据文件给的结论"：四条符号说明 + TEC 表的出处，不在这里重写地形数值。

signal close_requested()

var _body: VBoxContainer
var _scroll: ScrollContainer
var _collapsed := false
var _dragging := false
var _drag_from := Vector2.ZERO


func _ready() -> void:
	theme = _light_theme()
	custom_minimum_size = Vector2(420, 0)

	var bg := Panel.new()
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.97)
	box.border_color = Palette.LINE
	box.set_border_width_all(1)
	box.border_width_top = 3
	box.set_corner_radius_all(Palette.RADIUS_LG)
	box.shadow_color = Color(0, 0, 0, 0.18)
	box.shadow_size = 6
	bg.add_theme_stylebox_override("panel", box)
	add_child(bg)

	var accent := ColorRect.new()
	accent.color = Palette.TEAL
	accent.position = Vector2(1, 1)
	accent.size = Vector2(418, 3)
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

	var head := HBoxContainer.new()
	head.add_theme_constant_override("separation", 6)
	head.mouse_filter = Control.MOUSE_FILTER_STOP
	head.gui_input.connect(_on_head_input)
	column.add_child(head)

	var title := _label(Palette.FS_LG, Palette.INK)
	title.text = "图例"
	title.mouse_filter = Control.MOUSE_FILTER_IGNORE
	head.add_child(title)

	var tag := _label(Palette.FS_XS, Palette.MUTED)
	tag.text = "TEC 符号说明"
	tag.mouse_filter = Control.MOUSE_FILTER_IGNORE
	head.add_child(tag)

	var btn_collapse := _icon_button("⌄", "收起 / 展开")
	btn_collapse.pressed.connect(_toggle_body)
	head.add_child(btn_collapse)

	var btn_close := _icon_button("✕", "关闭图例")
	btn_close.pressed.connect(func() -> void: close_requested.emit())
	head.add_child(btn_close)

	column.add_child(HSeparator.new())

	_scroll = ScrollContainer.new()
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(_scroll)

	_body = VBoxContainer.new()
	_body.add_theme_constant_override("separation", 6)
	_body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.add_child(_body)

	_populate()


## 从数据文件取符号说明；文件缺失就如实说"未读到"，不编
func _populate() -> void:
	var path := "res://data/charts-tec.json"
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not (parsed is Dictionary):
		_fill_error("charts-tec.json 读不出来：%s" % path)
		return
	var tec: Dictionary = parsed.get("tec", {})
	var legend: Dictionary = tec.get("legend", {})
	if legend.is_empty():
		_fill_error("charts-tec.json 里没有 tec.legend")
		return
	var order := ["multiplier", "prohibited", "hexProperty", "otherTerrain"]
	var keys: Array = legend.keys()
	for key in order:
		if keys.has(key):
			_add_row(str(key), str(legend[key]))
	for key in keys:
		if not order.has(key):
			_add_row(str(key), str(legend[key]))

	var note := _label(Palette.FS_XS, Palette.MUTED)
	note.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	note.text = "地形数值（MP / 战斗线）以 data/charts-tec.json 的 tec.features 为准；本面板只解释符号，不重写数值。"
	_body.add_child(note)


func _fill_error(text: String) -> void:
	var label := _label(Palette.FS_SM, Palette.BLOCKED)
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.text = text
	_body.add_child(label)


func _add_row(key: String, text: String) -> void:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)

	var symbol := _label(Palette.FS_SM, Palette.HIGHLIGHT)
	symbol.text = _symbol_of(key)
	symbol.custom_minimum_size = Vector2(34, 0)
	symbol.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	row.add_child(symbol)

	var desc := _label(Palette.FS_SM, Palette.INK)
	desc.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	desc.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	desc.text = text
	row.add_child(desc)

	_body.add_child(row)


## legend 的键 → 表上印的符号（与 TEC 表原文一致）
func _symbol_of(key: String) -> String:
	match key:
		"multiplier":
			return "[x#]"
		"prohibited":
			return "P"
		"hexProperty":
			return "*"
		"otherTerrain":
			return "ot"
		_:
			return key


func _toggle_body() -> void:
	_collapsed = not _collapsed
	_scroll.visible = not _collapsed
	custom_minimum_size = Vector2(420, 0)
	size.y = 44.0 if _collapsed else maxf(size.y, 240.0)


func _on_head_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		_dragging = event.pressed
		_drag_from = get_global_mouse_position() - position
		accept_event()
	elif event is InputEventMouseMotion and _dragging:
		position += get_global_mouse_position() - position - _drag_from
		accept_event()


func _icon_button(text: String, tip: String) -> Button:
	var button := Button.new()
	button.text = text
	button.tooltip_text = tip
	button.flat = true
	button.custom_minimum_size = Vector2(24, 22)
	button.add_theme_font_size_override("font_size", Palette.FS_SM)
	button.add_theme_color_override("font_color", Palette.MUTED)
	button.add_theme_color_override("font_hover_color", Palette.TEAL)
	return button


func _label(size_px: int, color: Color) -> Label:
	var label := Label.new()
	label.add_theme_font_size_override("font_size", size_px)
	label.add_theme_color_override("font_color", color)
	return label


func _light_theme() -> Theme:
	var light := Theme.new()
	light.default_font_size = Palette.FS_SM
	var normal := StyleBoxFlat.new()
	normal.bg_color = Palette.RAISED
	normal.border_color = Palette.LINE
	normal.set_border_width_all(1)
	normal.set_corner_radius_all(Palette.RADIUS_MD)
	normal.content_margin_left = 8
	normal.content_margin_right = 8
	normal.content_margin_top = 3
	normal.content_margin_bottom = 3
	light.set_stylebox("normal", "Button", normal)
	var hover := normal.duplicate() as StyleBoxFlat
	hover.bg_color = Color(Palette.TEAL, 0.18)
	light.set_stylebox("hover", "Button", hover)
	var pressed := normal.duplicate() as StyleBoxFlat
	pressed.bg_color = Color(Palette.TEAL, 0.32)
	light.set_stylebox("pressed", "Button", pressed)
	light.set_color("font_color", "Button", Palette.INK)
	light.set_color("font_hover_color", "Button", Palette.TEAL)
	light.set_color("font_pressed_color", "Button", Palette.INK)
	return light
