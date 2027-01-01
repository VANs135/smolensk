extends Node2D

const Palette = preload("res://scripts/palette.gd")

## 绘制层：mode="grid" 画六角格网；mode="overlay" 画可达格、选中/悬停环、堆叠角标、补给筹码
## 分层的理由：Node2D 父节点的 _draw 永远在子节点之下，所以格网、棋子、覆盖层必须拆成三个兄弟节点各自绘制
## 配色一律取 Palette（与 web 版 tokens.css / MAP_PALETTE 同源）

var view: Node2D
var mode := "grid"


func _draw() -> void:
	if view == null or view.layout == null:
		return
	match mode:
		"grid":
			_draw_grid()
		"facts":
			_draw_control_markers()
		_:
			_draw_overlay()


func _draw_grid() -> void:
	var grid_color := Color(Palette.GRID, 0.85)
	for key in view.layout.hex_centers:
		var points: PackedVector2Array = view.layout.corners(view.layout.hex_centers[key])
		points.append(points[0])
		draw_polyline(points, grid_color, 1.0, true)


## 专规 5.0c 胜利格归属：地图事实层，画在格网之上、算子之下（web 版同族：不可选中、不进命中测试）
## 尺寸取 web 的 HEX_CHIP_SIZE_RATIO = 0.28（相对六角格外接圆半径），居中压在该格
func _draw_control_markers() -> void:
	if view.control_markers.is_empty():
		return
	var side_px: float = view.layout.radius * 0.28
	for marker in view.control_markers:
		var hex: Vector2i = marker.get("hex", Vector2i(-9999, -9999))
		if not view.layout.has_hex(hex):
			continue
		var side := str(marker.get("side", ""))
		var texture = view.control_textures.get(side, null)
		var center: Vector2 = view.layout.hex_centers[hex]
		if texture is Texture2D:
			draw_texture_rect(texture, Rect2(center - Vector2(side_px, side_px) / 2.0, Vector2(side_px, side_px)), false)
		else:
			# 没贴图时退成色块（web 版同样有这个兜底），不静默丢标记
			var fill := Palette.BLOCKED if side == "soviet" else Palette.TEAL
			draw_rect(Rect2(center - Vector2(side_px, side_px) / 2.0, Vector2(side_px, side_px)), fill)
			draw_rect(Rect2(center - Vector2(side_px, side_px) / 2.0, Vector2(side_px, side_px)), Color.WHITE, false, 1.0)


func _draw_overlay() -> void:
	var zoom: float = maxf(view.cam.zoom.x, 0.02)
	var font := ThemeDB.fallback_font

	# 敌方占据格（走不进去）：淡红底
	for hex in view.move_enemy:
		if not view.layout.has_hex(hex):
			continue
		var blocked: PackedVector2Array = view.layout.corners(view.layout.hex_centers[hex])
		draw_colored_polygon(blocked, Color(Palette.BLOCKED, 0.14))

	# 可达格（引擎 move.reachableHexes）：绿底 + 绿边，与 web 版"可达＝绿"一致
	for hex in view.move_reachable:
		if not view.layout.has_hex(hex):
			continue
		var reachable: PackedVector2Array = view.layout.corners(view.layout.hex_centers[hex])
		draw_colored_polygon(reachable, Color(Palette.REACHABLE, 0.26))
		reachable.append(reachable[0])
		draw_polyline(reachable, Color(Palette.REACHABLE, 0.95), 2.2 / zoom, true)

	# 圈内数字＝累计 MP（6.1a）：引擎给的原值，0.5 的半步也照写，不在本地做取整
	for hex2 in view.move_reachable:
		if not view.layout.has_hex(hex2) or not view.move_mp.has(hex2):
			continue
		var mp: float = float(view.move_mp[hex2])
		var text := ("%d" % int(mp)) if is_equal_approx(mp, round(mp)) else ("%.1f" % mp)
		var at: Vector2 = view.layout.hex_centers[hex2] + Vector2(-9.0, 17.0)
		draw_string(font, at, text, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color(Palette.INK, 0.85))

	# 悬停预演路径（引擎给的推荐路线，web 版 dragPath 同口径）：绿线 + 终点小圆
	if view.path_preview.size() >= 2:
		var points := PackedVector2Array()
		for step in view.path_preview:
			if view.layout.has_hex(step):
				points.append(view.layout.hex_centers[step])
		if points.size() >= 2:
			draw_polyline(points, Color(Palette.REACHABLE, 0.95), 2.6 / zoom, true)
			draw_circle(points[points.size() - 1], 5.0 / zoom, Color(Palette.REACHABLE, 0.95))
			draw_circle(points[points.size() - 1], 8.0 / zoom, Color(Palette.REACHABLE, 0.3))

	# 选中/悬停环（线宽按缩放补偿，保证屏幕上始终约 2–3 像素）
	if view.layout.has_hex(view.selected):
		var sel: PackedVector2Array = view.layout.corners(view.layout.hex_centers[view.selected])
		sel.append(sel[0])
		draw_polyline(sel, Color(Palette.HIGHLIGHT, 0.95), 3.0 / zoom, true)
	if view.layout.has_hex(view.hover):
		var hov: PackedVector2Array = view.layout.corners(view.layout.hex_centers[view.hover])
		hov.append(hov[0])
		draw_polyline(hov, Color(0.95, 0.78, 0.35, 0.9), 2.0 / zoom, true)

	# C 阶段目标圈：9.1b 可选防御格（红，只在 combat.combat 段有效）/ 10.0 可起炮击的目标格（琥珀）
	# 两者都是引擎投出的"这一格现在能点"，本端只画圈，判不判得成由 step 回包说了算
	if str(view.observation.get("segment", "")) == "combat.combat":
		for hex_t in view.combat_adjacent:
			if not view.layout.has_hex(hex_t):
				continue
			var ring: PackedVector2Array = view.layout.corners(view.layout.hex_centers[hex_t])
			ring.append(ring[0])
			draw_polyline(ring, Color(Palette.BLOCKED, 0.95), 2.6 / zoom, true)
	for hex_b in view.barrage_entry:
		if not view.layout.has_hex(hex_b):
			continue
		var ring2: PackedVector2Array = view.layout.corners(view.layout.hex_centers[hex_b])
		ring2.append(ring2[0])
		draw_polyline(ring2, Color(Palette.HIGHLIGHT, 0.75), 2.0 / zoom, true)
	if view.layout.has_hex(view.barrage_target):
		var ring3: PackedVector2Array = view.layout.corners(view.layout.hex_centers[view.barrage_target])
		ring3.append(ring3[0])
		draw_polyline(ring3, Color(Palette.HIGHLIGHT, 0.95), 3.2 / zoom, true)

	# 统一候选高亮（Web `highlightHexes` 同口径）：所有引擎给的带格候选先描一圈细青线，
	# 可选/已选/不可选再用下面的专用色环与徽标区分；不只靠颜色，徽标带动作字
	for hex_c in view.candidate_outline:
		if not view.layout.has_hex(hex_c):
			continue
		var ring_c: PackedVector2Array = view.layout.corners(view.layout.hex_centers[hex_c])
		ring_c.append(ring_c[0])
		draw_polyline(ring_c, Color(Palette.TEAL, 0.72), 1.6 / zoom, true)

	# 目标格动作徽标：候选自带六角格（建造/爆破/炮击/战斗/补给的落点），点该格即下发
	for key in view.hex_actions:
		var badge_hex: Vector2i = key
		if not view.layout.has_hex(badge_hex):
			continue
		var badge_list: Array = view.hex_actions[key]
		var badge_center: Vector2 = view.layout.hex_centers[badge_hex]
		var box_radius := 13.0 / zoom
		var box_center := badge_center + Vector2(0.0, -box_radius * 1.3)
		var rect := Rect2(box_center - Vector2(box_radius, box_radius), Vector2(box_radius * 2.0, box_radius * 2.0))
		draw_rect(rect, Color(Palette.PANEL, 0.92))
		draw_rect(rect, Color(Palette.HIGHLIGHT, 0.95), false, 1.4 / zoom)
		var kind := str((badge_list[0] as Dictionary).get("family", ""))
		var text: String = view.action_badge_text(kind)
		if badge_list.size() > 1:
			text += str(badge_list.size())
		draw_string(font, box_center + Vector2(-box_radius, box_radius * 0.42), text,
			HORIZONTAL_ALIGNMENT_CENTER, box_radius * 2.0, 15, Palette.HIGHLIGHT)

	# 选择集金框（Web `stackSelection` 同口径）：选中格内 belong to selection_ids 的算子各描一圈
	# 堆叠扇面的槽位坐标与绘制共用 map_view.stack_views
	for hex_s in view.stack_views:
		var sv: Dictionary = view.stack_views[hex_s]
		var lay: Dictionary = sv.get("layout", {})
		var ents: Array = sv.get("entities", [])
		if ents.is_empty():
			continue
		for slot in (lay.get("slots", []) as Array):
			var idx := int(slot.get("index", -1))
			if idx < 0 or idx >= ents.size():
				continue
			var eid := str((ents[idx] as Dictionary).get("id", ""))
			if not view.selection_ids.has(eid):
				continue
			var ss := float(slot.get("size", 0.0))
			if ss <= 0.0:
				continue
			var rect_s := Rect2(Vector2(float(slot["x"]), float(slot["y"])), Vector2(ss, ss))
			draw_rect(rect_s, Color(Palette.HIGHLIGHT, 0.95), false, 2.6 / zoom)
			draw_rect(rect_s.grow(2.0 / zoom), Color(Palette.HIGHLIGHT, 0.35), false, 1.0 / zoom)

	# 非地面算子（空军等）若被选中：在它的矩形上同样画金框
	for eid_x in view.extra_counter_views:
		if not view.selection_ids.has(str(eid_x)):
			continue
		var ev: Dictionary = view.extra_counter_views[eid_x]
		var rect_x: Rect2 = ev["rect"]
		draw_rect(rect_x, Color(Palette.HIGHLIGHT, 0.95), false, 2.6 / zoom)
		draw_rect(rect_x.grow(2.0 / zoom), Color(Palette.HIGHLIGHT, 0.35), false, 1.0 / zoom)

	# 堆叠页标：>4 枚时显示 `+N`（本页未摆出的枚数），位置/半径与 stack_fan.layout 同源
	for key_b in view.stack_views:
		var svb: Dictionary = view.stack_views[key_b]
		var lb: Dictionary = svb.get("layout", {})
		var badge = lb.get("badge", null)
		if not (badge is Dictionary):
			continue
		var bc := Vector2(float(badge["x"]), float(badge["y"]))
		var br := float(badge["radius"])
		draw_circle(bc, br, Color(Palette.INK, 0.92))
		draw_arc(bc, br, 0.0, TAU, 24, Color(Palette.HIGHLIGHT, 0.95), 1.4 / zoom, true)
		draw_string(font, bc + Vector2(-br, br * 0.42), str(badge.get("text", "+N")),
			HORIZONTAL_ALIGNMENT_CENTER, br * 2.0, int(maxf(11.0 / zoom, 11.0)), Color("#f8f5ee"))

	# 补给堆筹码（引擎只给 sp，没有算子图）
	for chip in view.dump_chips:
		var pos: Vector2 = chip["pos"]
		var rect := Rect2(pos - Vector2(21, 10), Vector2(42, 20))
		draw_rect(rect, Color(Palette.INK, 0.92))
		draw_rect(rect, Color("#c9a227", 0.95), false, 1.0 / zoom)
		draw_string(font, pos + Vector2(-17, 7), str(chip["text"]),
			HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color("#f8f5ee"))




