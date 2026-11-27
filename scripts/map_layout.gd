class_name MapLayout
extends RefCounted

## 地图版式（Godot 端）——逐条对齐 D:\OCS\smolensk\src\render\map-layout.ts 与 engine/hex-geometry.ts
##
## 唯一来源是标定数据本身，本文件不另造尺寸：
##   x = originX + (col − 1) · hexWidthPx                       （向右＝向东）
##   s = originY − row · hexHeightPx − (偶列 ? hexHeightPx/2 : 0) （向南为正）
## 地图扫描图的像素坐标即标定坐标，故整幅地图按像素 1:1 铺放，无需逐格对齐。
##
## 朝向（用户裁定 2026-09-13：上北下南左西右东）：行号增大 → s 减小 → 越靠北；
## 画布 y 与 s 同向（都向南为正），故直接平移，**不再翻转**，否则整幅地图南北颠倒。

const CONFIG_PATH := "res://data/map-config.json"
const LAYERS_PATH := "res://data/map-layers.json"

var origin_x := 0.0
var origin_y := 0.0
var col_spacing := 0.0
var row_spacing := 0.0
var inradius := 0.0
var radius := 0.0

var col_start := 0
var col_end := 0
var row_start := 0
var row_end := 0

## Vector2i(col,row) -> 格心（标定坐标，像素）
var hex_centers := {}
## Vector2i(col,row) -> 地形名（map-layers.hexes.terrain）
var hex_terrain := {}
## 图内格数量（应为 2156）
var hex_count := 0


static func load_from_disk() -> MapLayout:
	var layout := MapLayout.new()
	layout._load()
	return layout


func _load() -> void:
	var cfg: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(CONFIG_PATH))
	if cfg.is_empty():
		push_error("[MapLayout] map-config.json 解析失败")
		return
	var geometry: Dictionary = cfg["geometry"]
	origin_x = float(geometry["originX"])
	origin_y = float(geometry["originY"])
	col_spacing = float(geometry["hexWidthPx"])
	row_spacing = float(geometry["hexHeightPx"])
	inradius = row_spacing / 2.0
	radius = row_spacing / sqrt(3.0)

	var bounds: Dictionary = cfg["bounds"]
	col_start = int(bounds["colStart"])
	col_end = int(bounds["colEnd"])
	row_start = int(bounds["rowStart"])
	row_end = int(bounds["rowEnd"])

	# 与 hex-geometry.ts 同规：只认 flat + even-q，换标定必须重做邻格表，宁可在导入期炸
	if str(cfg["orientation"]) != "flat" or str(cfg["offset"]) != "even-q":
		push_error("[MapLayout] 不支持的网格标定：orientation=%s / offset=%s" % [cfg["orientation"], cfg["offset"]])
		return

	var layers: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(LAYERS_PATH))
	if layers.is_empty():
		push_error("[MapLayout] map-layers.json 解析失败")
		return
	for hex in (layers["hexes"] as Array):
		var key := Vector2i(int(hex["col"]), int(hex["row"]))
		hex_centers[key] = center(key.x, key.y)
		hex_terrain[key] = str(hex.get("terrain", ""))
	hex_count = hex_centers.size()


func is_even_column(col: int) -> bool:
	return posmod(col, 2) == 0


func center(col: int, row: int) -> Vector2:
	var y := origin_y - float(row) * row_spacing - (inradius if is_even_column(col) else 0.0)
	return Vector2(origin_x + float(col - 1) * col_spacing, y)


## flat-top 顶点：自正右方起逆时针 60° 一份（y 向下为正，故取 −sin）
func corners(center_point: Vector2) -> PackedVector2Array:
	var points := PackedVector2Array()
	for i in 6:
		var angle := PI / 3.0 * float(i)
		points.append(center_point + Vector2(radius * cos(angle), -radius * sin(angle)))
	return points


func has_hex(key: Vector2i) -> bool:
	return hex_centers.has(key)


func label_of(key: Vector2i) -> String:
	var terrain := str(hex_terrain.get(key, ""))
	return "%d.%d%s" % [key.x, key.y, (" · " + terrain) if terrain != "" else ""]


## 点 → 最近格心（闭式反解，不遍历 2156 格）；判据与 map-layout.ts 的 hitTestHex 一致：
## 密铺下最近格心的 Voronoi 胞即该格，故只需「最近格心在图内」+「距离 ≤ 外接半径」两道。
func nearest_hex(point: Vector2) -> Dictionary:
	var approx_col := int(round((point.x - origin_x) / col_spacing)) + 1
	var best_key := Vector2i(-9999, -9999)
	var best_distance := INF
	for col in [approx_col - 1, approx_col, approx_col + 1]:
		var offset := inradius if is_even_column(col) else 0.0
		var approx_row := int(round((origin_y - offset - point.y) / row_spacing))
		for row in [approx_row - 1, approx_row, approx_row + 1]:
			var key := Vector2i(col, row)
			if not has_hex(key):
				continue
			var distance := center(key.x, key.y).distance_to(point)
			if distance < best_distance:
				best_distance = distance
				best_key = key
	if best_key.x == -9999:
		return {"ok": false, "hex": Vector2i.ZERO, "distance": INF}
	if best_distance > radius * 1.000001:
		return {"ok": false, "hex": Vector2i.ZERO, "distance": best_distance}
	return {"ok": true, "hex": best_key, "distance": best_distance}


## 图幅范围（标定坐标），由格清单归纳，削角与半格自动正确
func board_rect() -> Rect2:
	var min_x := INF
	var min_y := INF
	var max_x := -INF
	var max_y := -INF
	for key in hex_centers:
		var point: Vector2 = hex_centers[key]
		min_x = min(min_x, point.x - radius)
		max_x = max(max_x, point.x + radius)
		min_y = min(min_y, point.y - radius)
		max_y = max(max_y, point.y + radius)
	return Rect2(Vector2(min_x, min_y), Vector2(max_x - min_x, max_y - min_y))
