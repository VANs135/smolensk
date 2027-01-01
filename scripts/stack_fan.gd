extends RefCounted

## 同格地面堆叠扇面布局（逐条对齐 Web `src/render/stack-fan.ts`）
## 1 枚原尺居中；2 枚左右并排（0.6×原尺）；3/4 枚 2×2 四角（0.52×原尺）。
## 每页 4 枚；第一页展示顶层 4 枚，`+N` 页标显示本页未摆出的枚数。坐标以六角格外接圆半径为单位。

const PAGE_SIZE := 4
const TOKEN_INSET_RATIO := 0.94
const HIT_SCREEN_PX := 24.0

## 下标 = 本页枚数（0–4）；元素是 [dx, dy]（以 radius 为单位）
const POSITIONS := [
	[],
	[[0.0, 0.0]],
	[[-0.36, 0.0], [0.36, 0.0]],
	[[-0.31, -0.31], [0.31, -0.31], [0.0, 0.31]],
	[[-0.31, -0.31], [0.31, -0.31], [-0.31, 0.31], [0.31, 0.31]],
]
const SIZE_RATIOS := [1.0, 1.0, 0.6, 0.52, 0.52]


static func page_count(total: int) -> int:
	return maxi(1, int(ceil(float(total) / float(PAGE_SIZE))))


static func normalize_page(page: int, total: int) -> int:
	return clampi(page, 0, page_count(total) - 1)


## 原尺算子边长（世界像素）：与 Web `TOKEN_SIZE_PX` 同式
static func token_size(hex_radius: float) -> float:
	# Web: (HEX_ROW_SPACING_PX * 2 * 0.94) / (1 + sqrt(3))；HEX_ROW_SPACING_PX = hex_radius * sqrt(3)
	return (hex_radius * sqrt(3.0) * 2.0 * TOKEN_INSET_RATIO) / (1.0 + sqrt(3.0))


## 堆叠绘制顺序（小在先、大在后）：地面战斗/非战斗 2，基地 1，其余 0。
## Godot 实体没有 projectsZoc/noncombatKind，按 kind 分档；同档保持原顺序（稳定排序）。
static func fan_order(entities: Array) -> Array:
	var indexed: Array = []
	for i in entities.size():
		var entity: Dictionary = entities[i]
		var pr := 0
		match str(entity.get("kind", "")):
			"ground":
				pr = 2
			"base":
				pr = 1
			_:
				pr = 0
		indexed.append({"i": i, "p": pr})
	indexed.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		if int(a["p"]) == int(b["p"]):
			return int(a["i"]) < int(b["i"])
		return int(a["p"]) < int(b["p"]))
	var out: Array = []
	for item in indexed:
		out.append(int(item["i"]))
	return out


## 生成某格某页的布局。
## 返回：{page, page_count, total, visible, slots:[{index, x, y, size}], badge:{x,y,radius}|null}
## slots 的 x/y 是左上角（世界坐标）；index 是传入 entities 数组的下标。
static func layout(center: Vector2, hex_radius: float, total: int, page: int, order: Array) -> Dictionary:
	var pc := page_count(total)
	var p := normalize_page(page, total)
	var page_start := p * PAGE_SIZE
	var visible := mini(PAGE_SIZE, total - page_start)
	var base_size := token_size(hex_radius)
	var size_px := base_size * float(SIZE_RATIOS[visible])
	var pos_arr: Array = POSITIONS[visible]
	var slots: Array = []
	# Web：order 切片 [total-pageStart-visible, total-pageStart)，第一页展示顶层若干枚
	var slice_from := total - page_start - visible
	if slice_from < 0:
		slice_from = 0
	for k in visible:
		var order_pos := slice_from + k
		var arr_index := page_start + k
		if order_pos >= 0 and order_pos < order.size():
			arr_index = int(order[order_pos])
		elif order_pos >= 0 and order_pos < total:
			arr_index = order_pos
		var dx := float(pos_arr[k][0]) * hex_radius
		var dy := float(pos_arr[k][1]) * hex_radius
		slots.append({
			"index": arr_index,
			"x": center.x + dx - size_px * 0.5,
			"y": center.y + dy - size_px * 0.5,
			"size": size_px,
		})
	var badge = null
	if pc > 1:
		badge = {
			"x": center.x + 0.8 * hex_radius,
			"y": center.y,
			"radius": 0.16 * hex_radius,
			"text": "+%d" % (total - visible),
		}
	return {
		"page": p,
		"page_count": pc,
		"total": total,
		"visible": visible,
		"slots": slots,
		"badge": badge,
	}


static func inside_counter(point: Vector2, center: Vector2, size_px: float) -> bool:
	return absf(point.x - center.x) <= size_px * 0.5 and absf(point.y - center.y) <= size_px * 0.5


static func hit_test(lay: Dictionary, point: Vector2, scale: float = 1.0) -> Dictionary:
	var badge = lay.get("badge", null)
	if badge is Dictionary:
		var bcenter := Vector2(float(badge["x"]), float(badge["y"]))
		if point.distance_to(bcenter) <= float(badge["radius"]):
			return {"kind": "page", "next_page": (int(lay["page"]) + 1) % int(lay["page_count"])}
	var slots: Array = lay.get("slots", [])
	var nearest: Dictionary = {}
	var min_distance := INF
	for i in range(slots.size() - 1, -1, -1):
		var slot: Dictionary = slots[i]
		var size_px := float(slot["size"])
		var center := Vector2(float(slot["x"]), float(slot["y"])) + Vector2(size_px * 0.5, size_px * 0.5)
		if inside_counter(point, center, size_px):
			return {"kind": "slot", "index": int(slot["index"])}
		var hit_size := maxf(size_px, HIT_SCREEN_PX / maxf(scale, 0.01))
		if inside_counter(point, center, hit_size):
			var d := point.distance_to(center)
			if d < min_distance:
				nearest = {"kind": "slot", "index": int(slot["index"])}
				min_distance = d
	return nearest
