# Prompt 链证据总索引

## 12 月 18 日独立开发分支

从 `07351dc` 建立 `codex/intentform-phase2-review`。[本轮可见对话](./P100/raw-20261218-codex.jsonl)按发言编号核对。用户确定方向、约束和预算，程序缺陷由开发复测发现。下表按模块记录，共用同一次对话。历史参赛材料仍对应原版本。

| 链 | 内容 | 发言编号 | 实现提交 |
|---|---|---|---|
| [P100](./P100/summary.md) | 只看学生题面后对照答案 | 1 至 13、17 至 18 | `e38b426`、`650cfb9`、`1dbf292`、`59ddd85` |
| [P101](./P101/summary.md) | 最短解法与题设相容性 | 14 至 16 | `b00b5f9`、`2869ebd`、`986817d` |
| [P102](./P102/summary.md) | 教师专用审题入口 | 19 至 25 | `3a1d5e7`、`f5e79f4`、`4c1e8c2` |
| [P103](./P103/summary.md) | 难度分歧和材料缺失 | 22 至 24 | `89f79b9` |
| [P104](./P104/summary.md) | 出题和单题修订的短解检验 | 25 至 26 | `44fc03a` |
| [P105](./P105/summary.md) | 四份有上限的在线对照 | 11 至 12、27 至 36 | `4ce2125`、`918d3b4` |
| [P106](./P106/summary.md) | 基础计算与浏览器验收 | 27 至 30 | `8e0bda0`、`8305640` |
| [P107](./P107/summary.md) | 残卷题号对齐 | 31 至 35 | `3513383`、`56ca7a0` |
| [P108](./P108/summary.md) | 从实卷回归判分格式和跨题提示 | 35 至 37 | `6ea767b`、`d84f1bb`、`cde778a`、`5c7289f` |
| [P109](./P109/summary.md) | 四卷存档、判分与复算 | 原会话与中断后复算 | `8306920`、`d7f44ca`、`a66d055` |
| [P110](./P110/summary.md) | 生成与审题用量 | [DSH P110](./P110/dsh-20261218.jsonl) | `279af76`、`ffc2fd2`、`6edbfb8`、`6bf778c`、`6a78655` |
| [P111](./P111/summary.md) | 等价比例 | [DSH P111](./P110/dsh-20261218.jsonl) | `9bdd3e1` |
| [P112](./P112/summary.md) | 增量审题 | [DSH P112](./P110/dsh-20261218.jsonl) | `38743fc`、`f94ca07`、`6924a12`、`fbc5d22`、`381b1cf` |
| [P113](./P113/summary.md) | 可配置档位与调用上限 | [DSH P113](./P110/dsh-20261218.jsonl) | `270236c`、`b1a6651`、`0a852e2` |
| [P114](./P114/summary.md) | 分批策略与实际拦截 | [DSH P114](./P110/dsh-20261218.jsonl) | `6d9dc7c`、`e1e86fe` |
| [P115](./P115/summary.md) | 缺题定向重试 | [DSH P115](./P110/dsh-20261218.jsonl) | `60366a7` |
| [P116](./P116/summary.md) | 浏览器端到端验收 | [DSH P116](./P110/dsh-20261218.jsonl) | `5af0134`、`97c2cf4` |
| [P117](./P117/summary.md) | 重点抽审 | [DSH P117](./P110/dsh-20261218.jsonl) | `78d7c3c`、`14e2151` |
| [P118](./P118/summary.md) | 截断用量回收 | [DSH P118](./P118/raw-20261218-dsh.md) | `4ea5112` |
| [P119](./P119/summary.md) | 基础题和长解答分批 | [DSH P119](./P119/raw-20261218-dsh.md) | `5c1ec1d` |
| [P120](./P120/summary.md) | 按最短解法命题 | [DSH P120](./P120/raw-20261218-dsh.md) | `91c6b78` |
| [P121](./P121/summary.md) | 数学题捷径复算 | [DSH P121](./P121/raw-20261218-dsh.md) | `fb7bcea`、`88714f9` |
| [P122](./P122/summary.md) | 两轮审题分配推理 | [DSH P122](./P122/raw-20261218-dsh.md) | `13af750` |
| [P123](./P123/summary.md) | 识别电阻约分 | [DSH P123](./P123/raw-20261218-dsh.md) | `4cf4322`、`88714f9` |
| [P124](./P124/summary.md) | 快速档与截断重试 | [DSH P124](./P124/raw-20261218-dsh.md) | `8382cbf` |
| [P125](./P125/summary.md) | 教师按目标加难 | [DSH P125](./P125/raw-20261218-dsh.md) | `5c419a7`、`e36fb47` |
| [P126](./P126/summary.md) | 火山四卷测试夹具与判分复核 | [CLI 四会话](./P126/raw-20261218-cli.jsonl) | `ceabca0` |
| [P127](./P127/summary.md) | 客观题推理强度 | [DSH P127](./P127/raw-20261218-dsh.md) | `6cc5abf`、`25b8697` |
| [P128](./P128/summary.md) | 跨卷重复提醒 | [DSH P128](./P128/raw-20261218-dsh.md) | `f2a014b`、`019adad`、`25b8697` |
| [P129](./P129/summary.md) | 压轴题过度提示 | [DSH P129](./P129/raw-20261218-dsh.md) | `19750e9`、`bdcf546`、`965cfa3`、`25b8697` |
| [P130](./P130/summary.md) | 超长解析保留评分点 | [DSH P130](./P130/raw-20261218-dsh.md) | `19750e9`、`7d04e7e`、`25b8697` |
| [P131](./P131/summary.md) | 火山四卷分批实测 | [16 次 CLI 回执](./P131/raw-20261218-cli.jsonl) | `7de96f4` |
| [P132](./P132/summary.md) | 出卷与重试预算 | [离线对照](../evidence/eval/ark-v14-four.md) | `4124627` |
| [P133](./P133/summary.md) | v15 物理 A 对照 | [可见对话节选](./P133/raw-20261220-visible.md) · [三批 CLI](./P133/raw-20261220-cli.jsonl) | `ad2229c` |
| [P134](./P134/summary.md) | 简答题干无损清理 | [P133 第 8 题](./P133/raw-20261220-cli.jsonl) | `48ad0fc`、`f200203` |
| [P135](./P135/summary.md) | 精简提示及同蓝图复验 | [v16 三批 CLI](./P135/raw-20261220-cli.jsonl) | `f200203`、`77db4b7`、`eaf944e`、`cbe0552`、`cd52062` |
| [P136](./P136/summary.md) | 本地审题提醒与发布判分 | [教师校订数据](../evidence/eval/physics-v16-edited.json) | `2eae556`、`eaf944e`、`75581ca` |
| [P137](./P137/summary.md) | 停止截断后多余的自动修复 | [离线截断测试](../../eval/generation-budget.test.mjs) | `977b6a8`、`4d01b62` |
| [P138](./P138/summary.md) | 按题分配压轴构造 | [对话节选](./P138/raw-20261220-visible.md) · [复测标准](../evidence/eval/challenge-v17-criteria.md) | `9e1304d`、`3811695` |
| [P139](./P139/summary.md) | 从物理题面复算解题捷径 | [物理旧题回归](../../eval/physics-budget.test.mjs) | `d71d500` |
| [P140](./P140/summary.md) | 规划、独立复核与重点抽审 | [抽审顺序](../../web/src/panels/review-sample.ts) | `170b3f7`、`81230da` |
| [P141](./P141/summary.md) | 用四次首稿核对质量和推理开销 | [四次 CLI 回执](./P141/raw-20261220-cli.jsonl) · [验算](../../eval/challenge-v17.test.mjs) | `3821b25`、`3811695` |
| [P142](./P142/summary.md) | 校订专项卷和师生隔离 | [校订题发布测试](../../eval/challenge-publish.test.mjs) | `b5d47bb` |
| [P143](./P143/summary.md) | 让换题保留具体修订要求 | [教师端回归](../../web/src/panels/PaperReview.test.ts) | `bf69697` |
| [P144](./P144/summary.md) | 从首稿问题修正出题与换题 | [两科双档回放](../../eval/challenge-v17.test.mjs) | `ad74ea4` |
| [P145](./P145/summary.md) | 识别被拆成小问的建模步骤 | [经营题反例](../../packages/schema/src/review-challenge.test.ts) · [浏览器摘要](../evidence/browser-20261220.json) | `e8502db`、`69acb43` |
| [P146](./P146/summary.md) | 官方 API 在线规划、整卷与费用 | [可见对话](./P146/raw-20261220-visible.md) · [请求复核](../../eval/live-v18.mjs) | `f2b1db1`、`b48fbd2` |
| [P147](./P147/summary.md) | 限定压轴证明范围和实验模型 | [实测蓝图离线重组](../../eval/live-v19.test.mjs) | `68f06d5` |
| [P148](./P148/summary.md) | 校订试卷和两卷判分 | [发布测试](../../eval/live-publish.test.mjs) · [校订卷](../evidence/eval/live-v18-edited.json) | `2fe2e07` |
| [P149](./P149/summary.md) | 匀速功率辨模捷径 | [本地检查](../../packages/schema/src/review-challenge.ts) · [浏览器复验](../evidence/browser-v19-20261220.json) | `9c449ad`、`980e9d7` |
| [P150](./P150/summary.md) | 规划时比较决定性步骤 | [规划提示](../../packages/llm/src/plan.ts) | `7bf22c5` |
| [P151](./P151/summary.md) | 同卷数值替换与跨考点重题 | [反例与题号](../../packages/schema/src/review-repeats.test.ts) | `0c0411c` |
| [P152](./P152/summary.md) | 压轴构造和实际换题版本 | [换题请求](../../packages/llm/src/regenerate-items.test.ts) | `d3b55c7` |
| [P153](./P153/summary.md) | 普通题考法和跨批提示 | [题位考法](../../packages/llm/src/item-variety.ts) | `4e3c310` |
| [P154](./P154/summary.md) | 同一教师相邻试卷的设问对照 | [隔离与并发](../../server/src/paper-history.test.ts) | `8c086e9` |
| [P155](./P155/summary.md) | 功率计的误差基准 | [计量反例](../../packages/schema/src/review-assumptions.test.ts) | `4ca47f5` |
| [P156](./P156/summary.md) | 数学示范卷与边界复算 | [数学示范题](../evidence/eval/variety-math.json) | `5d8259f` |
| [P157](./P157/summary.md) | 物理示范卷与实验辨模 | [物理示范题](../evidence/eval/variety-physics.json) | `64d0b09` |
| [P158](./P158/summary.md) | 出站请求、发卷判分与浏览器复验 | [浏览器复验](../evidence/browser-v21-20261220.json) | `e610857`、`57391ec` |
| [P159](./P159/summary.md) | 三种重复结构及适用边界 | [结构判断](../../packages/schema/src/review-structured.ts) | `dd28a1b` |
| [P160](./P160/summary.md) | 额外四份旧记录的首测及复测 | [冻结首测](../evidence/eval/variety-transfer-dd28a1b.jsonl) | `8740748`、`caad4ac`、`e978ce6` |
| [P161](./P161/summary.md) | 四轮普通题与压轴考法轮换 | [四轮验证](../../eval/variety-requests.test.mjs) | `d85b0c1` |
| [P162](./P162/summary.md) | 教师指定同构训练时保留解法 | [教师要求](../../packages/llm/src/item-variety.test.ts) | `2a46f02` |
| [P163](./P163/summary.md) | 按实际规划动作分配各题考法 | [题位验证](../../eval/variety-v22.test.mjs) | `c740ff3` |
| [P164](./P164/summary.md) | 恒力运动和五组记录的压轴边界 | [边界验算](../../eval/variety-boundaries.test.mjs) | `79e00b3` |
| [P165](./P165/summary.md) | 单道压轴首轮精简提示 | [首轮与重试](../../eval/variety-v22.test.mjs) | `56a26ff` |
| [P166](./P166/summary.md) | 教师指定范围内的同构训练 | [训练范围](../../eval/variety-practice.test.mjs) | `877da94` |
| [P167](./P167/summary.md) | 同一教师连续四轮 HTTP 验收 | [HTTP](../../eval/variety-http.test.mjs) · [浏览器](../evidence/browser-v22-20261221.json) | `370c691`、`2fa2965` |
| [P168](./P168/summary.md) | 题干数值比对保留幂次和下标 | [同卷](../../packages/schema/src/review-repeats.test.ts) · [上卷](../../server/src/paper-history.test.ts) | `dd4d72a` |
| [P169](./P169/summary.md) | 四组独立物理压轴选练 | [四组选练](../../eval/variety-finals.mjs) · [独立验算](../../eval/variety-finals.test.mjs) | `90850c0` |

12 月 21 日 P163 至 P169 接续同一目标。Codex 按用户要求直接实现、审核和提交。`3915218` 归档[桌面可见对话节选](./P163/raw-20261221-visible.md)和[四轮离线对照](../evidence/eval/variety-20261221.md)。节选保留 28 条发言，替换两处本机路径，无 Claude Code 或 DSH 原始会话导出。旧题回放、四组原创选练和真实规划分开记录。本轮没有新增模型消费。

## 12 月 22 日严重缺陷修复

P170 至 P184 接续 12 月 21 日最终审查。用户要求实际修复，Codex 直接编码、复测和提交。共享[桌面可见对话节选](./P170/raw-20261222-visible.md)，共 26 条，无 Claude Code 或 DSH 原始会话导出。`0860d0d` 归档[修复验收](../evidence/eval/final-fixes-20261222.md)和[专项数据](../evidence/eval/final-fixes-20261222.json)。[浏览器记录](../evidence/browser-fixes-20261222.json)对应 `306246c`。全程离线验证。

| 链 | 内容 | 回归测试 | 实现提交 |
|---|---|---|---|
| [P170](./P170/summary.md) | 生产构建与首位教师 | [测试](../../eval/deployment.test.mjs) | `a464b04` |
| [P171](./P171/summary.md) | 旧看板修改开关时保留收卷状态 | [测试](../../server/src/settings-route.test.ts) | `12e2e46` |
| [P172](./P172/summary.md) | 保存、撤销、重做和发布的事务保护 | [测试](../../eval/form-concurrency.test.mjs) | `0abc95b` |
| [P173](./P173/summary.md) | 长时间作答续期和防重复计分 | [测试](../../eval/submit-renewal.test.mjs) | `5145276` |
| [P174](./P174/summary.md) | 同一网络下名单成员的提交限流 | [测试](../../eval/classroom-network.test.mjs) | `cce0239` |
| [P175](./P175/summary.md) | 已交成员身份保护 | [测试](../../server/src/roster-route.test.ts) | `02bf450` |
| [P176](./P176/summary.md) | 历史版本的答卷入口和批改 | [测试](../../server/src/analytics-route.test.ts) | `38dfaa7` |
| [P177](./P177/summary.md) | 单位、化学式和数学分组判分 | [测试](../../packages/schema/src/grading-boundaries.test.ts) | `54d93b5` |
| [P178](./P178/summary.md) | 不可作答填空与整卷提交容量 | [测试](../../eval/fill-publication.test.mjs) | `b22e642` |
| [P179](./P179/summary.md) | 付费规划、搜索和生成的访问校验 | [测试](../../eval/paid-access.test.mjs) | `124d8e2` |
| [P180](./P180/summary.md) | 单次出题请求上限 | [测试](../../packages/llm/src/usage-generate.test.ts) | `92afd5c` |
| [P181](./P181/summary.md) | 核对化学式和学生响应检查的回归测试 | [测试](../../eval/challenge-publish.test.mjs) | `559ca33` |
| [P182](./P182/summary.md) | 演示初始化不再覆盖已有数据 | [测试](../../eval/seed-safety.test.mjs) | `6432280` |
| [P183](./P183/summary.md) | 补齐 Compose 配置传递 | [测试](../../eval/deployment.test.mjs) | `b400be6` |
| [P184](./P184/summary.md) | 阻止生产空库预建公开演示账号 | [测试](../../eval/seed-safety.test.mjs) | `306246c` |

<a id="slim-20261222"></a>

## 12 月 22 日项目瘦身第一、二阶段

以 `b9157fd` 为起点。用户选择保留现有功能和原版介绍，第三阶段交互改版暂停。Codex 直接实现和自测。P185 至 P228 按工作模块划分，共用[39 条可见对话](./P185/raw-20261222-visible.md)。第 3 条授权实施，第 35 条要求继续，第 39 条选择原材料不变。未将模块数计作独立用户对话。

[验收报告](../evidence/eval/slim-20261222.md) · [本轮实测数据](../evidence/eval/slim-20261222.json) · [生产版浏览器记录](../evidence/browser-slim-20261222.json)

| 链 | 范围 | 实施或证据提交 |
|---|---|---|
| [P185](./P185/summary.md) | 清理已结束的评测缓存 | `a02226e` |
| [P186](./P186/summary.md) | 生产构建按需输出源码映射 | `a18cb4a` |
| [P187](./P187/summary.md) | 配图裁剪和刻度格式 | `66162ce` |
| [P188](./P188/summary.md) | 教师草稿与版本快照读取 | `de87a98` |
| [P189](./P189/summary.md) | 整卷与换题参数转换 | `211c063` |
| [P190](./P190/summary.md) | 满分计算与自动判分题型 | `449acac` |
| [P191](./P191/summary.md) | 搜索网址协议检查 | `062b731` |
| [P192](./P192/summary.md) | 导入与导出的 DOCX 文本解码 | `2f681e1` |
| [P193](./P193/summary.md) | 统一模拟配图的成功返回值 | `cbb9697`、`de52979` |
| [P194](./P194/summary.md) | 分离配图契约、数字读取和分科模板 | `85cbf7a`、`4411957`、`9253bd0`、`9f0a3de`、`379fb6e`、`2b15c5f`、`dd8a8c3`、`5a28ddf`、`6ba2a6e`、`da70cde`、`1511f3e`、`0488cd1`、`e38d675` |
| [P195](./P195/summary.md) | 组合图匹配与示例分派 | `d61ef36`、`4cf7758`、`7dd94ee`、`07fddd0`、`4e4e2c6`、`1b17070`、`a550012`、`71c788b`、`7ba641f` |
| [P196](./P196/summary.md) | 配图响应解析和修复流程 | `4dccae9`、`7b4d1b7`、`cbc346b`、`157931e` |
| [P197](./P197/summary.md) | 单位、验算尾句与选项提取 | `1999e6c`、`ea66aa2`、`546f705`、`d8de267`、`fb6a1af`、`596f761`、`2d9f99f` |
| [P198](./P198/summary.md) | 数值声明与末尾等式 | `5762c7e`、`acbc5dd`、`2bc99cc` |
| [P199](./P199/summary.md) | 按题型检查答案自洽 | `acd01cd`、`7b81f61`、`a54aa86` |
| [P200](./P200/summary.md) | 核对响应、判定理由与统计 | `5546667`、`5bc3281`、`e7e933c`、`77fa3f9` |
| [P201](./P201/summary.md) | 图形模板和答案保护 | `307cf64`、`9a48c61`、`15f079b`、`87e95d4`、`30f224b` |
| [P202](./P202/summary.md) | 分科校验与组合图边界 | `272d8f3`、`5a3fd5e`、`354c2b4`、`0990ab1`、`eeffb3b`、`8305787`、`072835e`、`7582dd3`、`e6faf48` |
| [P203](./P203/summary.md) | 蓝图题型与分值分配 | `c6e2e4a`、`3c44a81`、`8f1e8e2` |
| [P204](./P204/summary.md) | 蓝图配图建议与教师覆盖 | `5fd382e`、`e6f1efb`、`58e7d44`、`33b602a`、`d7d19d6` |
| [P205](./P205/summary.md) | 蓝图与成品逐题对照 | `f3f415b`、`1f9d5c6`、`77973e9`、`2ec21ef` |
| [P206](./P206/summary.md) | 逐题规格完整性与配额 | `079bcda`、`f256e94` |
| [P207](./P207/summary.md) | 单流和分批收题 | `7add3f5`、`3adc2b0`、`1528c86` |
| [P208](./P208/summary.md) | 用量累计与回报 | `d4e9842` |
| [P209](./P209/summary.md) | 限轮修复与请求分配 | `19cd56e`、`df4d67c` |
| [P210](./P210/summary.md) | 核对与蓝图偏差事件 | `789a98a`、`c3caef3` |
| [P211](./P211/summary.md) | 建稿快照和晚到配图 | `85d14a2`、`9af0a93`、`28105de`、`69f4a74`、`f5da8eb`、`ef80c3e`、`ffc761a` |
| [P212](./P212/summary.md) | 解析补写与版本冲突 | `b24171f`、`c2fbb8e`、`3ddcd22`、`869d0ef` |
| [P213](./P213/summary.md) | 保存草稿的等待和返回值 | `abd8c54`、`24b31d7` |
| [P214](./P214/summary.md) | 看板设置与单字段保存 | `1ddabf8`、`43f9948`、`a87d1e3`、`c92c6ca` |
| [P215](./P215/summary.md) | 看板统计与补题入口 | `8fc8deb`、`a8eaf86`、`8135288`、`cbd0aae` |
| [P216](./P216/summary.md) | 分版成绩与批改记录 | `6c2877e`、`1eaf77f` |
| [P217](./P217/summary.md) | 生成轮次和共享编辑状态 | `4c310e1`、`e291914`、`19ec306` |
| [P218](./P218/summary.md) | 手动重写和采纳建议答案 | `b171951`、`7e71e48` |
| [P219](./P219/summary.md) | 自动配图与单题重绘 | `1abbb79`、`5676af3` |
| [P220](./P220/summary.md) | 换题、补齐与编辑失效 | `f5c0b32`、`02cd56d`、`4d57219` |
| [P221](./P221/summary.md) | 预览字段与题位重算 | `40aac62`、`2f7c65e` |
| [P222](./P222/summary.md) | 参考卷、卷型与澄清状态 | `bc6f5a8`、`63c7b51` |
| [P223](./P223/summary.md) | 规划、确认和整卷重试 | `f5a702a`、`c181ce5`、`b92f236` |
| [P224](./P224/summary.md) | 移除无调用方的内部实现 | `f291332`、`79d7d11` |
| [P225](./P225/summary.md) | 清理未生效配置与过时说明 | `bca6f95`、`c76e84c` |
| [P226](./P226/summary.md) | 异步等待与草稿上传依赖 | `262c90f`、`3c9eec7`、`5c3bf0b` |
| [P227](./P227/summary.md) | 生产版浏览器与历史缺陷复测 | `94a1e53` |
| [P228](./P228/summary.md) | 单独保存本次验收与旧版指标差异 | `2618630`、`c185cf6` |

## 先前各轮的对话与证据范围

12 月 20 日 P150 至 P162 共用一次提高压轴质量和整卷多样性的请求。Codex 直接修改。[桌面可见对话节选](./P150/raw-20261220-visible.md)按原顺序保留 30 条发言，截至完整测试及 HTTP 通过的更新。没有 Claude Code 或 DSH 原始会话导出。`65fa253` 保存节选和[复测报告](../evidence/eval/variety-20261220.md)。[额外四卷判断口径](../evidence/eval/variety-transfer-criteria.md)在首测前提交，后续修改单列。示范卷由 Codex 编写，未重新消费 API 余额。

12 月 20 日 P146 至 P149 共用本次实卷请求和继续指令。桌面端导出截至本地审题漏报复测前的 18 条可见发言。没有 Claude Code 原始会话导出。[官方实卷报告](../evidence/eval/live-20261220.md)区分 v18 在线用量、v19 离线重组和校订交付。账户信息与预留上限仅在本地核对。

12 月 20 日 P138 至 P145 共用一次用户请求。Codex 直接实现，桌面端仅导出截至经营题反例复测的 17 条可见发言，未包含后续归档、工具输出或最终回复。P141 单独保存四次 CLI 测试夹具任务、回答、会话编号与用量，不含内部推理或凭据。没有 Claude Code 原始会话导出。[压轴专项复测](../evidence/eval/challenge-20261220.md)区分 v17 实测首稿、v18 离线回放和另行校订的交付题。

12 月 20 日 P133 至 P137 由 Codex 直接实现并复核。[物理 A 复测](../evidence/eval/physics-budget-20261220.md)区分 CLI 实测、产品离线回放和交付校订。当前轮次仅归档至本机交卷检查的 16 条可见发言。

P110 至 P117 对应用户追加的第二阶段收尾与成本优化要求。每个功能各开一个 DSH 会话，Codex 审核并负责接线、复验与本地提交。见[成本验收](../evidence/eval/cost-20261218.md)。

P118 至 P125 使用八个独立的 DSH 主机会话，任务与最终答复归档在 `283c1c0`。每项复核记录区分了用户要求、DSH 交接和 Codex 修正。见[四卷离线验收及边界](../evidence/eval/v13-20261218.md)。

P127 至 P130 分四个独立 DSH 会话处理 P126 的四类问题。Codex 审核、接入并提交。[v14 四卷离线对照](../evidence/eval/v14-20261218.md)列出可验证的变化与仍需在线测量的指标。

## 1. 可核查的材料

| 材料 | 编号数 | 覆盖范围 |
|---|---:|---|
| 完整可见对话导出 | 1 | [12 月 15 日重构会话](./P59/raw-20261215-codex.jsonl) · [第 53 条原图](./P59/attachment-053.png) · [核对说明](./P59/summary.md) |
| 提问原文与动作整理稿 | 9 | P00–P05、P09–P11。文件名沿用 raw，具体来源见文件头 |
| 阶段总结 | 48 | P07、P08、P12–P54、P56–P58 |
| 事后按 Git 核对 | 1 | P55，无当时的会话或总结 |
| 共享的 Codex 可见对话节选与分项总结 | 41 | P59–P99。三份节选只覆盖部分发言 |
| 未单独开展 | 1 | P06 |

代码历史、模型回放和开发对话分别说明不同事实。模型的出题记录不能代替 AI 协作过程的对话。历史表保留了当时的描述，旧版本的测试数、视频与配图记录也只对应当时范围。

## 2. 逐链清点（P00–P58）

| 链 | 阶段 / 主题 | 日期 | Git 提交范围（`[Pxx]` 计数） | summary | raw 文件 | 证据强度 | 备注与缺口 |
|---|---|---|---|---|---|---|---|
| `P00` | I0 · 架构约束注入 | 2026-10-26 | `50fdeb5`..`0b45b50`（6） | [summary.md](./P00/summary.md) | [raw-20261026-i0-bootstrap.md](./P00/raw-20261026-i0-bootstrap.md) | 整理稿（提问原文+动作整理） | 文件头注明 DSH 无 `/export` |
| `P01` | I1 · Schema DSL v1 | 2026-10-26 | `9028407`..`6315c9f`（7） | [summary.md](./P01/summary.md) | [raw-20261026-i1-schema.md](./P01/raw-20261026-i1-schema.md) | 整理稿（提问原文+动作整理） | 重点整理稿之一；DSH 无 `/export` |
| `P02` | I2 · 流式生成管线 | 2026-10-26 ~ 27 | `f6d36a0`..`8a8b7bd`（15） | [summary.md](./P02/summary.md) | [raw-20261026-i2-llm.md](./P02/raw-20261026-i2-llm.md) | 整理稿（提问原文+动作整理） | 重点整理稿之一；★录屏；DSH 无 `/export` |
| `P03` | I3 · 生成式 UI | 2026-10-26 | `04c0e6f`..`8368bc8`（8） | [summary.md](./P03/summary.md) | [raw-20261026-i3-web.md](./P03/raw-20261026-i3-web.md) | 整理稿（提问原文+动作整理） | DSH 无 `/export` |
| `P04` | I4 · 闭环数据层与看板 | 2026-10-26 ~ 27 | `c496e4e`..`9fa7475`（24） | [summary.md](./P04/summary.md) | [raw-20261026-i4-server.md](./P04/raw-20261026-i4-server.md) | 整理稿（提问原文+动作整理） | 重点整理稿之一；DSH 无 `/export` |
| `P05` | I6 · 修复环与意图控制量化 | 2026-10-27 | `3cebf94`（`[AI-TEST]`，0 条 `[P05]`） | [summary.md](./P05/summary.md) | [raw-20261027-i6-eval.md](./P05/raw-20261027-i6-eval.md) | 整理稿（提问原文+动作整理） | 提交使用 `[AI-TEST]` 标签；DSH 无 `/export` |
| `P06` | I6 · Prompt v1→v3 | — | —（0） | 缺失 | 缺失 | 缺失 / 未开链 | 目录与文件均未建立（`README.md` 标为未开始） |
| `P07` | R-01/R-02 · 简答分值与人工批改 | 2026-10-27 | `c5c9b88`..`35da74b`（4） | [summary.md](./P07/summary.md) | 缺失 | **仅 summary** | **缺口**：`summary.md` 第 4 行引用 `raw-20261027-p07-short-score.md`，但该文件未落盘 |
| `P08` | R-03（I7 顺延）· 受限 Patch + 撤销 | 2026-10-28 | `d9eb110`..`f519e33`（6） | [summary.md](./P08/summary.md) | 缺失 | **仅 summary** | **显式缺口**：`summary.md` 引用 `raw-20261028-i7-patch.md` 且 `README.md` 标为 ★录屏，但目录内无 `raw-*.md` |
| `P09` | R-04 · 每题正确率 | 2026-10-28 | `d69730b`..`5a23c7e`（5） | [summary.md](./P09/summary.md) | [raw-20261028-r04-item-stats.md](./P09/raw-20261028-r04-item-stats.md) | 整理稿（提问原文+动作整理） | 另有无标签归档提交 `bf10d96`；文件头注明不使用对话导出 |
| `P10` | R-05 · 意图澄清 | 2026-10-28 | `68c84fa`..`0b308be`（8） | [summary.md](./P10/summary.md) | [raw-20261028-r05-clarify.md](./P10/raw-20261028-r05-clarify.md) | 整理稿（提问原文+动作整理） | 另有无标签归档提交 `012c2ca`；文件头注明不使用对话导出 |
| `P11` | R-06 · 两阶段蓝图 | 2026-10-28 | `4e7e9bd`..`e3d512d`（8） | [summary.md](./P11/summary.md) | [raw-20261028-r06-blueprint.md](./P11/raw-20261028-r06-blueprint.md) | 整理稿（提问原文+动作整理） | 另有无标签归档提交 `45addef`、`e9bfeab`；文件头注明不使用对话导出 |
| `P12` | R-07 · 知识点 × 布鲁姆覆盖矩阵 | 2026-10-30 | `312cfb9`（1） | [summary.md](./P12/summary.md) | 无 | 仅 summary | 另有无标签重写提交 `6688451` 与共用闭环提交 `782ba70` |
| `P13` | R-08 · 生产构建 CSP 与生产闭环 | 2026-10-30 | `2cd234c`..`782ba70`（2） | [summary.md](./P13/summary.md) | 无 | 仅 summary | 另有无标签文档提交 `6688451`、`5054c9a` |
| `P14` | R-09 · 收集页真实闭环 | 2026-10-30 | `964f70e`..`5dee21f`（9） | [summary.md](./P14/summary.md) | 无 | 仅 summary | — |
| `P15` | A-17/A-18/A-19 · 打印/答案解析/暗色 | 2026-11-01 ~ 02 | `ae6f0bc`..`2a012a3`（6） | [summary.md](./P15/summary.md) | 无 | 仅 summary | — |
| `P16` | A-01–A-04 核对 · 先看蓝图开关 | 2026-11-02 | `b9ba028`..`d1a16f3`（3） | [summary.md](./P16/summary.md) | 无 | 仅 summary | — |
| `P17` | A-05–A-09 核对 · 各选项分布 | 2026-11-02 | `855c9e6`..`c9ef358`（4） | [summary.md](./P17/summary.md) | 无 | 仅 summary | — |
| `P18` | A-20 · 单题精细修改 | 2026-11-02 | `a276909`..`95fc179`（7） | [summary.md](./P18/summary.md) | 无 | 仅 summary | — |
| `P19` | A-21 · 通用 JSON Patch + 重做栈 | 2026-11-02 | `be8e111`..`a9c09a7`（6） | [summary.md](./P19/summary.md) | 无 | 仅 summary | — |
| `P20` | A-22 · 覆盖矩阵点击补题 | 2026-11-03 | `c927f73`..`af1de9f`（6） | [summary.md](./P20/summary.md) | 无 | 仅 summary | — |
| `P21` | A-23 · 主观题 AI 辅助评分 | 2026-11-03 | `48308e5`..`2fde459`（6） | [summary.md](./P21/summary.md) | 无 | 仅 summary | — |
| `P22` | A-24 · UI 重写与网页模型设置 | 2026-11-03 | `3f4ebec`..`d3d7d22`（7） | [summary.md](./P22/summary.md) | 无 | 仅 summary | — |
| `P23` | 蓝图「知识点 × 题型」配额 | 2026-11-04 | `b9ada97`..`fd92286`（9） | [summary.md](./P23/summary.md) | 无 | 仅 summary | — |
| `P24` | 生成深度 · 难度/参考卷/联网开关 | 2026-11-04 ~ 05 | `d383423`..`a8cad3f`（18） | [summary.md](./P24/summary.md) | 无 | 仅 summary | — |
| `P25` | 编辑题目界面重排 | 2026-11-05 | `309efeb`..`c24646b`（3） | [summary.md](./P25/summary.md) | 无 | 仅 summary | — |
| `P26` | 分节与配额逐节兑现 | 2026-11-05 | `8b94361`..`ea5928c`（4） | [summary.md](./P26/summary.md) | 无 | 仅 summary | — |
| `P27` | 先保存草稿，再在编辑器发布 | 2026-11-05 | `9287f2c`..`9d27b04`（3） | [summary.md](./P27/summary.md) | 无 | 仅 summary | — |
| `P28` | 教师看板改版 | 2026-11-05 | `77ea183`..`4613177`（3） | [summary.md](./P28/summary.md) | 无 | 仅 summary | — |
| `P29` | 看板去冗余、公式与逻辑删除 | 2026-11-05 | `38ecfd7`..`a32139b`（4） | [summary.md](./P29/summary.md) | 无 | 仅 summary | — |
| `P30` | 打印换行、去横线与 Word 导出 | 2026-11-05 | `2d31c82`..`5137366`（3） | [summary.md](./P30/summary.md) | 无 | 仅 summary | — |
| `P31` | 参考试卷上传 Word / PDF | 2026-11-05 | `6a39b85`..`dd937ca`（4） | [summary.md](./P31/summary.md) | 无 | 仅 summary | — |
| `P32` | 删除按钮卡在「删除中…」修复 | 2026-11-05 | `5c59967`..`c1fa94a`（3） | [summary.md](./P32/summary.md) | 无 | 仅 summary | — |
| `P33` | 填空公式误报与答案渲染修复 | 2026-11-08 | `6dd18b8`..`c247faf`（3） | [summary.md](./P33/summary.md) | 无 | 仅 summary | — |
| `P34` | 题目配图上传与展示 | 2026-11-08 | `c1be5e2`..`30c0637`（3） | [summary.md](./P34/summary.md) | 无 | 仅 summary | — |
| `P35` | Docker 单实例部署配置 | 2026-11-12 | `a753519`..`b5cc208`（2） | [summary.md](./P35/summary.md) | 无 | 仅 summary | — |
| `P36` | 评审严重问题修复（replay / 打印版） | 2026-11-12 | `1527f5e`（1） | [summary.md](./P36/summary.md) | 无 | 仅 summary | — |
| `P37` | 评审严重问题 #6 · live 质量摘要 | 2026-11-12 | `a7e2772`（1） | [summary.md](./P37/summary.md) | 无 | 仅 summary | — |
| `P38` | 体验精修与暗色公式状态 | 2026-11-12 | `e2b162d`..`15a30fa`（2） | [summary.md](./P38/summary.md) | 无 | 仅 summary | — |
| `P39` | 前端 bundle 拆包 | 2026-11-12 | `a365ca0`（1） | [summary.md](./P39/summary.md) | 无 | 仅 summary | — |
| `P40` | 统一交付文档数字口径 | 2026-11-12 | `3654be5`（1） | [summary.md](./P40/summary.md) | 无 | 仅 summary | — |
| `P41` | 作品介绍文档 v2 | 2026-11-13 | `7f5ecb1`（1） | [summary.md](./P41/summary.md) | 无 | 仅 summary | — |
| `P42` | 批改一次保存与覆盖缺口 | 2026-11-15 | `9981fc4`..`1fa3231`（3） | [summary.md](./P42/summary.md) | 无 | 仅 summary | — |
| `P43` | 中文知识点与五档补题面板 | 2026-11-15 | `017ac85`..`6776b12`（5） | [summary.md](./P43/summary.md) | 无 | 仅 summary | — |
| `P44` | 国赛阶段 · P0 收口、证据基础设施与体验修复 | 2026-11-26 | `00c70c0`..`fe97c63`（14） | [summary.md](./P44/summary.md) | 已完成 `export-session.mjs`（示例 `.jsonl` 脱敏实测通过） | P0 闭环（Swarm 交付） | 跳过 N-03/N-06（终版打包补）；自本链起启用 `export-session.mjs` 规范 |
| `P45` | 国赛 S2 · 意图控制第五层「答案独立核对」 | 2026-11-26 ~ 27 | `a057c09`..`df98fe2`（10） | [summary.md](./P45/summary.md) | Swarm 并发交付（待 S5 补录 `verify.v1` live 录像） | 闭环完成（含 VC20 / 单测） | 四模式路径与 `eval --verify` 就绪，真实 API 录像留待 S5 |
| `P46` | 国赛 S3 · 学情掌握矩阵、补救卷闭环与 N-13 蓝图对照 | 2026-11-27 | `c8de9d5`..`50b5678`（7） | [summary.md](./P46/summary.md) | Swarm 并发交付（含金丝雀零泄漏测试与 VC21） | 闭环完成（含 VC21 / 单测） | 学生答案隔离红线已由类型、单测与 VC21 三重锁死 |
| `P47` | 国赛 S4 · 轻量名单、一次性令牌防重放与收卷控制 | 2026-11-27 | `38dc3f0`..`b43f536`（7） | [summary.md](./P47/summary.md) | Swarm 并发交付（含 VC22 与 CSV `?redact=1` 脱敏验收） | 闭环完成（含 VC22 / 单测） | 匿名表单零破坏兼容；实名与令牌防重放通过 VC22 验证 |
| `P48` | 国赛 S5 · 真实 `verify.v1`/`patch.v2`/`repair.v1` 录制与全量 Live 评测 | 2026-11-27 | `8ea547c`..`81ee2f7`（8） | [summary.md](./P48/summary.md) | Swarm + 真实 DeepSeek 实录（13 条 fixture、VC23、30 题核对实测） | 闭环完成（含 VC23 / 实测对比） | 抓获 2 题真错与 3 题格式分歧，真实记入 27/28 分母不剔除 |
| `P49` | G0 引擎评估 + G1 资产隔离修复与 `M01/M06/P03/P05` AI 配图闭环 | 2026-11-27 | `e13e569`..`e0245db`（7） | [summary.md](./P49/summary.md) | Swarm + 真实 DeepSeek `figure.v1` 实录（17 条 fixture、VC24） | 闭环完成（含 G0/G1 / VC24） | 零依赖确定性 SVG 引擎（<2 ms）+ CSP 白底中文图例 PNG 光栅化 + 资产快照引用隔离 |
| `P50` | G2 全 24 类数理化标准模板扩容 + 词法级 SVG 安全加固 + VC25 | 2026-11-27 | `17c46ea`..`591be74`（10） | [summary.md](./P50/summary.md) | Swarm + 真实 DeepSeek `figure.v2` 三科实录（20 条 fixture、VC25） | 闭环完成（含 G2 24 类 / VC25） | 覆盖 M01–M08 / P01–P09 / C01–C07；95 项 Schema 正反例 + P08 防泄题 + 词法净室加固 |
| `P51` | G3 长尾 `CUSTOM` 原语、独立重渲染、配方恢复、图内中文与缺图批量 | 2026-11-28 | `af5ab1a`..`ef1e461`（10） | [summary.md](./P51/summary.md) | Swarm + 12 题 Live 长尾评测 + `figure.v3` 实录（21 条 fixture、VC26） | 闭环完成（含 G3 能力 / VC26） | 模板外 12 题 12/12（100%）；含 Round 1 边界返修与 `ef1e461` 指标同步 |
| `P52` | G4 全科目 36 题基准、24 类画册、22 步真浏览器零 CSP 闭环与终版交付 | 2026-12-01 | `e5a3307`..`a36d303`（5） | [summary.md](./P52/summary.md) | Swarm + 36 题 DeepSeek Live + `figure.v3` 实录（24 条 fixture、VC27、22 步闭环） | 闭环完成（含 G4 全量交付 / VC27） | 36 题 Live 36/36（首轮 26→修复 36）、防泄题 5/5、探针 4/4、画册 48/24/12、Chrome 22 步零 CSP 违规 |
| `P53` | 终版 20 页通俗可读版作品介绍与技术说明（`build_intro_v3.py`） | 2026-12-01 | `c228143` + 本轮精修 | [summary.md](./P53/summary.md) | 初版重写并按用户审阅全面去黑话/防断表精修 | 文档重写收口 | 由 `metrics.json` 与实测 JSON 动态生成 **20 页**通俗可读 PDF（13 张表零跨页、黑名单 0 命中、零新增依赖） |
| `P54` | 国赛项目审查修复 | 2026-12-02 ~ 07 | `8ae4116`..`70134d9`（5） | [summary.md](./P54/summary.md) | 仅 summary（含工具环境限制真实说明） | 审查返修闭环 | Node 24/pnpm 11.24 对齐、VC27 防泄题 5/5、WebP→PNG、Word 与 PDF 勘误同步 |
| `P55` | 出题核对、解析重写与自动配图 | 2026-12-08 | `376eaee` | [补充核查](./P55/summary.md) | 无 | 根据提交整理 | 12 月 15 日核对作者日期和测试文件，不补造对话 |
| `P56` | 出题质量改善第一阶段 · 逐题蓝图落实到题 | 2026-12-08 | `7a5ea63`..`af6c278`（2） | [summary.md](./P56/summary.md) | 仅 summary（含 `dsh-baton-host` 四轮 + GPT 两轮对抗审查全量修复） | 阶段闭环 | `items` 逐题规格、`plan.v4`/`generate.v8` 与蓝图指纹绑定、`VC28`、24 步真 Chrome 闭环（125 文件 / 1687 用例） |
| `P57` | Live 出题规划纠错、逐题难度闭环、填空数学等价与简答清理 | 2026-12-09 | `749d241`..`144e2be`（3） | [summary.md](./P57/summary.md) | 仅 summary（Antigravity 会话，无 Claude Code `.jsonl`） | Live 缺陷闭环 | `plan.v4` 派生难度同步+带错因重试+顶层兜底、`withItemDifficulty` 联动、`generate.v8` 逐题难度硬约束、`canonicalizeFillMath`（`$\sqrt{6}$`↔`√6`）、删除简答过时提示（125 文件 / 1696 用例） |
| `P58` | 试卷自动命名修复、模型自动拉取、DeepSeek 搜索与推理强度治理 | 2026-12-09 | `a4a66b3`..`0b03dfd`（2，另含归档提交） | [summary.md](./P58/summary.md) | 仅 summary（Antigravity 会话，无 Claude Code `.jsonl`） | Live 体验与参数闭环 | 优先 `blueprint.title` + 过滤泛化分节名、`/api/settings/llm/models` 自动拉取下拉、默认 DeepSeek 搜索端点、全链路移除 `temperature` 并接入 `reasoning_effort`（126 文件 / 1711 用例、VC1–VC28 28/28） |

### 12 月 15 日按模块核查（P59–P99）

- 对话节选分别记录了[用户原始要求、首批额度与实施授权](./P59/dialogue-20261215.md)、[追加额度和长题截断](./P63/dialogue-20261215.md)、[界面文字纠正与核对反馈](./P69/dialogue-20261215.md)。同一任务内的模块共用上下文，不能推断用户逐条提出过技术方案。
- [出卷对照](../evidence/eval/quality-20261215.md)、[专项失败与复测](./checks-20261215.md)和[浏览器摘要](../evidence/browser-20261215.json)可分别核对。用 `git show --stat <提交>` 检查文件范围。
- 下表固定在 `7f3e9ed..bd59ce0` 的 137 次提交，逐项匹配标题中的标签。多标签的 `d83b777` 同时列在三行。后续修订见各链的结果段及 Git 历史。

| 分项总结 | 本次处理 | 关联提交（按时间） |
|---|---|---|
| [P59](./P59/summary.md) | 分批命题、补齐与单题重生成 | `d82b9bc`、`40ea86b`、`6504c5f`、`1e5d036`、`e053968`、`9732a46`、`d83e9a3`、`54087c7`、`b7f5052`、`3c69c66` |
| [P60](./P60/summary.md) | 命题约束、逐空评分与教师审题 | `59a55a5`、`45c8117`、`3809b67`、`cb5cc40`、`06d4302`、`9f8ed10`、`7c2ef5e` |
| [P61](./P61/summary.md) | 函数和运动图的绘制与修改 | `e5d2e35`、`56bd4c5`、`322f8df`、`b04e3f7`、`2930c68`、`99fce58`、`80c79c6`、`37387e0`、`35daf4f`、`0c59718`、`d83b777` |
| [P62](./P62/summary.md) | 教师验分与版本一致性 | `8799400`、`60b2fbd`、`79ba84c`、`cce2b62`、`d83b777` |
| [P63](./P63/summary.md) | 从截断和部分修复中保留有效题目 | `8a33272`、`1cb9c91`、`0116fab`、`7d3ac7f`、`d83b777`、`7947664` |
| [P64](./P64/summary.md) | 从题面验算二次函数、运动和加权平均数 | `aa3707f`、`cb9f9dd`、`8301fb2` |
| [P65](./P65/summary.md) | 按题干绘制分段函数和速度图 | `6713b73`、`d136b44`、`288243d`、`6cd94d7`、`a5f2e7f` |
| [P66](./P66/summary.md) | 逐项核分和光路图的给定条件 | `82bb552`、`5825ff5`、`1eb8f24`、`c9f61a3`、`6a333d1`、`b2ce28a`、`cf85af0`、`876b058`、`7eab56a`、`08cab94`、`e7af5dc`、`67ce285`、`b94e412`、`80f331a`、`c91a4fc`、`5203268`、`1c0d3df`、`a026195`、`7cede91` |
| [P67](./P67/summary.md) | 告诉教师哪些出题要求未能保留 | `c11d3ba` |
| [P68](./P68/summary.md) | 防止配图提示答案并改善手机改图 | `f0182fa`、`ff66565`、`d4c1045`、`571d9f4` |
| [P69](./P69/summary.md) | 清理演示题标记，按卷面顺序解释答案 | `9024f76`、`bbc60bf`、`e80d11f`、`d443df9`、`47d0502`、`3fe1403`、`caec1f0`、`cfc672e`、`90abd42`、`7e453b4`、`90fa318`、`f2e864b`、`92b802f`、`57edb04`、`20703d3`、`176bdf3`、`07c17f9`、`886db6a` |
| [P70](./P70/summary.md) | 换题后丢弃迟到的配图 | `f83f225`、`e00a92d` |
| [P71](./P71/summary.md) | 让学生链接只加载作答所需页面 | `588899c` |
| [P72](./P72/summary.md) | 批改时保留尚未保存的分数 | `1145af3` |
| [P73](./P73/summary.md) | 手机逐空填写，按题号找回漏答 | `7b7242e`、`9ce5ebe` |
| [P74](./P74/summary.md) | 从发布到批改的五组接口验证 | `531e7ac` |
| [P75](./P75/summary.md) | 问卷编辑时移除测验专属设置 | `fd3b389` |
| [P76](./P76/summary.md) | 把教师出题要求和学生看到的标题分开 | `33f86ed` |
| [P77](./P77/summary.md) | 把出题和配图失败原因说清楚 | `5c6b318`、`55dc519`、`53939fb` |
| [P78](./P78/summary.md) | 保留老师已选的题图 | `f3ab74c`、`2cecf22` |
| [P79](./P79/summary.md) | 在浏览器核查分数原文与导出 | `efb973e` |
| [P80](./P80/summary.md) | 历史演示标题在各入口保持一致 | `8fa48ad` |
| [P81](./P81/summary.md) | 核对出卷原件和公开验收记录 | `ada8214`、`6603fe9` |
| [P82](./P82/summary.md) | 分清已修复的题数和尝试轮次 | `08e3ca4` |
| [P83](./P83/summary.md) | 把单位和精度要求对应到每一空 | `9331787` |
| [P84](./P84/summary.md) | 正号、分数与小数位要求冲突时提示教师 | `28144e8`、`bd59ce0` |
| [P85](./P85/summary.md) | 区分当前得分和待批分值 | `f3aca6b` |
| [P86](./P86/summary.md) | 在出题前核对各类题量和整卷总分 | `c093996`、`37fb24d` |
| [P87](./P87/summary.md) | 手改题目后阻止旧建议覆盖草稿 | `0cf113e` |
| [P88](./P88/summary.md) | 换卷时只保留未变题目的回答 | `0306508`、`cc2720c` |
| [P89](./P89/summary.md) | 保护同卷的教师自编题 | `a44e597` |
| [P90](./P90/summary.md) | 学生重交后按最近一次有效作答统计 | `fa515b8` |
| [P91](./P91/summary.md) | 按分值汇总所选能力的得分 | `90d11bb` |
| [P92](./P92/summary.md) | 给每道巩固题安排不同任务 | `450b51e` |
| [P93](./P93/summary.md) | 巩固练习跟随老师选中的原卷版本 | `64bfcf7`、`8c22907` |
| [P94](./P94/summary.md) | 让下载结果与看板筛选一致 | `396a690` |
| [P95](./P95/summary.md) | 从名单重交走到巩固成绩比较 | `108f7a5` |
| [P96](./P96/summary.md) | 待批简答暂不计入掌握率 | `91ced50` |
| [P97](./P97/summary.md) | 修改要求后撤回旧追问和出题计划 | `1a28fb2`、`eaaa885`、`c0c38e7` |
| [P98](./P98/summary.md) | 读懂题型数量、每题分值和各部分小计 | `d5a598d`、`6475fed`、`3a6b728`、`d2f92d9`、`1403bf8`、`4f5460b` |
| [P99](./P99/summary.md) | 把计划和配图错误定位到老师能改的地方 | `9743b1d`、`ce75977`、`56a6c75`、`1ca601b` |

### 表格统计截止后的修订

以下区间与前表分开，保留最初的 137 次提交统计。整理与索引修订见 `bd59ce0..17b4f0d`。新增产品修改和复测见 `17b4f0d..890974b`。

| 专题 | 补充内容 | 修改及浏览器验证 |
|---|---|---|
| [P64](./P64/summary.md) | 平均数适用范围、总体方差与分段匀速 | `5766f58`、`88e54f2`、`2ef4dc3` |
| [P66](./P66/summary.md) | 折射示意图、教师补充条件与重绘 | `a0fabb5`、`1ba1c36`、`890974b` |
| [P84](./P84/summary.md) | 正号、分数、最简分数与逐空试判 | `7eb536a`、`64a9005`、`801eaf6`、`1f86362`、`c01f710`、`0c4ded6` |

[失败与复测记录](./checks-20261215.md)列出实际日志摘要。以上摘要为事后整理。另附的可见对话导出按消息顺序排列，每行一条，行号与 id 一致。

## 3. 已核实的历史缺口说明

1. **`P08`（重点缺口）**：`P08/summary.md` 声明「会话导出：`raw-20261028-i7-patch.md`」，且 `docs/prompt-log/README.md` 将其标为 `★录屏`，但 `docs/prompt-log/P08/` 目录下实际只有 `summary.md`，不存在 `raw-20261028-i7-patch.md`。此处如实标为「仅 summary」，不补造历史文件。
2. **`P07`**：`P07/summary.md` 第 4 行引用 `raw-20261027-p07-short-score.md`，但该文件同样未落盘，实际证据强度为「仅 summary」。
3. **`P00`–`P05`、`P09`–`P11`**：虽有 `raw-*.md`，但文件头均如实声明工具无 `/export` 或不使用对话导出功能，属于当日整理的「提问原文 + 动作整理」，证据强度低于工具原始 JSONL 导出。
4. **`P06`**：原计划分配给 I6 Prompt v1→v3，实际未单独开链（I6 量化归于 `P05`），目录缺失。

## 4. 原有的 Claude Code 导出流程及其适用条件

原归档要求从 P44 起在写总结前执行以下流程。工具需要真实的 Claude Code 会话文件。没有对应文件时如实登记缺口，不能将示例、整理稿或其他工具的节选冒充导出结果。

1. **原始会话导出**：运行以下命令，从本地 Claude Code `.jsonl` 原始日志直接生成 `raw-<YYYYMMDD>-<主题>.md`（严禁手工编造或提交原始 `.jsonl`）：
   ```bash
   node scripts/export-session.mjs \
     --output docs/prompt-log/Pxx/raw-YYYYMMDD-topic.md \
     --title "<本轮主题>"
   ```
2. **安全复核**：确认导出文件末尾包含完整的 `## 脱敏记录`（列明本机路径、邮箱、密钥、手机号、身份证号替换次数），并运行：
   ```bash
   node scripts/secret-scan.mjs
   ```
3. **四段式归档**：在 `docs/prompt-log/Pxx/summary.md` 中完整填写「提问 / AI 修改建议（含取舍） / 我如何引导 AI 修复 Bug / 结果」，核对真实 `git log` commit hash，并在末尾记录与 `raw-*.md` 一致的脱敏说明。
4. **索引同步**：更新本文件（`docs/prompt-log/INDEX.md`）对应行的 commit 范围、`summary`、`raw` 链接与「原始导出（JSONL 导出）」状态。
