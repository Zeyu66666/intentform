# G4 学科配图 24 类标准模板 + 12 类 CUSTOM 样张自动化导出报告（2026-12-01）

## 1. 总览指标

- 标准模板覆盖：**24 / 24**（`M01–M08`、`P01–P09`、`C01–C07`）
- 正向用例（每类 1 代表 + 1 变参）：**48 / 48** 通过
- 负向反例（每类 1 越界/学科矛盾）：**24 / 24** 被 `validateFigureSpec` 精准拦截（`ok: false`）
- `CUSTOM` 长尾组合图（数学 4 / 物理 4 / 化学 4）：**12 / 12** 通过
- 确定性复验：全部 60 次正向上下文 `renderFigureSpec` 二次调用逐字节一致（100%）
- 净室与白底高对比检查：全部通过（白底 `#ffffff`、高对比墨色 `#111827`、体积 `< 128 KiB`、节点数 `<= 800`）
- 平均冷渲染耗时：**0.54 ms**（最大 4.03 ms）
- 3 科打印样卷 `.docx`：已生成 `g4-sample-exam-3subjects.docx`（380383 字节，含 M08 / P05 / C02 光栅化 PNG）
- 3 科打印样卷 `.pdf`：已生成 `g4-sample-exam-3subjects.pdf`（791049 字节，Chrome CDP A4 矢量/PNG 印刷排版）

> 说明：本报告仅记录脚本自动化校验与渲染度量，不包含外部人工审阅签名。

## 2. 24 类标准模板逐类校验与对比度指标

| 模板 | 学科 | 名称 | 代表/变参 | 反例拦截码 | 代表耗时 (ms) | 代表/变参 SVG 字节 | 节点数 (代表/变参) | 线宽范围 (px) | 白底/对比度 | 学科规则覆盖 |
| --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- |
| M01 | 数学 | 二次函数图像 | PASS / PASS | `E_FIG_QUADRATIC_A_ZERO` (ok:false) | 1.51 | 11860 / 10266 | 64 / 55 | 0.9–3.5 | #ffffff / #111827 | 开口/顶点/双根/对称轴/y截距及顶点视口约束 |
| M02 | 数学 | 一次与分段函数 | PASS / PASS | `E_FIG_SEGMENT_INVALID` (ok:false) | 1.01 | 8718 / 7546 | 59 / 53 | 0.9–3.5 | #ffffff / #111827 | 分段定义域不重叠与空心/实心端点区分 |
| M03 | 数学 | 指数与对数 | PASS / PASS | `E_FIG_EXPONENT_LOG_BASE` (ok:false) | 2.99 | 15021 / 12059 | 73 / 64 | 0.9–3.5 | #ffffff / #111827 | 底数 |base-1|>=0.05、对数定义域 x>shiftX 与渐近线 |
| M04 | 数学 | 正弦与余弦 | PASS / PASS | `E_FIG_TRIG_INVALID` (ok:false) | 4.03 | 14649 / 9957 | 65 / 51 | 0.9–3.5 | #ffffff / #111827 | π 刻度采样 >=160 点、振幅 |amplitude|>=0.1 |
| M05 | 数学 | 圆锥曲线 | PASS / PASS | `E_FIG_CONIC_PARAMS` (ok:false) | 1.69 | 10311 / 8509 | 57 / 49 | 0.9–3.5 | #ffffff / #111827 | 椭圆/双曲线 b 必填、抛物线 p 必填及焦点准线一致 |
| M06 | 数学 | 三角形与辅助线 | PASS / PASS | `E_FIG_DEGENERATE_TRIANGLE` (ok:false) | 0.97 | 3061 / 2798 | 18 / 20 | 1.3–3.5 | #ffffff / #111827 | 非退化三角形（面积>=0.25 且三边>=0.5）与垂足/角标 |
| M07 | 数学 | 圆与切线 | PASS / PASS | `E_FIG_CIRCLE_REF` (ok:false) | 0.44 | 2938 / 2367 | 19 / 17 | 1.3–3.5 | #ffffff / #111827 | 点标签唯一且弦/切线/圆心角引用必须在 points 中声明 |
| M08 | 数学 | 立体几何线框 | PASS / PASS | `E_FIG_SOLID_LABELS` (ok:false) | 0.86 | 3315 / 4757 | 25 / 34 | 1.5–3.5 | #ffffff / #111827 | 3D 正交投影隐藏棱虚线区分与顶点标签唯一性 |
| P01 | 物理 | 基础串并联电路 | PASS / PASS | `E_FIG_CIRCUIT_TOPOLOGY` (ok:false) | 0.51 | 4812 / 5058 | 34 / 44 | 1.7–3.6 | #ffffff / #111827 | 器件标签唯一且并联拓扑至少 2 个支路器件 |
| P02 | 物理 | 混联与测量电路 | PASS / PASS | `E_FIG_CIRCUIT_TOPOLOGY` (ok:false) | 0.94 | 5028 / 5407 | 39 / 44 | 1.8–3.5 | #ffffff / #111827 | 电阻标签唯一且 series_parallel 至少 2 个电阻 |
| P03 | 物理 | 斜面与受力分析 | PASS / PASS | `E_FIG_CUSTOM_FORCE_ANGLE` (ok:false) | 0.61 | 8326 / 5544 | 66 / 45 | 1.1–3.5 | #ffffff / #111827 | 斜面受力标签不重名且 custom 方向必给角度 |
| P04 | 物理 | 杠杆与定滑轮 | PASS / PASS | `E_FIG_LEVER_ARMS` (ok:false) | 0.41 | 4019 / 3612 | 29 / 32 | 1.1–3.5 | #ffffff / #111827 | 杠杆两侧力臂 leftArm/rightArm 必为正值 |
| P05 | 物理 | 薄透镜成像光路 | PASS / PASS | `E_FIG_OPTICS_AT_FOCUS` (ok:false) | 0.67 | 4909 / 4816 | 34 / 33 | 1.2–3.5 | #ffffff / #111827 | 薄透镜高斯公式 1/v=1/f-1/u 且禁止凸透镜成实像时 u≈f |
| P06 | 物理 | 反射与折射 | PASS / PASS | `E_FIG_TOTAL_INTERNAL_REFLECTION` (ok:false) | 0.71 | 4136 / 3937 | 29 / 27 | 1–3.5 | #ffffff / #111827 | 斯涅尔折射定律与全反射临界角 (n1/n2)sinθ<0.999 |
| P07 | 物理 | 运动图像 | PASS / PASS | `E_FIG_MOTION_TIME_ORDER` (ok:false) | 0.78 | 9262 / 7467 | 64 / 50 | 0.9–3.5 | #ffffff / #111827 | 时间坐标 t 严格递增与 v-t 面积位移阴影 |
| P08 | 物理 | 磁场方向 | PASS / PASS | `E_FIG_MAGNETIC_PARAMS` (ok:false) | 0.68 | 4415 / 1979 | 36 / 15 | 1–3.5 | #ffffff / #111827 | 通电直导线电流方向必填及 hideFieldDirection 防泄题模式 |
| P09 | 物理 | 液体压强与浮力 | PASS / PASS | `E_FIG_FLUID_DUPLICATE` (ok:false) | 0.53 | 8426 / 5753 | 70 / 48 | 1–3.5 | #ffffff / #111827 | 受力符号与深度标尺标签唯一性 |
| C01 | 化学 | 过滤装置 | PASS / PASS | `E_FIG_FILTER_NO_ROD` (ok:false) | 0.49 | 5493 / 4950 | 38 / 35 | 1–3.5 | #ffffff / #111827 | 标准过滤必含玻璃棒引流（纠错演示须显式 allowErrorDemo） |
| C02 | 化学 | 蒸馏装置 | PASS / PASS | `E_FIG_DISTILL_THERMOMETER` (ok:false) | 0.94 | 9105 / 9621 | 71 / 74 | 0.9–3.5 | #ffffff / #111827 | 温度计水银球位置（branch）与冷凝水流向（下进上出）校验 |
| C03 | 化学 | 滴定装置 | PASS / PASS | `E_FIG_TITRATION_READING` (ok:false) | 0.59 | 10118 / 10094 | 79 / 79 | 0.9–3.5 | #ffffff / #111827 | 开启放大刻度（showZoomScale）时读数 readingMl 必填 |
| C04 | 化学 | 气体收集装置 | PASS / PASS | `E_FIG_GAS_TUBE_DEPTH` (ok:false) | 0.24 | 3377 / 4202 | 23 / 29 | 1.1–6.5 | #ffffff / #111827 | 排空气法导气管必须伸至集气瓶底部（deep） |
| C05 | 化学 | 基础分离与浓缩 | PASS / PASS | `E_FIG_SEPARATION_LAYERS` (ok:false) | 0.30 | 6660 / 6017 | 44 / 42 | 1.1–3.5 | #ffffff / #111827 | 分液装置上下层液体标签不得重名 |
| C06 | 化学 | 简单有机结构式 | PASS / PASS | `E_FIG_ORGANIC_CHAIN` (ok:false) | 0.69 | 4183 / 6330 | 22 / 33 | 1.6–3.5 | #ffffff / #111827 | custom_chain 必须提供碳原子数 customCarbons∈[1,6] |
| C07 | 化学 | 离子与粒子示意 | PASS / PASS | `E_FIG_PARTICLE_REACTION` (ok:false) | 0.78 | 16274 / 7876 | 91 / 45 | 1.2–3.5 | #ffffff / #111827 | 单容器粒子 symbol 唯一、总数<=24 且 reaction 模式必给 afterSpecies |

## 3. 12 类 CUSTOM 长尾组合图样张指标

| 编号 | 学科 | 场景名称 | 坐标系 | 原语数 | 渲染耗时 (ms) | SVG 字节 | 节点数 | 线宽范围 (px) | 状态 |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| CUSTOM-M1 | 数学 | 反比例函数与矩形面积模型 | `cartesian` | 7 | 1.70 | 13716 | 64 | 0.9–3.5 | PASS |
| CUSTOM-M2 | 数学 | 抛物线与一次直线交点封闭区域 | `cartesian` | 5 | 0.38 | 12282 | 65 | 0.9–3.5 | PASS |
| CUSTOM-M3 | 数学 | 圆内接四边形与外角定理 | `canvas` | 10 | 0.20 | 4442 | 22 | 1.2–3.5 | PASS |
| CUSTOM-M4 | 数学 | 直角梯形动点路径与轨迹弧 | `canvas` | 7 | 0.08 | 2745 | 15 | 1.3–3.5 | PASS |
| CUSTOM-P1 | 物理 | 凸透镜与平面镜双段组合光路 | `canvas` | 9 | 0.29 | 4728 | 32 | 1.2–3.5 | PASS |
| CUSTOM-P2 | 物理 | 三棱镜色散偏折与凹透镜发散组合 | `canvas` | 8 | 0.12 | 3674 | 25 | 1.5–3.5 | PASS |
| CUSTOM-P3 | 物理 | 斜面-定滑轮-弹簧复合力学系统 | `canvas` | 8 | 0.08 | 4270 | 29 | 1.4–3.5 | PASS |
| CUSTOM-P4 | 物理 | 惠斯通电桥非平衡测量电路 | `canvas` | 13 | 0.24 | 8303 | 63 | 1.2–3.5 | PASS |
| CUSTOM-C1 | 化学 | 制气-洗气除杂-干燥-收集尾气串联装置 | `canvas` | 9 | 0.11 | 4989 | 35 | 1.2–3.5 | PASS |
| CUSTOM-C2 | 化学 | 双烧杯铜锌原电池与盐桥装置 | `canvas` | 8 | 0.12 | 4872 | 33 | 1.2–3.5 | PASS |
| CUSTOM-C3 | 化学 | 电解水双试管装置 | `canvas` | 8 | 0.09 | 5101 | 36 | 1.2–3.5 | PASS |
| CUSTOM-C4 | 化学 | 强酸滴定弱碱 pH 突变曲线 | `cartesian` | 7 | 0.13 | 11469 | 69 | 0.9–3.5 | PASS |
