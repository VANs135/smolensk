extends SceneTree
## 面板文案拼装的离线自检（Godot 侧没有测试框架，这个脚本替它跑几条纯格式化断言）
##
## 运行：Godot_v4.7.2-stable_win64_console.exe --headless --script res://tools/check_panel_text.gd --path E:\godot\Smolensk
## 只校验「把引擎给的 action 摊成人话」这一步，不校验规则（规则由引擎候选与单测守）。

var _fails := 0


func _ok(actual: String, expected: String, label: String) -> void:
	if actual == expected:
		print("✓ ", label)
	else:
		_fails += 1
		print("✗ ", label, "\n   实际: ", actual, "\n   期望: ", expected)


func _init() -> void:
	var PanelScript = load("res://scripts/action_panel.gd")
	var panel = PanelScript.new()
	panel.set_labels({"u-abc-39": "Ru 186 Rifle Div", "u-abc-40": "Ge 43 Pioneer Bn"})

	# 9.6 换行动值单位：名字取引擎标签（含 AR），查不到退回运行时 id
	_ok(
		panel._candidate_text({
			"family": "combatArUnit",
			"key": "combatArUnit:attacker:u:axis:ground:43pio:1",
			"action": {"kind": "combatArUnit", "side": "attacker", "unitId": "u-abc-40"},
		}),
		"换成 Ge 43 Pioneer Bn 担任行动值（9.6）",
		"combatArUnit 文案用运行时 id 查标签"
	)
	panel.set_ar_labels({"u-abc-40": "Ge 43 Pioneer Bn（AR5）"})
	_ok(
		panel._candidate_text({
			"family": "combatArUnit",
			"key": "combatArUnit:attacker:u:axis:ground:43pio:1",
			"action": {"kind": "combatArUnit", "unitId": "u-abc-40"},
		}),
		"换成 Ge 43 Pioneer Bn（AR5） 担任行动值（9.6）",
		"combatArUnit 优先用引擎 arOptions 的 label"
	)

	# 9.10a 撤退组合：两个单位各一条路线 ⇒ 单位名 + 落点
	_ok(
		panel._candidate_text({
			"family": "combatRetreatPaths",
			"key": "combatRetreatPaths:u:soviet:1:10.20|u:axis:2:11.21",
			"action": {
				"kind": "combatRetreatPaths",
				"paths": [
					{"unitId": "u-abc-39", "path": [{"col": 12, "row": 31}, {"col": 11, "row": 30}, {"col": 10, "row": 20}]},
					{"unitId": "u-abc-40", "path": [{"col": 12, "row": 31}, {"col": 11, "row": 21}]},
				],
			},
		}),
		"撤退：Ru 186 Rifle Div → 10.20；Ge 43 Pioneer Bn → 11.21（9.10a）",
		"combatRetreatPaths 按候选组合印单位与落点"
	)

	# 路径为空 ⇒ 不印箭头，至少不崩
	_ok(
		panel._candidate_text({
			"family": "combatRetreatPaths",
			"key": "combatRetreatPaths:u:soviet:1:10.20",
			"action": {"kind": "combatRetreatPaths", "paths": [{"unitId": "u-abc-39", "path": []}]},
		}),
		"撤退：Ru 186 Rifle Div（9.10a）",
		"combatRetreatPaths 空路径不印箭头"
	)

	# 9.10 选项切分：撤退格 / 损失点
	_ok(
		panel._candidate_text({
			"family": "combatOptions",
			"key": "combatOptions:2/1",
			"action": {"kind": "combatOptions", "retreatHexes": 2, "lossPoints": 1},
		}),
		"选项：撤退 2 格 / 损失 1 点",
		"combatOptions 撤退与损失两个数"
	)

	# 9.11a/c 损失分担：改派 / 回到规范分配
	panel.set_loss_labels({"u-abc-40": "Ge 43 Pioneer Bn（AR5）"})
	_ok(
		panel._candidate_text({
			"family": "combatLossTaker",
			"key": "combatLossTaker:canonical",
			"action": {"kind": "combatLossTaker", "unitId": null},
		}),
		"回到规范分配（9.11a）",
		"combatLossTaker 空 id ⇒ 回到规范分配"
	)
	_ok(
		panel._candidate_text({
			"family": "combatLossTaker",
			"key": "combatLossTaker:u:axis:ground:43pio:1",
			"action": {"kind": "combatLossTaker", "unitId": "u-abc-40"},
		}),
		"多受的那一点改派给 Ge 43 Pioneer Bn（AR5）（9.11a）",
		"combatLossTaker 用引擎 swapChoices 的 label"
	)

	# 9.12e 撤退额外损失承受者
	panel.set_extra_loss_labels({"u-abc-39": "Ru 186 Rifle Div"})
	_ok(
		panel._candidate_text({
			"family": "combatExtraLossTaker",
			"key": "combatExtraLossTaker:u:soviet:1",
			"action": {"kind": "combatExtraLossTaker", "unitId": "u-abc-39"},
		}),
		"额外损失改由 Ru 186 Rifle Div 承受（9.12e）",
		"combatExtraLossTaker 用引擎 extraLoss 的 label"
	)

	# F 阶段：右键菜单三步
	panel.set_labels({"u-mwyknc4j-39": "Ge 10.Pz Truck"})
	panel.set_context_menu_labels(
		{
			"move.transportMerge": {"label": "合并 / 拆分运输点数", "rule": "13.2c", "group": "运输"},
			"move.railTransport": {"label": "铁路运输", "rule": "13.3", "group": ""},
		},
		"Ge 10.Pz Truck"
	)
	_ok(
		panel._candidate_text({
			"family": "contextOpen",
			"key": "contextOpen:u:axis:ax-armor_pz-ge-10-pz-truck:1",
			"action": {"kind": "contextOpen", "unitId": "u-mwyknc4j-39"},
		}),
		"点选 Ge 10.Pz Truck（打开右键菜单）",
		"contextOpen 用稳定 id 取单位名"
	)
	_ok(
		panel._candidate_text({
			"family": "contextAct",
			"key": "contextAct:u:axis:ax-armor_pz-ge-10-pz-truck:1:move.transportMerge",
			"action": {"kind": "contextAct", "targetId": "u-mwyknc4j-39", "key": "move.transportMerge"},
		}),
		"【运输】合并 / 拆分运输点数（13.2c）",
		"contextAct 用引擎菜单项的 label/rule/group"
	)
	_ok(
		panel._candidate_text({
			"family": "contextAct",
			"key": "contextAct:u:axis:ax-armor_pz-ge-10-pz-truck:1:move.railTransport",
			"action": {"kind": "contextAct", "targetId": "u-mwyknc4j-39", "key": "move.railTransport"},
		}),
		"铁路运输（13.3）",
		"contextAct 无分组时不印方括号"
	)
	_ok(
		panel._candidate_text({
			"family": "contextClose",
			"key": "contextClose",
			"action": {"kind": "contextClose"},
		}),
		"收起右键菜单（Ge 10.Pz Truck）",
		"contextClose 印菜单目标名"
	)
	# 左键与右键分开：左键那条（unitOpen）给的是"选中并开会话"，不是"打开菜单"
	_ok(
		panel._candidate_text({
			"family": "unitOpen",
			"key": "unitOpen:u:axis:ax-armor_pz-ge-10-pz-truck:1",
			"action": {"kind": "unitOpen", "unitId": "u-mwyknc4j-39"},
		}),
		"选中 Ge 10.Pz Truck（开它的动作会话）",
		"unitOpen 文案与右键菜单分开"
	)

	if _fails == 0:
		print("全部通过")
	else:
		print("失败 %d 条" % _fails)
	quit(0 if _fails == 0 else 1)
