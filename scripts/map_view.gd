extends Node2D

## 斯摩棱斯克地图视图（桥接版）
## 左：地图扫描图 + 2156 格标定网格；右：由活引擎喂来的棋子与状态
## 数据来源：地图与格网来自 res://data（标定封版），棋子来自 engine_bridge 拉取的 observation.entities

const MAP_PATH := "res://assets/map/Smolensk-map-011717.png"
const COUNTER_DIR := "res://assets/counters"

var layout: MapLayout
var cam: Camera2D
var counters_layer: Node2D
var grid_layer: Node2D
var overlay_layer: Node2D
var bridge: Node

var hover_label: Label
var status_label: Label
var bridge_label: Label
var panel: Control

var selected := Vector2i(-9999, -9999)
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

	var map_sprite := Sprite2D.new()
	map_sprite.texture = load(MAP_PATH)
	map_sprite.centered = false
	add_child(map_sprite)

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
	if overlay_layer != null:
		overlay_layer.queue_redraw()


func _build_hud() -> void:
	var ui := CanvasLayer.new()
	add_child(ui)

	# 半透明白底，避免地图底纹吃掉文字
	var top_bg := ColorRect.new()
	top_bg.color = Color(1.0, 1.0, 1.0, 0.72)
	top_bg.position = Vector2(8, 6)
	top_bg.size = Vector2(600, 66)
	ui.add_child(top_bg)

	hover_label = _make_label(ui, Vector2(18, 12), 20, Color(0.05, 0.05, 0.05))
	hover_label.text = "格 —"
	status_label = _make_label(ui, Vector2(18, 42), 16, Color(0.12, 0.12, 0.12))
	status_label.text = "滚轮缩放 · 中键/右键拖拽 · 左键选格 · R 刷新"
	bridge_label = _make_label(ui, Vector2(18, 856), 15, Color(0.25, 0.25, 0.25))
	bridge_label.text = "引擎：未连接"

	panel = preload("res://scripts/action_panel.gd").new()
	panel.position = Vector2(1124, 6)
	panel.size = Vector2(468, 860)
	ui.add_child(panel)
	panel.candidate_chosen.connect(_on_candidate_chosen)
	panel.checkpoint_requested.connect(_on_checkpoint_requested)
	panel.restore_requested.connect(_on_restore_requested)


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
	var aircraft: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/aircraft.json"))
	for entry in (aircraft.get("aircraft", []) as Array):
		var images2: Dictionary = entry.get("images", {})
		var front2 = images2.get("front", null)
		if front2 != null:
			counter_files["%s|%s" % [entry.get("side", ""), entry.get("aircraftId", "")]] = str(front2)
	print("[MapView] 算子图索引 %d 条" % counter_files.size())


func _on_observation(obs: Dictionary, cand: Array) -> void:
	observation = obs
	candidates = cand
	obs_ready = true
	obs_version += 1
	_place_counters(obs.get("entities", []))
	bridge_label.text = "引擎：已连接 pid=%d · 协议 ocs-train-stdio/1 · 候选 %d" % [bridge.proc_pid, candidates.size()]
	status_label.text = "T%s · %s · %s · 当前方 %s · 棋子 %d 枚（缺图 %d）" % [
		str(obs.get("turn", "?")), str(obs.get("phase", "?")), str(obs.get("segment", "")),
		str(obs.get("activeSide", "?")), counter_count, missing_counters,
	]
	_refresh_panel()


func _place_counters(entities: Array) -> void:
	for child in counters_layer.get_children():
		child.queue_free()
	entities_by_hex.clear()
	dump_chips.clear()
	labels_by_id.clear()
	counter_count = 0
	missing_counters = 0
	for entity in entities:
		labels_by_id[str(entity.get("id", ""))] = str(entity.get("label", ""))
		if entity.get("hex", null) == null:
			continue
		var key := Vector2i(int(entity["hex"]["col"]), int(entity["hex"]["row"]))
		if not entities_by_hex.has(key):
			entities_by_hex[key] = []
		entities_by_hex[key].append(entity)
	for key in entities_by_hex:
		var stack: Array = entities_by_hex[key]
		var base: Vector2 = layout.hex_centers.get(key, layout.center(key.x, key.y))
		var dump_index := 0
		for index in stack.size():
			var entity: Dictionary = stack[index]
			# 补给堆在 OCS 里是筹码不是算子，没有 operator 图，单独画
			if str(entity.get("kind", "")) == "dump":
				dump_chips.append({
					"pos": base + Vector2(-26.0 + dump_index * 26.0, 34.0),
					"text": "%sSP" % str(entity.get("sp", "?")),
				})
				dump_index += 1
				continue
			# 空军基地：引擎不给 libraryId，按 level 取中立机场标记图（Neutral_Airbase_1..3）
			if str(entity.get("kind", "")) == "base":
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
			var file := str(counter_files.get("%s|%s" % [entity.get("side", ""), entity.get("libraryId", "")], ""))
			if file == "":
				missing_counters += 1
				continue
			# 中立条目（机场/中立补给）图在 markers 目录，不在 side 目录
			var path := ""
			for sub in [str(entity.get("side", "")), "markers"]:
				var candidate := "%s/%s/%s" % [COUNTER_DIR, sub, file]
				if ResourceLoader.exists(candidate):
					path = candidate
					break
			if path == "":
				missing_counters += 1
				continue
			var sprite := Sprite2D.new()
			sprite.texture = load(path)
			sprite.centered = true
			# 同格多子：斜向错开，后画的在上（OCS 堆叠惯例的简化版）
			sprite.position = base + Vector2(index * 3.0, index * 3.0)
			sprite.scale = Vector2.ONE * 0.94
			counters_layer.add_child(sprite)
			counter_count += 1
	_redraw_layers()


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


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var button: int = (event as InputEventMouseButton).button_index
		if button == MOUSE_BUTTON_WHEEL_UP and event.pressed:
			zoom_at(get_global_mouse_position(), 1.12)
			return
		if button == MOUSE_BUTTON_WHEEL_DOWN and event.pressed:
			zoom_at(get_global_mouse_position(), 1.0 / 1.12)
			return
		if button == MOUSE_BUTTON_MIDDLE or button == MOUSE_BUTTON_RIGHT:
			dragging = event.pressed
			return
		if button == MOUSE_BUTTON_LEFT and event.pressed:
			var hit := layout.nearest_hex(get_global_mouse_position())
			selected = hit["hex"] if hit["ok"] else Vector2i(-9999, -9999)
			_refresh_panel()
			_redraw_layers()
	if event is InputEventMouseMotion:
		var motion := event as InputEventMouseMotion
		if dragging:
			cam.position -= motion.relative / cam.zoom.x
		else:
			var hit2 := layout.nearest_hex(get_global_mouse_position())
			hover = hit2["hex"] if hit2["ok"] else Vector2i(-9999, -9999)
			hover_label.text = ("格 %s" % layout.label_of(hover)) if layout.has_hex(hover) else "格 —（图外/留白）"
			_redraw_layers()


func _unhandled_key_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		if (event as InputEventKey).keycode == KEY_R and bridge != null:
			bridge.request({"type": "observe"})


func zoom_at(anchor: Vector2, factor: float) -> void:
	var old_zoom := cam.zoom.x
	var new_zoom := clampf(old_zoom * factor, 0.04, 8.0)
	cam.zoom = Vector2(new_zoom, new_zoom)
	cam.position = anchor - (anchor - cam.position) * (old_zoom / new_zoom)
	_redraw_layers()


func _refresh_panel() -> void:
	var lines := PackedStringArray()
	var title := "未选择格"
	if layout.has_hex(selected):
		var stack: Array = entities_by_hex.get(selected, [])
		title = "格 %s · %d 枚" % [layout.label_of(selected), stack.size()]
		for entity in stack:
			var extra := ""
			if entity.get("steps", null) != null:
				extra += "  步=%s" % str(entity["steps"])
			if entity.get("mode", null) != null:
				extra += "  %s" % str(entity["mode"])
			if entity.get("airStatus", null) != null:
				extra += "  %s" % str(entity["airStatus"])
			lines.append("%s · %s%s" % [str(entity.get("kind", "")), str(entity.get("label", "")), extra])
	if panel != null:
		panel.set_labels(labels_by_id)
		panel.refresh(title, lines, candidates, last_status)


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


func _on_restore_requested() -> void:
	if bridge == null:
		return
	bridge.request({"type": "restore"})
	last_status = "已回退到最近存档点"


func _on_step_result(info: Dictionary, action_key: String) -> void:
	var ok := bool(info.get("ok", true))
	var rule = info.get("rule", null)
	var reason = info.get("reason", null)
	last_status = "上一步 %s · %s%s" % [
		action_key if action_key != "" else str(info.get("executedKey", "")),
		"OK" if ok else "被拒",
		("" if rule == null else " · 规则 %s" % str(rule)),
	]
	if reason != null and str(reason) != "":
		last_status += " · %s" % str(reason)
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
