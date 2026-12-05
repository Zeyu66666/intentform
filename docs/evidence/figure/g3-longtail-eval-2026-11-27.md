# G3 模板外长尾 `CUSTOM` 原语 Live 评测与功能交付报告（2026-11-27）

- 对应规划：`d:\project1\图像计划.md`（N-22 · G 计划 v3，阶段 G3）
- 迭代归属：`P51`（提交范围 `af5ab1a`..`a1022a0` 及本阶段实测/夹具/文档同步提交）
- 测试环境：Windows 11 + Node.js `v24.20.0` + `https://api.deepseek.com` / `deepseek-chat`（`figure.v3`）

---

## 1. G3 固定 12 道模板外长尾集 Real API 实测结果

依据《图像计划》§2 与 §7 对 G3 的硬门槛（总计 **≥ 9/12** 且数/物/化三科均 **≥ 2/4**），在 Real DeepSeek 上实跑全部 12 道跨学科复合长尾题（全部命中 `templateId: "CUSTOM"`，100% 通过 `validateFigureSpec`、`validateGeneratedSvg`、零 `NaN`/`Infinity` 与双跑字节级确定性校验）：

- **总通过率**：**12 / 12（100.0%，原始 JSON 见 [g3-longtail-eval-2026-11-27.json](./g3-longtail-eval-2026-11-27.json)）**
- **分科统计**：数学 **4/4**、物理 **4/4**、化学 **4/4**

| 编号 | 学科 | 题目场景 | 模型输出类型 | 原语数 | 图内标注 | SVG 字节 | 上游耗时 | 判定 |
|---|---|---|---|---:|---:|---:|---:|---|
| `LT-M1` | 数学 | 反比例函数与坐标轴围成矩形面积 | `CUSTOM` (`cartesian`) | 15 | 2 | 13,805 B | 1,864 ms | 通过 |
| `LT-M2` | 数学 | 抛物线与直线交点围成封闭区域 | `CUSTOM` (`cartesian`) | 5 | 2 | 11,430 B | 1,491 ms | 通过 |
| `LT-M3` | 数学 | 圆内接四边形与外角 | `CUSTOM` (`canvas`) | 11 | 2 | 4,285 B | 1,720 ms | 通过 |
| `LT-M4` | 数学 | 直角梯形动点路径 | `CUSTOM` (`canvas`) | 11 | 2 | 3,939 B | 1,884 ms | 通过 |
| `LT-P1` | 物理 | 凸透镜与平面镜双段组合光路（**已录回放**） | `CUSTOM` (`canvas`) | 13 | 3 | 6,581 B | 2,276 ms | 通过 |
| `LT-P2` | 物理 | 三棱镜偏折与凹透镜组合 | `CUSTOM` (`canvas`) | 10 | 2 | 3,678 B | 1,573 ms | 通过 |
| `LT-P3` | 物理 | 斜面滑块-定滑轮-弹簧测力计系统 | `CUSTOM` (`canvas`) | 9 | 3 | 4,228 B | 1,936 ms | 通过 |
| `LT-P4` | 物理 | 惠斯通电桥电路 | `CUSTOM` (`canvas`) | 20 | 3 | 7,106 B | 2,349 ms | 通过 |
| `LT-C1` | 化学 | 制气-洗气除杂-收集串联组合装置 | `CUSTOM` (`canvas`) | 12 | 3 | 4,262 B | 2,035 ms | 通过 |
| `LT-C2` | 化学 | 双烧杯铜锌原电池与盐桥 | `CUSTOM` (`canvas`) | 12 | 3 | 5,152 B | 1,877 ms | 通过 |
| `LT-C3` | 化学 | 电解水双试管装置 | `CUSTOM` (`canvas`) | 12 | 3 | 5,540 B | 1,809 ms | 通过 |
| `LT-C4` | 化学 | 强酸滴定曲线与变色点 | `CUSTOM` (`cartesian`) | 5 | 3 | 10,542 B | 1,794 ms | 通过 |

> `LT-P1` 实录夹具哈希 `c8a813e5abe0250341acb798419e7ef691c2fc674508c039b171906b2337c20c` 已合入 `fixtures/replays/`，全仓 `check-fixtures.ts` 共 **21/21** 全部通过。

---

## 2. G3 五大工程能力落地核对

1. **受约束长尾原语引擎（`server/src/figure/render-custom.ts`）**：支持 `cartesian` 与 `canvas` 双坐标系、10 种有界原语（`point`、`segment`、`polyline`、`circle`、`arc`、`curve`、`rect`、`angle_mark`、`component`、`note`）与 18 类理化器材部件；任意组合均经 `validateFigureSpec` + `validateGeneratedSvg` 双门禁与 `maxRunning=1, maxWaiting=4` 队列隔离。
2. **独立确定性重渲染端点（`POST /api/forms/:id/figure/render`）**：参数轻调、图内标注增改与配方恢复走独立纯 JSON 路由，不触发大模型调用，严格校验 `owner`、`CSRF`、`baseVersionId`（409）、`itemId`（404）与 `validateFigureSpec`（422）。
3. **跨会话图形配方持久化（`form_figure_recipes` + `/figure/recipes`）**：`CREATE TABLE IF NOT EXISTS` 幂等建表，教师端采用 PNG 时自动保存可恢复配方，支持列表加载（遇坏行安全跳过不阻断显示或出图）、一键恢复继续微调、删除配方不影响已发布图片；`PUT` 严格拦截外表单 `assetId`（400），学生 `/f/:slug` 响应绝对隔离教师配方与标注草稿。
4. **图内坐标约束中文标注（`layoutInFigureAnnotations`）**：前端支持纯 HTML `<span ...>` 实时叠加编辑预览与白底 Canvas 圆角胶囊合成导出（自动边距夹紧与防重叠纵向错开），零 `dangerouslySetInnerHTML`，严守生产 CSP `img-src 'self' data:`。
5. **当前草稿缺图清单与有限批量候选（`MissingFigureBatchPanel.tsx` + `web/src/figure/batch.ts`）**：按当前编辑草稿列出缺图题，上限 **5 题/批**，支持随停取消与单题独立失败/澄清隔离，生成后留在教师端逐题预览采用。
