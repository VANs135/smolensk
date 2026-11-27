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
	if mode == "grid":
		_draw_grid()
	else:
		_draw_overlay()


func _draw_grid() -> void:
	var grid_color := Color(Palette.GRID, 0.85)
	for key in view.layout.hex_centers:
		var points: PackedVector2Array = view.layout.corners(view.layout.hex_centers[key])
		points.append(points[0])
		draw_polyline(points, grid_color, 1.0, true)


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

	# 选中/悬停环（线宽按缩放补偿，保证屏幕上始终约 2–3 像素）
	if view.layout.has_hex(view.selected):
		var sel: PackedVector2Array = view.layout.corners(view.layout.hex_centers[view.selected])
		sel.append(sel[0])
		draw_polyline(sel, Color(Palette.HIGHLIGHT, 0.95), 3.0 / zoom, true)
	if view.layout.has_hex(view.hover):
		var hov: PackedVector2Array = view.layout.corners(view.layout.hex_centers[view.hover])
		hov.append(hov[0])
		draw_polyline(hov, Color(0.95, 0.78, 0.35, 0.9), 2.0 / zoom, true)

	# 堆叠角标：同格超过 2 枚时标出总数，否则只看得到最上面一枚
	for key in view.entities_by_hex:
		var count: int = view.entities_by_hex[key].size()
		if count <= 2:
			continue
		var center: Vector2 = view.layout.hex_centers.get(key, view.layout.center(key.x, key.y))
		var radius := 11.0 / zoom
		var anchor := center + Vector2(-radius * 2.4, -radius * 2.4)
		draw_circle(anchor, radius, Color(Palette.INK, 0.9))
		draw_arc(anchor, radius, 0.0, TAU, 24, Color(Palette.RAISED, 0.95), 1.0 / zoom, true)
		draw_string(font, anchor + Vector2(-radius, radius * 0.36), str(count),
			HORIZONTAL_ALIGNMENT_CENTER, radius * 2.0, int(maxf(11.0 / zoom, 11.0)), Color("#f8f5ee"))

	# 补给堆筹码（引擎只给 sp，没有算子图）
	for chip in view.dump_chips:
		var pos: Vector2 = chip["pos"]
		var rect := Rect2(pos - Vector2(21, 10), Vector2(42, 20))
		draw_rect(rect, Color(Palette.INK, 0.92))
		draw_rect(rect, Color("#c9a227", 0.95), false, 1.0 / zoom)
		draw_string(font, pos + Vector2(-17, 7), str(chip["text"]),
			HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color("#f8f5ee"))




