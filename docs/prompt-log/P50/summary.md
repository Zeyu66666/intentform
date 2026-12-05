# P50 · G2 全 24 类数理化模板扩容与词法级 SVG 安全加固

- 迭代：G 计划 `G2`（全部 24 类高频数理化题图、三科实录与词法级 SVG 防线） · 日期：`2026-11-27`
- 涉及模块：`schema`、`llm`、`server`、`web`、`fixtures`、`scripts`、`evidence`、`deliverables`
- 上游环境：`https://api.deepseek.com` / `deepseek-chat`（密钥来自系统环境变量 `LLM_API_KEY`，零回显）
- 提交范围：`17c46ea`..`71d0888` 及本阶段实录夹具/G2 报告/指标同步提交

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | ① 将配图模板从 4 类 ★ 扩容至 `M01–M08`、`P01–P09`、`C01–C07` 全部 24 类；② 补齐 P49 审查指出的 `sanitize.ts` 属性引号/命名空间/CSS 转义词法级安全加固；③ 升级 `figure.v2`（全 24 类 + `P08` 防泄题开关）与前端 24 类轻量参数微调面板；④ 新增 VC25 与三科 DeepSeek 实录 |
| 取舍 | ① 保留原有 `M01/M06/P03/P05` 与 4 条 `figure.v1` 历史录像 100% 向后兼容（`check-fixtures.ts` 按 `figure.*` 前缀一并检验 20/20）；② `M05` 圆锥曲线关键词检测显式排除命中 `M03_PATTERN` 时的“渐近线”冲突，防止指数/对数题干被劫持进圆锥曲线；③ `vc25All24CategoriesFigureLoop` 在独立临时进程放宽 `RATE_SUGGEST_PER_MIN=200` 以支持单测连续 24 类出图，不改写 VC1–VC24 与生产默认配额 |
| 验收案例 | ① `packages/schema/src/figure.test.ts` **95 条**（含 49 正向变体 + 24 负向规则矩阵）；② 全仓 `pnpm check` **116 文件 / 1463 用例**全绿；③ `pnpm verify` **25/25**（新增 **VC25** 验证 24 类出图、`M02/P06/C02/C04` 422 拦截及化学 `C02` 落库发布）；④ `check-fixtures.ts` **20/20**（含三科 `M08`/`P01`/`C02` DeepSeek `figure.v2` 实录） |
| 停止条件 | 新增任何第三方依赖；破坏 `M01/M06/P03/P05` 兼容性；允许 `P08` 防泄题模式下泄漏方向箭头；出现 `NaN`/`Infinity` 泄漏进 SVG |

## 实测亮点

1. **三科全部 24 类渲染毫秒级稳定收敛**：见 [g2-24-categories-2026-11-27.md](../../evidence/figure/g2-24-categories-2026-11-27.md)。全 24 类冷渲染 `0.085–1.564 ms`，热平均 `0.019–0.258 ms`，全量通过字词法净室校验与确定性双跑校验。
2. **`sanitize.ts` 词法与实体不动点加固通过恶意绕过对抗测试**：成功拦截 `<rect title=">" onclick="x"/>`、`<svg:script>`、`u\72l(http://evil)`、`@\69mport` 以及 XML 实体/双重编码绕过（`u&#114;l(...)`、`@&#105;mport`、`u&amp;#114;l(...)`）。
3. **DeepSeek `figure.v2` 三科实录首轮全中**：`M08`（1,028 ms）、`P01`（1,038 ms）、`C02`（1,151 ms）均首轮一次提取即通过 `parseFigureModelPayload` 与学科规则校验并安全渲染。
