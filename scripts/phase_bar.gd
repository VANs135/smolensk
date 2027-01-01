extends Control

const Palette = preload("res://scripts/palette.gd")

## 阶段条：回合 / 阶段（中文 + 引擎原值）/ 当前方 / 推进主按钮 / 操作日志尾
## 只用 observation 里现成的字段（turn / phase / segment / activeSide / advanceAvailable / awaitingPrompt），
## 不在本地推演阶段顺序：按钮可用性完全由引擎候选里有没有 advance 决定。

signal advance_requested()
signal refresh_requested()
signal legend_requested()
signal help_requested()
signal panel_toggle_requested()
## 图层开关（照 web 的 `wb__mapbar` 那排小勾选）：扫描图 / 网格
signal layer_toggled(key: String, on: bool)

const PHASE_LABELS := {
	"setup": "初设",
	"aircraftRefit": "飞机整备",
	"reinforcement": "增援",
	"movement": "移动",
	"supply": "补给",
	"reaction": "反应",
	"explosion": "爆破",
	"combat": "战斗",
	"exploitation": "扩张",
	"cleanUp": "收尾",
	"weather": "天气",
	"gameEnd": "结算",
}

const SEGMENT_LABELS := {
	"movement.modeAndMovement": "换模式与移动",
	"movement.barrage": "炮击准备",
	"supply.recovery": "补给回收",
	"supply.check": "补给检定",
	"reaction.movement": "反应移动",
	"reaction.barrage": "反应炮击",
	"combat.barrage": "炮击段",
	"combat.combat": "战斗段",
	"exploitation.movement": "扩张移动",
	"exploitation.barrage": "扩张炮击",
	"exploitation.combat": "扩张战斗",
	"reinforcement.arrival": "增援到场",
	"reinforcement.replRoll": "补充兵检定",
	"reinforcement.rebuild": "重建",
	"aircraftRefit.refit": "整备",
	"setup.deploy": "部署",
}

const SIDE_LABELS := {"axis": "轴心", "soviet": "苏军", "": "—"}

var _title: Label
var _sub: Label
var _side: Label
var _advance: Button
var _log: Label
var _history: Array = []


func _ready() -> void:
	# 通栏：照 web 的 `wb__mapbar` —— 一整条浅纸底横贯窗口顶部，下缘 1px 分隔线
	var bg := ColorRect.new()
	bg.color = Color(Palette.PANEL, 0.96)
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var line := ColorRect.new()
	line.color = Palette.LINE
	line.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	line.offset_top = -1
	line.offset_bottom = 0
	add_child(line)

	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 14)
	margin.add_theme_constant_override("margin_right", 14)
	margin.add_theme_constant_override("margin_top", 7)
	margin.add_theme_constant_override("margin_bottom", 6)
	add_child(margin)

	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 3)
	margin.add_child(column)

	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	column.add_child(row)

	var left := VBoxContainer.new()
	left.add_theme_constant_override("separation", 0)
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(left)

	_title = _label(Palette.FS_LG, Palette.INK)
	left.add_child(_title)
	_sub = _label(Palette.FS_XS, Palette.MUTED)
	left.add_child(_sub)

	# 图层开关（web 同一排小勾选；关掉扫描图只剩格网与格号，是排障时唯一参照）
	for spec in [["image", "扫描图"], ["grid", "网格"]]:
		var check := CheckBox.new()
		check.text = str(spec[1])
		check.button_pressed = true
		check.add_theme_font_size_override("font_size", Palette.FS_SM)
		check.add_theme_color_override("font_color", Palette.MUTED)
		check.add_theme_color_override("font_hover_color", Palette.TEAL)
		var layer_key := str(spec[0])
		check.toggled.connect(func(on: bool) -> void: layer_toggled.emit(layer_key, on))
		row.add_child(check)

	_side = _label(Palette.FS_SM, Palette.HIGHLIGHT)
	_side.custom_minimum_size = Vector2(56, 0)
	_side.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	row.add_child(_side)

	var legend := Button.new()
	legend.text = "图例"
	legend.tooltip_text = "TEC 符号说明（数据来自 data/charts-tec.json）"
	legend.custom_minimum_size = Vector2(56, 34)
	legend.add_theme_font_size_override("font_size", Palette.FS_SM)
	legend.add_theme_stylebox_override("normal", _btn_style(Palette.RAISED, 1.0, Palette.PANEL))
	legend.add_theme_stylebox_override("hover", _btn_style(Color(Palette.TEAL, 0.18), 1.0, Palette.PANEL))
	legend.add_theme_stylebox_override("pressed", _btn_style(Color(Palette.TEAL, 0.32), 1.0, Palette.PANEL))
	legend.add_theme_color_override("font_color", Palette.INK)
	legend.add_theme_color_override("font_hover_color", Palette.TEAL)
	legend.pressed.connect(func() -> void: legend_requested.emit())
	row.add_child(legend)

	# G-5：顶栏补「帮助」「侧栏」入口（触屏/鼠标也能开合，不必依赖 ? / H 键盘）
	for spec in [
		["帮助", "快捷键与操作说明（?）", func() -> void: help_requested.emit()],
		["侧栏", "折叠 / 展开右侧会话与候选面板（H）", func() -> void: panel_toggle_requested.emit()],
	]:
		var tool := Button.new()
		tool.text = str(spec[0])
		tool.tooltip_text = str(spec[1])
		tool.custom_minimum_size = Vector2(56, 34)
		tool.add_theme_font_size_override("font_size", Palette.FS_SM)
		tool.add_theme_stylebox_override("normal", _btn_style(Palette.RAISED, 1.0, Palette.PANEL))
		tool.add_theme_stylebox_override("hover", _btn_style(Color(Palette.TEAL, 0.18), 1.0, Palette.PANEL))
		tool.add_theme_stylebox_override("pressed", _btn_style(Color(Palette.TEAL, 0.32), 1.0, Palette.PANEL))
		tool.add_theme_color_override("font_color", Palette.INK)
		tool.add_theme_color_override("font_hover_color", Palette.TEAL)
		var cb: Callable = spec[2]
		tool.pressed.connect(cb)
		row.add_child(tool)

	_advance = Button.new()
	_advance.text = "推进阶段 ▸"
	_advance.custom_minimum_size = Vector2(104, 34)
	_advance.add_theme_stylebox_override("normal", _btn_style(Palette.TEAL, 1.0, Palette.PANEL))
	_advance.add_theme_stylebox_override("hover", _btn_style(Palette.TEAL.darkened(0.15), 1.0, Palette.PANEL))
	_advance.add_theme_stylebox_override("pressed", _btn_style(Palette.INK, 1.0, Palette.PANEL))
	_advance.add_theme_stylebox_override("disabled", _btn_style(Palette.LINE, 1.0, Palette.RAISED))
	_advance.add_theme_color_override("font_color", Palette.PANEL)
	for state in ["font_hover_color", "font_pressed_color"]:
		_advance.add_theme_color_override(state, Palette.PANEL)
	_advance.add_theme_color_override("font_disabled_color", Palette.MUTED)
	_advance.pressed.connect(func() -> void: advance_requested.emit())
	row.add_child(_advance)

	_log = _label(Palette.FS_XS, Palette.MUTED)
	_log.custom_minimum_size = Vector2(0, 15)
	_log.clip_text = true
	_log.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	column.add_child(_log)


func _btn_style(fill: Color, border: float, font_bg: Color) -> StyleBoxFlat:
	var box := StyleBoxFlat.new()
	box.bg_color = fill
	box.border_color = Palette.LINE
	box.set_border_width_all(int(border))
	box.set_corner_radius_all(4)
	box.content_margin_left = 10
	box.content_margin_right = 10
	return box


func _label(size_px: int, color: Color) -> Label:
	var label := Label.new()
	label.add_theme_font_size_override("font_size", size_px)
	label.add_theme_color_override("font_color", color)
	return label


## 每次 observation / step 返回后调用
func sync(observation: Dictionary, candidates: Array, status: String) -> void:
	var turn = observation.get("turn", "?")
	var phase := str(observation.get("phase", ""))
	var segment := str(observation.get("segment", ""))
	var side := str(observation.get("activeSide", ""))
	var phase_cn := str(PHASE_LABELS.get(phase, phase))
	var segment_cn := str(SEGMENT_LABELS.get(segment, segment))

	_title.text = "T%s · %s" % [str(turn), phase_cn]
	_sub.text = "%s（%s）" % [segment_cn, segment] if segment != "" else phase
	_side.text = str(SIDE_LABELS.get(side, side))

	var has_advance := false
	for candidate in candidates:
		if str(candidate.get("key", "")) == "advance":
			has_advance = true
			break
	_advance.disabled = not has_advance
	var advance_available = observation.get("advanceAvailable", null)
	_advance.tooltip_text = "引擎未给出 advance 候选" if not has_advance else "下发 advance（引擎自会判断是否可推进）"
	if advance_available is bool and not bool(advance_available) and not has_advance:
		_advance.text = "本段待处理"
	else:
		_advance.text = "推进阶段 ▸"

	# 盘面提问/等待选项时，把要求如实标出来，避免玩家不知道卡在哪
	# 引擎把 awaiting* 放在 observation.state 里（顶层也可能有旧形态，两处都认）
	var st: Dictionary = observation.get("state", {}) if observation.get("state", {}) is Dictionary else {}
	var prompt = observation.get("awaitingPrompt", st.get("awaitingPrompt", null))
	var raw_options = observation.get("awaitingOptionIds", st.get("awaitingOptionIds", []))
	var options: Array = raw_options if raw_options is Array else []
	if (prompt != null and str(prompt) != "") or not options.is_empty():
		_sub.text += "  ⚠ 待回答：%s（%d 个选项）" % [
			str(prompt if prompt != null and str(prompt) != "" else "盘面提问"), options.size(),
		]
	var over_state: Dictionary = st.get("overstack", {}) if st.get("overstack", {}) is Dictionary else {}
	if bool(st.get("specialPending", false)):
		_sub.text += "  ⚠ 战斗专规待决（9.4）"
	if observation.get("airInterception", null) != null or st.get("airInterception", null) != null:
		_sub.text += "  ⚠ 截击应答待决（14.2f）"
	if bool(observation.get("terminated", false)) or bool(st.get("terminated", false)):
		_sub.text += "  ■ 已终止（5.0a / 5.0b）"
	elif bool(over_state.get("active", false)):
		_sub.text += "  ⚠ 超堆叠（4.8a）"

	if status != "":
		var short := _short(status)
		if _history.is_empty() or str(_history[-1]) != short:
			_history.append(short)
		if _history.size() > 2:
			_history.pop_front()
	_log.text = "▸ " + "  ·  ".join(PackedStringArray(_history)) if not _history.is_empty() else "○ 等待下发动作"


func last_status_line() -> String:
	return _log.text


## 换段中央提示的文本（只做显示：方 · 阶段，取自引擎 observation）
func toast_text(obs: Dictionary) -> String:
	var phase := str(obs.get("phase", ""))
	var side := str(obs.get("activeSide", ""))
	var phase_cn := str(PHASE_LABELS.get(phase, phase))
	var side_cn := str(SIDE_LABELS.get(side, side))
	if phase_cn == "":
		return ""
	return "%s · %s" % [side_cn, phase_cn] if side_cn != "—" else phase_cn


## 阶段条只有一行：把长实体 id 压掉、超长直接省略（完整原文仍在右侧面板）
func _short(text: String) -> String:
	var out := text.replace("u:axis:", "").replace("u:soviet:", "").replace("ax-armor_pz-", "").replace("ax-inf_", "").replace("sv-", "")
	if out.length() > 70:
		out = out.substr(0, 68) + "…"
	return out



