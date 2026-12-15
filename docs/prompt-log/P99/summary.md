# P99 · 把计划和配图错误定位到老师能改的地方

2026-12-15 · [P59 节选](../P59/dialogue-20261215.md)、[P69 节选](../P69/dialogue-20261215.md)。依据对话节选和提交整理，分项排查由助手执行。

## 提问

用户要求清除难懂文字。题目计划提示和绘图追问也可能把内部字段名当成操作说明。

## AI 修改建议

按题号和控件说明错误，保留英文考点名。分开给模型的修复要求和给老师的提示，配图选择只随相关内容更新。

## 我如何引导 AI 修复 Bug

依次复测改名后开关状态、超出支持范围的图和无界分段函数。最后一组提示仍出现 extendsLeft=true。将其改成核对定义域和端点的说明，后台仍收到精确的绘制要求。

## 结果

1ca601b 相关测试 232 项通过。明确区分图片条件不足、图形暂不支持和教师手动关闭配图。

相关提交　`9743b1d`、`ce75977`、`56a6c75`、`1ca601b`。

离线复核　`pnpm exec vitest run web/src/panels/BlueprintCard web/src/panels/blueprint-compare web/src/panels/blueprint-edit packages/llm/src/figure web/src/edit/FigurePanel`。

脱敏情况　正文无需替换。未附原始运行日志、私人链接或答卷。
