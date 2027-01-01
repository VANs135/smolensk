extends Control

const Palette = preload("res://scripts/palette.gd")

## 底部堆叠条（对齐 Web `StackTray.vue`）：
## 52×52 算子方块横排、贴底；已选高亮、未选压暗；左键点一枚＝切换选择，右键＝该枚的菜单入口。
## 只负责显示与回传实体 id，不发动作；动作全部由 map_view 按引擎候选下发。

signal chip_clicked(entity_id: String)
signal chip_context(entity_id: String, screen_pos: Vector2)

const CHIP := 52.0
const MAX_CHIPS := 12

var _row: HBoxContainer
var _bg: Panel
var _ids: Array = []


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_STOP
	set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	offset_left = 0
	offset_right = 0
	offset_top = -32.0 - (CHIP + 8.0)
	offset_bottom = -32.0

	_bg = Panel.new()
	_bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.94)
	box.border_color = Palette.LINE
	box.border_width_top = 1
	box.set_corner_radius_all(0)
	_bg.add_theme_stylebox_override("panel", box)
	add_child(_bg)

	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO
	scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.position = Vector2(4, 4)
	scroll.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	scroll.offset_left = 4
	scroll.offset_right = -4
	scroll.offset_top = 4
	scroll.offset_bottom = -4
	add_child(scroll)

	_row = HBoxContainer.new()
	_row.add_theme_constant_override("separation", 2)
	scroll.add_child(_row)
	visible = false


func chip_count() -> int:
	return _ids.size()


## tokens: [{id, label, texture: Texture2D, selected: bool}]
func show_tokens(tokens: Array) -> void:
	for child in _row.get_children():
		child.queue_free()
	_ids.clear()
	if tokens.is_empty():
		visible = false
		return
	var shown := tokens.slice(0, MAX_CHIPS)
	for token in shown:
		var entity_id := str((token as Dictionary).get("id", ""))
		_ids.append(entity_id)
		var picked := bool((token as Dictionary).get("selected", false))
		var button := Button.new()
		button.custom_minimum_size = Vector2(CHIP, CHIP)
		button.size = Vector2(CHIP, CHIP)
		button.focus_mode = Control.FOCUS_NONE
		button.tooltip_text = str((token as Dictionary).get("label", entity_id))
		var texture = (token as Dictionary).get("texture", null)
		if texture is Texture2D:
			button.icon = texture
			button.expand_icon = true
			button.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
		# 已选亮、未选压暗（压暗仍可点回来）
		button.modulate = Color(1, 1, 1, 1) if picked else Color(1, 1, 1, 0.45)
		var normal := StyleBoxFlat.new()
		normal.bg_color = Color("#10130f")
		normal.border_color = Palette.HIGHLIGHT if picked else Palette.LINE
		normal.set_border_width_all(1)
		normal.set_corner_radius_all(2)
		normal.content_margin_left = 1
		normal.content_margin_right = 1
		normal.content_margin_top = 1
		normal.content_margin_bottom = 1
		var hover := normal.duplicate()
		hover.border_color = Palette.TEAL
		button.add_theme_stylebox_override("normal", normal)
		button.add_theme_stylebox_override("hover", hover)
		button.add_theme_stylebox_override("pressed", hover)
		button.add_theme_stylebox_override("focus", normal)
		button.pressed.connect(func() -> void: chip_clicked.emit(entity_id))
		button.gui_input.connect(func(event: InputEvent) -> void:
			if event is InputEventMouseButton:
				var mb := event as InputEventMouseButton
				if mb.pressed and mb.button_index == MOUSE_BUTTON_RIGHT:
					chip_context.emit(entity_id, mb.global_position)
					get_viewport().set_input_as_handled())
		_row.add_child(button)
	visible = true


func is_showing(entity_id: String) -> bool:
	return _ids.has(entity_id)
