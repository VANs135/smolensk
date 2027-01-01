extends Control

const Palette = preload("res://scripts/palette.gd")

## 右键/长按菜单小浮窗 —— 照 web 的 `MapActionPopover`：贴在点击处的一张卡片，
## 桌面右键一次展开到二级（分组标题 + 叶子）；安卓长按先出两列类目，点类进二级单列。
## 两级同树，数据只有一份 `state.contextMenu.items`，客户端只排版。

signal item_chosen(key: String)
signal closed()

var _title: Label
var _body: VBoxContainer
var _rule: Label
var _card: PanelContainer
var _deny: Label
var _keys: Array = []
var _items: Array = []
var _target := ""
var _category_mode := false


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

	_deny = Label.new()
	_deny.add_theme_font_size_override("font_size", Palette.FS_XS)
	_deny.add_theme_color_override("font_color", Palette.BLOCKED)
	_deny.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_deny.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_deny.visible = false
	column.add_child(_deny)
	visible = false


## 用引擎投影重建这张菜单：`items` 原样来自 `state.contextMenu.items`。
## `category_mode=true`（触控长按）先出两列类目，点类进二级单列。
func show_menu(target_label: String, items: Array, category_mode: bool = false) -> void:
	_target = target_label
	_items = items.duplicate()
	_category_mode = category_mode
	_keys.clear()
	for item in _items:
		if item is Dictionary and not bool((item as Dictionary).get("disabled", false)):
			_keys.append(str((item as Dictionary).get("key", "")))
	var groups := _usable_groups()
	if _category_mode and groups.size() > 1:
		_build_categories(groups)
	else:
		_build_leaves("")


## 有可用叶子（非全禁用）的组名，按出现顺序
func _usable_groups() -> Array:
	var groups: Array = []
	var usable: Dictionary = {}
	for item in _items:
		if not (item is Dictionary):
			continue
		var entry: Dictionary = item
		var group := str(entry.get("group", ""))
		if not groups.has(group):
			groups.append(group)
		if not bool(entry.get("disabled", false)):
			usable[group] = true
	var out: Array = []
	for group in groups:
		if usable.has(group):
			out.append(group)
	return out


func _clear_body() -> void:
	for child in _body.get_children():
		# 先摘出树再 queue_free：否则旧按钮这一帧仍计入最小尺寸，菜单会被算高一截
		_body.remove_child(child)
		child.queue_free()


func _first_rule_for(items: Array) -> String:
	for item in items:
		if item is Dictionary:
			var rule := str((item as Dictionary).get("rule", ""))
			if rule != "":
				return rule
	return ""


func _btn(text: String, min_size: Vector2, filled: bool = false) -> Button:
	var button := Button.new()
	button.text = text
	button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	button.custom_minimum_size = min_size
	button.add_theme_font_size_override("font_size", Palette.FS_XS)
	button.add_theme_color_override("font_color", Palette.INK)
	button.add_theme_color_override("font_hover_color", Palette.TEAL)
	button.add_theme_color_override("font_disabled_color", Palette.MUTED)
	button.add_theme_stylebox_override("normal", _btn_style(Color(Palette.PANEL, 0.0)))
	button.add_theme_stylebox_override("hover", _btn_style(Color(Palette.TEAL, 0.12)))
	button.add_theme_stylebox_override("pressed", _btn_style(Color(Palette.TEAL, 0.24)))
	button.add_theme_stylebox_override("disabled", _btn_style(Color(Palette.PANEL, 0.0)))
	if filled:
		button.add_theme_stylebox_override("normal", _btn_style(Color(Palette.RAISED, 0.9)))
	button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	return button


func _build_categories(groups: Array) -> void:
	_clear_body()
	_title.text = _target
	var first_rule := _first_rule_for(_items)
	_rule.text = first_rule
	_rule.visible = first_rule != ""
	_deny.visible = false

	var grid := GridContainer.new()
	grid.columns = 2
	grid.add_theme_constant_override("h_separation", 4)
	grid.add_theme_constant_override("v_separation", 4)
	_body.add_child(grid)
	for group in groups:
		var group_name := str(group)
		var text := group_name if group_name != "" else "其它"
		var button := _btn(text, Vector2(78, 46))
		button.alignment = HORIZONTAL_ALIGNMENT_CENTER
		button.add_theme_font_size_override("font_size", Palette.FS_SM)
		button.add_theme_stylebox_override("normal", _btn_style(Color(Palette.RAISED, 0.75)))
		button.pressed.connect(func() -> void: _build_leaves(group_name))
		grid.add_child(button)
	_add_close_button()
	size = _fit_size(190.0)


func _build_leaves(group_filter: String) -> void:
	_clear_body()
	_title.text = _target
	if _category_mode and group_filter != "":
		var back_row := HBoxContainer.new()
		back_row.add_theme_constant_override("separation", 6)
		_body.add_child(back_row)
		var back := _btn("‹ 类目", Vector2(64, 26), true)
		back.alignment = HORIZONTAL_ALIGNMENT_CENTER
		back.pressed.connect(func() -> void: _build_categories(_usable_groups()))
		back_row.add_child(back)
		var group_label := Label.new()
		group_label.text = group_filter
		group_label.add_theme_font_size_override("font_size", Palette.FS_SM)
		group_label.add_theme_color_override("font_color", Palette.INK)
		back_row.add_child(group_label)

	var shown_items: Array = []
	for item in _items:
		if not (item is Dictionary):
			continue
		if group_filter != "" and str((item as Dictionary).get("group", "")) != group_filter:
			continue
		shown_items.append(item)
	var first_rule := _first_rule_for(shown_items if not shown_items.is_empty() else _items)
	_rule.text = first_rule
	_rule.visible = first_rule != ""
	var last_group := ""
	var deny_text := ""
	for item in shown_items:
		var entry: Dictionary = item
		var key := str(entry.get("key", ""))
		var label := str(entry.get("label", key))
		var rule := str(entry.get("rule", ""))
		var group := str(entry.get("group", ""))
		var disabled := bool(entry.get("disabled", false))
		if not _category_mode and group != "" and group != last_group:
			last_group = group
			var head := Label.new()
			head.text = group
			head.add_theme_font_size_override("font_size", Palette.FS_XS)
			head.add_theme_color_override("font_color", Palette.MUTED)
			_body.add_child(head)
		var row_h := 30.0 if _category_mode else 24.0
		var button := _btn(label, Vector2(0, row_h))
		button.tooltip_text = key
		if disabled:
			button.disabled = true
			button.modulate = Color(1, 1, 1, 0.55)
			if deny_text == "":
				deny_text = "%s 不可选：本时段不适用%s" % [label, ("（%s）" % rule if rule != "" else "")]
		else:
			button.pressed.connect(func() -> void: item_chosen.emit(key))
		_body.add_child(button)
	_deny.text = deny_text
	_deny.visible = deny_text != ""
	_add_close_button()
	var min_w := 180.0 if _category_mode else 250.0
	size = _fit_size(min_w)


func _add_close_button() -> void:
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


func _fit_size(min_width: float) -> Vector2:
	reset_size()
	var need := _card.get_combined_minimum_size()
	return Vector2(clampf(maxf(need.x, min_width), min_width, 340.0), need.y)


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
