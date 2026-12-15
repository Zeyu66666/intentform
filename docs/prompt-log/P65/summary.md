# P65 · 按题干绘制分段函数和速度图

2026-12-15 · [P59 节选](../P59/dialogue-20261215.md)、[P63 节选](../P63/dialogue-20261215.md)。依据对话节选和提交整理，分项排查由助手执行。

## 提问

用户要求优化绘图，样卷含开闭端点、延长线以及速度随时间分阶段变化的情形。

## AI 修改建议

以题干给出的区间、端点和速度阶段为准。对同一条直线上的等效拆分按实际覆盖范围核对。

## 我如何引导 AI 修复 Bug

错误选项中的坐标也曾进入绘图数据。缩小取值范围，保留无界射线与有限端点的差别。对相邻运动阶段另查时间、速度是否接得上，无法确认时交给老师。

## 结果

可编辑每段的区间、端点和显示范围。测试同时覆盖题干取数、图形校验和绘制，示意图不会直接采用干扰项的坐标。

相关提交　`6713b73`、`d136b44`、`288243d`、`6cd94d7`、`a5f2e7f`。

离线复核　`pnpm exec vitest run packages/schema/src/piecewise packages/schema/src/plot-data packages/llm/src/figure web/src/edit/FunctionEditor server/src/figure/cartesian`。

脱敏情况　正文无需替换。未附原始运行日志、私人链接或答卷。
