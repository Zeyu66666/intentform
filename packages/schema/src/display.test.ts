import { describe, expect, it } from "vitest";
import { formForDisplay, itemForDisplay } from "./display.ts";
import { readableChoiceReason } from "./choice.ts";
import { publicView } from "./public-view.ts";
import { formSchema, type FormItem } from "./types.ts";

const sample: FormItem = {
  id: "q_single", type: "single", required: true, score: 5,
  title: "示例单选题：$2+2$ 等于几？（mock 改写）（mock 改写）",
  options: [{ id: "a", text: "3" }, { id: "b", text: "4" }], answer: "b",
  explanation: "mock：这道题的解析由演示脚本写入",
};

it("核对理由按选项顺序显示字母，保留程序代码、英文和数字结论", () => {
  const options = [{id:"red_opt",text:"Red"},{id:"12",text:"Blue"},{id:"opt_green",text:"Green"}];
  expect(readableChoiceReason(options,"故选 red_opt、OPT_GREEN。")).toBe("故选 A、C。");
  const code = "变量 red_opt 与 opt_green，答案为 12。Select mock in the program.";
  expect(readableChoiceReason(options,code)).toBe(code);
});

it.each([
  "运行 `console.log('选择 red_opt')`，说明返回值。",
  "选择 red_opt(x) 或者 red_opt.test()，输出什么？",
  "答案为 red_opt + 1。",
  "选项 red_opt.value 是一个属性。",
  "变量名的示例是“选项 red_opt”。",
  "答案为 BLUE，中文是蓝色。",
  "请翻译选项 BLUE 中的单词 BLUE。",
])("保留核对说明中的代码、直接引语和选项原文 %s", reason => {
  const options = [{id:"red_opt",text:"红色"},{id:"blue",text:"BLUE"}];
  expect(readableChoiceReason(options,reason)).toBe(reason);
});

it("旧离线核对使用小写编号时，按当前顺序显示并保留其他字母的含义", () => {
  const options = [{id:"b",text:"7"},{id:"a",text:"12"}];
  expect(readableChoiceReason(options,"3×4=12，应选选项 a")).toBe("3×4=12，应选 B。");
  expect(readableChoiceReason(options,"故选 A。变量 a 未变化。")).toBe("故选 A。变量 a 未变化。");
});

describe("旧演示卷显示", () => {
  it("教师、打印与学生看到同一题干，原卷、答案与编号不变", () => {
    const title = "模拟表单：旧需求节选";
    const form = formSchema.parse({
      meta: { title, version: 1, totalScore: 5, kind: "quiz", objectives: [] },
      items: [{ type: "section", id: "sec_main", title, description: "mock 模式输出，仅用于联调" }, sample],
    });
    const before = JSON.stringify(form);
    const display = formForDisplay(form);
    expect(display.meta.title).toBe("基础练习");
    expect(display.items[1]).toMatchObject({ id: "q_single", title: "$2+2$ 等于几？", answer: "b" });
    expect(display.items[0]).toMatchObject({ description: "本页使用演示题目。" });
    const student = publicView(form);
    expect(student.items[1]?.title).toBe(display.items[1]?.title);
    expect(JSON.stringify(student)).not.toMatch(/mock|联调|answer|explanation|旧需求/u);
    expect(formForDisplay(display)).toBe(display);
    expect(JSON.stringify(form)).toBe(before);
  });

  it.each([" (mock 改写)"," （mock 改写）  ", "（mock 改写） (mock 改写)"])(
    "旧演示题在复制、修改空格或半角括号后也只显示正文 %s", suffix => {
      const copied = {...sample,id:"import_1",title:"示例单选题：$2+2$ 等于几？"+suffix,explanation:"基础加法。"};
      expect(itemForDisplay(copied).title).toBe("$2+2$ 等于几？");
      expect(itemForDisplay({...copied,id:"q_single"}).title).toBe("$2+2$ 等于几？");
      const own = {...copied,title:"软件测试题：如何实现 (mock 改写)"};
      expect(itemForDisplay(own)).toBe(own);
    },
  );

  it("既有离线解析把选项编号当字母时，仅校正可识别的演示模板", () => {
    const item:FormItem = {type:"single",id:"q_own",title:"行星",required:true,answer:"blue",
      options:[{id:"red",text:"火星"},{id:"blue",text:"地球"}],
      explanation:"【演示解析】依据题干条件逐步推导与验算，最终标准答案为：选项 BLUE（地球）。"};
    expect(itemForDisplay(item)).toMatchObject({explanation:"演示答案 · B（地球）。"});
    const teacher = {...item,explanation:"请解释选项 BLUE（地球）中英文单词 BLUE 的含义。"};
    expect(itemForDisplay(teacher)).toBe(teacher);
  });

  it("更换答案后，能识别的过期演示说明不能再给出旧选项", () => {
    const old:FormItem = {type:"single",id:"q_fruit",title:"选出苹果",required:true,answer:"apple",
      options:[{id:"pear",text:"梨"},{id:"apple",text:"苹果"}],
      explanation:"【演示解析】依据题干条件逐步推导与验算，最终标准答案为：选项 PEAR（梨）。"};
    expect(itemForDisplay(old)).toMatchObject({explanation:"这道题的答案已修改，原演示解析不再适用。"});
    const own = {...old,explanation:"【演示解析】依据题干条件逐步推导与验算，最终标准答案为：自行补充。"};
    expect(itemForDisplay(own)).toBe(own);
  });

  it("旧多选模板按完整选项匹配，允许选项正文带顿号，拒绝半句和未知选项", () => {
    const start = "【演示解析】依据题干条件逐步推导与验算，最终标准答案为：";
    const item:FormItem = {type:"multi",id:"q_color",title:"颜色",required:true,answer:["other","pair"],
      options:[{id:"pair",text:"红、蓝"},{id:"other",text:"绿"}],
      explanation:start+"PAIR（红、蓝）、OTHER（绿）。"};
    expect(itemForDisplay(item)).toMatchObject({explanation:"演示答案 · B（绿）、A（红、蓝）。"});
    expect(itemForDisplay({...item,answer:["other"]})).toMatchObject({explanation:"这道题的答案已修改，原演示解析不再适用。"});
    for (const text of ["PAIR（红、蓝）、","PAIR（红、蓝）、UNLISTED（绿）","OTHER（绿）、OTHER（绿）"]) {
      const custom = {...item,explanation:start+text+"。"};
      expect(itemForDisplay(custom)).toBe(custom);
    }
  });

  it("不全局改写教师的编程题、引用或选项", () => {
    const item = { ...sample, id: "lesson", title: "软件测试中解释（mock 改写）", explanation: "mock 是什么？" };
    expect(itemForDisplay(item)).toBe(item);
    expect(itemForDisplay({ ...item, title: "模拟实验（补齐）：解释数据" }).title).toBe("模拟实验（补齐）：解释数据");
  });

  it("同卷中的自编题保留原文，旧分节和问卷恢复正文", () => {
    const section = { type: "section", id: "sec_survey", title: "第二次反馈（mock 改写）（mock 改写）",
      description: "mock 模式输出，仅用于联调" };
    const custom = { id: "lesson", type: "short", title: "软件测试中解释（mock 改写）", required: true };
    const form = formSchema.parse({
      meta: { title: "软件测试", kind: "survey", version: 1, objectives: [] },
      items: [section, custom, { ...custom, id: "s_suggest", title: "还有什么建议？（mock 改写）" }],
    });
    const display = formForDisplay(form);
    expect(display.items.map(item => item.title)).toEqual(["第二次反馈", custom.title, "还有什么建议？"]);
    expect(publicView(form).items.map(item => item.title)).toEqual(display.items.map(item => item.title));
    expect(display.items[1]).toBe(form.items[1]);
    expect(formForDisplay(display)).toBe(display);
  });

  it("旧换题与改题叠加时清除两种标记，未套用模板的标题保持原样", () => {
    const original = "若 $2x+1=7$，则 $x=$ ____。";
    const lesson = { ...sample, id: "lesson", explanation: "请验算。", title: "函数（补齐）：" + original + "（mock 改写）" };
    expect(itemForDisplay(lesson).title).toBe(original);
    const own = { ...lesson, title: "软件测试（补齐）：解释（mock 改写）" };
    expect(itemForDisplay(own)).toBe(own);
  });

  it("旧演示修复和换题标记均不进入题面", () => {
    expect(itemForDisplay({ ...sample, id: "q_repair_demo", title: "示例单选题（故意写坏）：计算乘积" }).title).toBe("计算乘积");
    expect(itemForDisplay({ ...sample, title: "第 2 题 · kp_general（重生成）：若 $2x+1=7$，则 $x=$ ____。" }).title)
      .toBe("若 $2x+1=7$，则 $x=$ ____。");
  });
});
