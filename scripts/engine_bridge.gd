extends Node

## 规则内核桥接客户端（Godot → Node）
##
## 复用现有 Web 版工程已有的 stdio 协议 `ocs-train-stdio/1`（D:\OCS\smolensk\scripts\train-stdio.mjs）：
##   Godot 侧 spawn node → 逐行 JSON 收发 → reset 拿到 observation（含 entities 全量棋子供渲染）
## 规则一行不改，Godot 只负责显示；后续交互走 observe / candidates / step 三类命令。
##
## 线程模型：所有管道读写都在工作线程，主线程只通过 call_deferred 收数据，避免冻结画面。

signal observation_ready(observation: Dictionary, candidates: Array)
signal step_result(info: Dictionary, action_key: String)
signal bridge_failed(message: String)
signal bridge_log(message: String)

var config: Dictionary = {}
var stdio_in: FileAccess
var stdio_out: FileAccess
var proc_pid := -1
var hello: Dictionary = {}

var _thread: Thread
var _mutex := Mutex.new()
var _queue: Array = []
var _next_id := 1
var _running := false


func _ready() -> void:
	config = JSON.parse_string(FileAccess.get_file_as_string("res://bridge.config.json"))
	if config.is_empty():
		bridge_failed.emit("bridge.config.json 读取失败")
		return
	config = _resolve_runtime(config)
	_thread = Thread.new()
	request({"type": "reset"})
	_thread.start(_worker)


## 运行时路径解析：**便携包优先**
##
## 项目里带齐 `bin/node.exe` + `engine/train-stdio.mjs` + `engine/training-runner.mjs` 时，
## 一切从项目内取（换台没装 node 的机器也能双击跑，D 阶段验收）；缺任何一件就退回
## `bridge.config.json` 里的开发路径（D:\OCS\smolensk + D:\war game 的 node）。
func _resolve_runtime(base: Dictionary) -> Dictionary:
	var out := base.duplicate()
	var portable := (
		FileAccess.file_exists("res://bin/node.exe")
		and FileAccess.file_exists("res://engine/train-stdio.mjs")
		and FileAccess.file_exists("res://engine/training-runner.mjs")
	)
	if portable:
		out["node_path"] = ProjectSettings.globalize_path("res://bin/node.exe")
		out["engine_dir"] = ProjectSettings.globalize_path("res://engine")
		out["stdio_script"] = "train-stdio.mjs"
		out["bundle"] = "training-runner.mjs"
		out["portable"] = true
	else:
		out["portable"] = false
	return out


func _exit_tree() -> void:
	_mutex.lock()
	_running = false
	_queue.clear()
	_mutex.unlock()
	if _thread != null and _thread.is_started():
		_thread.wait_to_finish()
	if stdio_in != null:
		stdio_in.store_line(JSON.stringify({"type": "close"}))
		stdio_in.flush()


## 主线程调用：入队一条命令，返回它的 id
func request(command: Dictionary) -> int:
	_mutex.lock()
	var id := _next_id
	_next_id += 1
	command["id"] = id
	_queue.append(command)
	_mutex.unlock()
	return id


func _worker() -> void:
	var node_path := str(config["node_path"])
	var engine_dir := str(config["engine_dir"])
	call_deferred("_emit_log", "引擎：%s · node=%s" % ["便携包（项目内 bin+engine）" if bool(config.get("portable", false)) else "开发路径（bridge.config.json）", node_path])
	var args := PackedStringArray([
		engine_dir.path_join(str(config["stdio_script"])),
		"--bundle=" + engine_dir.path_join(str(config["bundle"])),
		"--scenario=" + str(config["scenario"]),
		"--seed=" + str(config["seed"]),
		# 客户端只借候选面驱动（不跑 AI 决策），但引擎按剧本给 AI 档位：
		# baseline 会让「战斗段可选防御格 / 炮击入口」等纯投影整块消失 ⇒ 战役剧本里根本打不了仗。
		# 因此客户端固定请求 full 档位（bridge.config.json 的 profile 可覆盖）。
		"--profile=" + str(config.get("profile", "full")),
	])
	var result := OS.execute_with_pipe(node_path, args, true)
	if result.is_empty() or int(result.get("pid", -1)) <= 0:
		call_deferred("_emit_failure", "无法启动 Node：%s" % node_path)
		return
	# Godot 4.7 的 execute_with_pipe 返回 "stdio"(双向 FileAccess) + "stderr" + "pid"
	var stdio_raw = result.get("stdio", null)
	if not (stdio_raw is FileAccess):
		call_deferred("_emit_failure", "管道创建失败（stdio 类型 %d）" % typeof(stdio_raw))
		return
	stdio_in = stdio_raw
	stdio_out = stdio_raw
	proc_pid = int(result["pid"])
	call_deferred("_emit_log", "Node 已启动 pid=%d" % proc_pid)

	# 第一行固定是 hello
	var first := _read_json()
	if first.get("type", "") == "hello":
		hello = first
		call_deferred("_emit_log", "协议 %s · trainVersion %s" % [first.get("protocol", "?"), str(first.get("trainVersion", "?"))])

	_running = true
	while _running:
		var command: Dictionary = _pop_command()
		if command.is_empty():
			OS.delay_msec(20)
			continue
		stdio_in.store_line(JSON.stringify(command))
		stdio_in.flush()
		var response := _read_json()
		var guard := 0
		while response.get("id", -1) != command["id"] and guard < 8:
			if response.is_empty():
				break
			response = _read_json()
			guard += 1
		if response.is_empty():
			call_deferred("_emit_failure", "引擎返回空响应（命令 %s）" % str(command["type"]))
			break
		call_deferred("_dispatch", response)


func _pop_command() -> Dictionary:
	_mutex.lock()
	var command: Dictionary = {}
	if not _queue.is_empty():
		command = _queue.pop_front()
	_mutex.unlock()
	return command


func _read_json() -> Dictionary:
	if stdio_out == null:
		return {}
	var line := stdio_out.get_line()
	if line == null or line.strip_edges() == "":
		return {}
	var parsed = JSON.parse_string(line)
	if parsed == null or not (parsed is Dictionary):
		return {}
	return parsed


func _dispatch(response: Dictionary) -> void:
	var type := str(response.get("type", ""))
	if type == "error" or response.get("ok", true) == false:
		var message := "引擎报错：%s" % str(response.get("error", {}).get("message", type))
		bridge_failed.emit(message)
		return
	match type:
		"reset", "observe", "step", "restore":
			var observation: Dictionary = response.get("observation", {})
			var candidates: Array = response.get("candidates", [])
			observation_ready.emit(observation, candidates)
			if type == "step" or type == "restore":
				step_result.emit(response.get("info", {}), str(response.get("actionKey", "")))
		"snapshot":
			bridge_log.emit("snapshot 已获取（%d 键）" % response.get("snapshot", {}).size())
		"candidates":
			bridge_log.emit("候选动作 %d 条" % Array(response.get("candidates", [])).size())
		"pong", "close", "checkpoint":
			bridge_log.emit("引擎响应：%s" % type)
		_:
			bridge_log.emit("引擎响应：%s" % type)


func _emit_log(message: String) -> void:
	print("[Bridge] ", message)
	bridge_log.emit(message)


func _emit_failure(message: String) -> void:
	print("[Bridge] 失败：", message)
	bridge_failed.emit(message)
