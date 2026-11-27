extends Control

const Palette = preload("res://scripts/palette.gd")

## 右键菜单小浮窗 —— 照 web 的 `MapActionPopover`：贴在点击处的一张小卡片，
## 只占一项一项的宽度（不是右栏整块），点完一项就收起，不挡地图。
## 菜单项文案与分组一律取引擎投影（`state.contextMenu.items`），客户端只排版。

signal item_chosen(key: String)
signal closed()

var _title: Label
var _body: VBoxContainer
var _rule: Label
var _card: PanelContainer
var _keys: Array = []


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_STOP
	_card = PanelContainer.new()
	var box := StyleBoxFlat.new()
	box.bg_color = Color(Palette.PANEL, 0.98)
	box.border_color = Palette.LINE
	box.set_border_width_all(1)
	box.set_corner_radius_all(6)
	box.content_margin_left = 10
	box.content_margin_right = 10
	box.content_margin_top = 8
	box.content_margin_bottom = 8
	box.shadow_color = Color(0, 0, 0, 0.18)
	box.shadow_size = 8
	_card.add_theme_stylebox_override("panel", box)
	_card.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_card)

	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 4)
	_card.add_child(column)

	var head := HBoxContainer.new()
	head.add_theme_constant_override("separation", 6)
	column.add_child(head)

	_title = Label.new()
	_title.add_theme_font_size_override("font_size", Palette.FS_SM)
	_title.add_theme_color_override("font_color", Palette.INK)
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	head.add_child(_title)

	_rule = Label.new()
	_rule.add_theme_font_size_override("font_size", Palette.FS_XS)
	_rule.add_theme_color_override("font_color", Palette.HIGHLIGHT)
	head.add_child(_rule)

	_body = VBoxContainer.new()
	_body.add_theme_constant_override("separation", 2)
	column.add_child(_body)
	visible = false


## 用引擎投影重建这张小菜单：`items` 原样来自 `state.contextMenu.items`（disabled 项不列）
func show_menu(target_label: String, items: Array) -> void:
	for child in _body.get_children():
		child.queue_free()
	_keys.clear()
	_title.text = target_label
	var first_rule := ""
	for item in items:
		var entry: Dictionary = item
		if bool(entry.get("disabled", false)):
			continue
		var key := str(entry.get("key", ""))
		var label := str(entry.get("label", key))
		var rule := str(entry.get("rule", ""))
		var group := str(entry.get("group", ""))
		if first_rule == "" and rule != "":
			first_rule = rule
		# web 的分组：同一组的项前面标一次组名（不另造动作名，文案原样取引擎）
		var text := ("%s · %s" % [group, label]) if group != "" else label
		var button := Button.new()
		button.text = text
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.custom_minimum_size = Vector2(0, 24)
		button.add_theme_font_size_override("font_size", Palette.FS_XS)
		button.add_theme_color_override("font_color", Palette.INK)
		button.add_theme_color_override("font_hover_color", Palette.TEAL)
		button.add_theme_stylebox_override("normal", _btn_style(Color(Palette.PANEL, 0.0)))
		button.add_theme_stylebox_override("hover", _btn_style(Color(Palette.TEAL, 0.12)))
		button.add_theme_stylebox_override("pressed", _btn_style(Color(Palette.TEAL, 0.24)))
		button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		button.tooltip_text = key
		button.pressed.connect(func() -> void: item_chosen.emit(key))
		_body.add_child(button)
		_keys.append(key)
	_rule.text = first_rule
	_rule.visible = first_rule != ""

	var close := Button.new()
	close.text = "收起"
	close.custom_minimum_size = Vector2(0, 22)
	close.add_theme_font_size_override("font_size", Palette.FS_XS)
	close.add_theme_color_override("font_color", Palette.MUTED)
	close.add_theme_color_override("font_hover_color", Palette.HIGHLIGHT)
	close.add_theme_stylebox_override("normal", _btn_style(Color(Palette.RAISED, 0.9)))
	close.add_theme_stylebox_override("hover", _btn_style(Color(Palette.RAISED)))
	close.pressed.connect(func() -> void: closed.emit())
	_body.add_child(close)

	# 小卡：宽度按最长一项（下限 250 免得动作名被截断，上限 340），高度按行数
	reset_size()
	var need := _card.get_combined_minimum_size()
	size = Vector2(clampf(need.x, 250.0, 340.0), need.y)
	visible = true


func item_count() -> int:
	return _keys.size()


## 贴在点击处（web `MapPopover` 口径）：优先右下，放不下翻左上，再整体钳进视口（避开顶栏与底栏）
func place_at(screen_pos: Vector2, bar_height: float, foot_height: float) -> void:
	var view := Vector2(1600, 900)
	if get_viewport() != null:
		view = get_viewport().get_visible_rect().size
	var gap := 10.0
	var pos := screen_pos + Vector2(gap, gap)
	if pos.x + size.x > view.x - 8.0:
		pos.x = screen_pos.x - size.x - gap
	if pos.y + size.y > view.y - foot_height - 8.0:
		pos.y = screen_pos.y - size.y - gap
	pos.x = clampf(pos.x, 8.0, maxf(8.0, view.x - size.x - 8.0))
	pos.y = clampf(pos.y, bar_height + 8.0, maxf(bar_height + 8.0, view.y - size.y - foot_height - 8.0))
	position = pos


func _btn_style(fill: Color) -> StyleBoxFlat:
	var box := StyleBoxFlat.new()
	box.bg_color = fill
	box.set_corner_radius_all(4)
	box.content_margin_left = 6
	box.content_margin_right = 6
	box.content_margin_top = 2
	box.content_margin_bottom = 2
	return box
