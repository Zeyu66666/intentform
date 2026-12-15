import { describe, expect, it } from "vitest";

import {
  FIGURE_TEMPLATE_IDS,
  FIGURE_TEMPLATE_META,
  figureTemplateMetaOf,
  validateFigureSpec,
  type FigureGenerateResponse,
  type FigureRecipeRecord,
  type FigureSpec,
} from "@intentform/schema";

import {
  createInitialFigureState,
  discardFigure,
  finishAdoptingFailure,
  finishAdoptingSuccess,
  loadFigureCandidate,
  receiveFigureOutcome,
  restoreFigureRecipe,
  setKeepDifference,
  startAdopting,
  startFigureRequest,
  syncFigureContext,
  updateDraftAlt,
  updateDraftAnnotations,
  updateDraftLegend,
  updateDraftSpec,
} from "./figure-state";

const M01_SPEC: FigureSpec = {
  templateId: "M01",
  a: 1,
  b: -2,
  c: -3,
  xMin: -3,
  xMax: 5,
  showAxisOfSymmetry: true,
  showVertex: true,
  showRoots: true,
  showYIntercept: false,
};

const CUSTOM_SPEC: FigureSpec = {
  templateId: "CUSTOM",
  subject: "chemistry",
  title: "制气并洗气串联",
  coordinateSystem: "canvas",
  primitives: [
    { kind: "component", part: "flask", x: 20, y: 25, label: "发生装置" },
    { kind: "component", part: "beaker", x: 55, y: 25, label: "洗气瓶" },
    { kind: "segment", from: [26, 38], to: [48, 38], arrow: "end" },
  ],
};

const READY_RESPONSE: Extract<FigureGenerateResponse, { readonly status: "ready" }> = {
  ok: true,
  status: "ready",
  templateId: "M01",
  spec: M01_SPEC,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"></svg>',
  width: 480,
  height: 320,
  alt: "二次函数抛物线",
  legend: [{ symbol: "V", text: "顶点 (1, -4)" }],
  warnings: [],
  cached: false,
  source: "mock",
  promptVersion: "fig-v1",
};

it("旧预览带有题干没给的玻璃折射率时要先重绘", () => {
  const initial = createInitialFigureState("q1", "光从玻璃射向空气，入射角为 41.8°。");
  const spec: FigureSpec = { templateId:"P06", phenomenon:"both", incidentAngleDeg:41.8, n1:1.5, n2:1 };
  const ready = loadFigureCandidate(initial,{...READY_RESPONSE,templateId:spec.templateId,spec});
  expect(startAdopting(ready)).toBeNull();
  expect(startAdopting(setKeepDifference(ready,true))).toBeNull();
});

it("重绘完成也不能把与题面角度不同的预览直接采用", () => {
  const initial = createInitialFigureState("q1", "光从玻璃射向空气，入射角为 41.8°，玻璃折射率为 1.5。");
  const spec: FigureSpec = { templateId:"P06", phenomenon:"both", incidentAngleDeg:41.8, n1:1.5, n2:1 };
  const candidate = { ...READY_RESPONSE, templateId:spec.templateId, spec };
  const ready = loadFigureCandidate(initial, candidate);
  expect(startAdopting(ready)).not.toBeNull();
  const wrong = { ...spec, incidentAngleDeg:55 };
  const req = startFigureRequest(updateDraftSpec(ready,wrong),"","rerender");
  const redrawn = receiveFigureOutcome(req.state,req.requestId,{
    ok:true, data:{...candidate,spec:wrong},
  });
  expect(startAdopting(redrawn)).toBeNull();
  const checked = setKeepDifference(redrawn,true);
  expect(startAdopting(checked)).not.toBeNull();
  expect(startAdopting(setKeepDifference(checked,false))).toBeNull();
  expect(startAdopting(loadFigureCandidate(checked, {...candidate,spec:wrong}))).toBeNull();
  const changed = updateDraftSpec(checked,spec);
  expect(startAdopting(updateDraftSpec(changed,wrong))).toBeNull();
  const rereq = startFigureRequest(checked,"","rerender");
  expect(startAdopting(receiveFigureOutcome(rereq.state,rereq.requestId,{
    ok:true,data:{...candidate,spec:wrong},
  }))).toBeNull();
});

describe("figure-state 状态机与竞态保护", () => {
  it("初始状态为 idle，且处理 ready / clarify / unsupported 三种成功响应", () => {
    const initial = createInitialFigureState("q1", "已知二次函数 y = x^2 - 2x - 3");
    expect(initial.phase).toEqual({ status: "idle", staleNotice: null });

    const req1 = startFigureRequest(initial, "标出顶点", "generate");
    expect(req1.requestId).toBe(1);
    expect(req1.state.phase.status).toBe("loading");

    const ready = receiveFigureOutcome(req1.state, req1.requestId, { ok: true, data: READY_RESPONSE });
    expect(ready.phase.status).toBe("ready");
    if (ready.phase.status === "ready") {
      expect(ready.phase.candidate).toEqual(READY_RESPONSE);
      expect(ready.phase.draftSpec).toEqual(M01_SPEC);
      expect(ready.phase.draftAlt).toBe("二次函数抛物线");
      expect(ready.phase.draftLegend).toEqual([{ symbol: "V", text: "顶点 (1, -4)" }]);
      expect(ready.phase.draftAnnotations).toEqual([]);
    }

    const req2 = startFigureRequest(ready, "", "generate");
    const clarify = receiveFigureOutcome(req2.state, req2.requestId, {
      ok: true,
      data: {
        ok: true,
        status: "clarify",
        question: "请说明斜面倾角",
        hints: ["30° 光滑斜面"],
        source: "mock",
        promptVersion: "fig-v1",
      },
    });
    expect(clarify.phase.status).toBe("clarify");
    if (clarify.phase.status === "clarify") {
      expect(clarify.phase.question).toBe("请说明斜面倾角");
      expect(clarify.phase.hints).toEqual(["30° 光滑斜面"]);
    }

    const req3 = startFigureRequest(clarify, "", "generate");
    const unsupported = receiveFigureOutcome(req3.state, req3.requestId, {
      ok: true,
      data: {
        ok: true,
        status: "unsupported",
        reason: "不支持写实照片",
        suggestion: "请手工上传图片",
        source: "mock",
        promptVersion: "fig-v1",
      },
    });
    expect(unsupported.phase.status).toBe("unsupported");
  });

  it("并发请求竞态：后发先至或先发后至时丢弃旧 requestId 响应", () => {
    const s0 = createInitialFigureState("q1", "题干");
    const first = startFigureRequest(s0, "第一次", "generate");
    const second = startFigureRequest(first.state, "第二次", "generate");
    expect(second.requestId).toBe(2);

    // 旧请求（1）晚到：必须被忽略，保持 loading
    const afterStale = receiveFigureOutcome(second.state, first.requestId, {
      ok: true,
      data: READY_RESPONSE,
    });
    expect(afterStale.phase.status).toBe("loading");
    expect(afterStale.activeRequestId).toBe(2);

    // 新请求（2）到达：正常落盘
    const afterFresh = receiveFigureOutcome(afterStale, second.requestId, {
      ok: true,
      data: { ...READY_RESPONSE, alt: "最新结果" },
    });
    expect(afterFresh.phase.status).toBe("ready");
    if (afterFresh.phase.status === "ready") {
      expect(afterFresh.phase.draftAlt).toBe("最新结果");
    }
  });

  it("切题竞态：itemId 变化立即失效在途请求并清空候选态，旧响应到达时丢弃", () => {
    const s0 = createInitialFigureState("q1", "题干1");
    const req = startFigureRequest(s0, "", "generate");

    const switched = syncFigureContext(req.state, "q2", "题干2");
    expect(switched.itemId).toBe("q2");
    expect(switched.activeRequestId).toBeNull();
    expect(switched.phase).toEqual({ status: "idle", staleNotice: null });

    const afterLate = receiveFigureOutcome(switched, req.requestId, {
      ok: true,
      data: READY_RESPONSE,
    });
    expect(afterLate).toBe(switched);
  });

  it("改题干竞态：idle 无候选时不惊扰，loading/ready 时清理过时候选并提示重新生成", () => {
    const idle = createInitialFigureState("q1", "原题干");
    const idleEdited = syncFigureContext(idle, "q1", "原题干（修改中）");
    expect(idleEdited.phase).toEqual({ status: "idle", staleNotice: null });

    const req = startFigureRequest(idleEdited, "", "generate");
    const ready = receiveFigureOutcome(req.state, req.requestId, {
      ok: true,
      data: READY_RESPONSE,
    });
    expect(ready.phase.status).toBe("ready");

    const afterStemChange = syncFigureContext(ready, "q1", "新题干");
    expect(afterStemChange.activeRequestId).toBeNull();
    expect(afterStemChange.phase).toEqual({
      status: "idle",
      staleNotice: "题干已修改，请重新生成配图",
    });

    // 在途请求改题干后晚到也会被丢弃
    const req2 = startFigureRequest(afterStemChange, "", "generate");
    const stemChangedWhileLoading = syncFigureContext(req2.state, "q1", "再改一次");
    const afterLate = receiveFigureOutcome(stemChangedWhileLoading, req2.requestId, {
      ok: true,
      data: READY_RESPONSE,
    });
    expect(afterLate.phase).toEqual({
      status: "idle",
      staleNotice: "题干已修改，请重新生成配图",
    });
  });

  it("重绘与错误处理：普通重绘失败保留 draftSpec，409 冲突切至 error 需刷新", () => {
    const s0 = createInitialFigureState("q1", "题干");
    const req1 = startFigureRequest(s0, "", "generate");
    const ready = receiveFigureOutcome(req1.state, req1.requestId, {
      ok: true,
      data: READY_RESPONSE,
    });

    const edited = updateDraftAlt(
      updateDraftLegend(
        updateDraftSpec(ready, { ...M01_SPEC, a: 2 }),
        [{ symbol: "V", text: "新顶点" }],
      ),
      "新替代文本",
    );
    expect(edited.phase.status).toBe("ready");
    expect(startAdopting(edited)).toBeNull();
    expect(startAdopting(updateDraftSpec(edited, M01_SPEC))).not.toBeNull();

    const rerenderReq = startFigureRequest(edited, "", "rerender");
    expect(rerenderReq.state.phase.status).toBe("ready");
    if (rerenderReq.state.phase.status === "ready") {
      expect(rerenderReq.state.phase.rerendering).toBe(true);
    }

    const rerenderFail = receiveFigureOutcome(rerenderReq.state, rerenderReq.requestId, {
      ok: false,
      failure: { status: 400, code: "bad_request", message: "参数非法" },
    });
    expect(rerenderFail.phase.status).toBe("ready");
    if (rerenderFail.phase.status === "ready") {
      expect(rerenderFail.phase.rerendering).toBe(false);
      expect(rerenderFail.phase.adoptError).toBe("参数非法");
      expect(rerenderFail.phase.draftSpec).toEqual({ ...M01_SPEC, a: 2 });
    }

    const rerenderConflict = startFigureRequest(rerenderFail, "", "rerender");
    const afterConflict = receiveFigureOutcome(rerenderConflict.state, rerenderConflict.requestId, {
      ok: false,
      failure: { status: 409, code: "version_conflict", message: "版本冲突" },
    });
    expect(afterConflict.phase.status).toBe("error");
    if (afterConflict.phase.status === "error") {
      expect(afterConflict.phase.needsReload).toBe(true);
    }
  });

  it("采用配图流程：成功重置并允许落库，失败保留候选与错误信息，中途切题则放弃落库", () => {
    const s0 = createInitialFigureState("q1", "题干");
    const req = startFigureRequest(s0, "", "generate");
    const ready = receiveFigureOutcome(req.state, req.requestId, {
      ok: true,
      data: READY_RESPONSE,
    });

    // 采用失败
    const adopt1 = startAdopting(ready);
    expect(adopt1).not.toBeNull();
    if (adopt1 === null) return;
    const failed = finishAdoptingFailure(adopt1.state, adopt1.requestId, "上传失败");
    expect(failed.phase.status).toBe("ready");
    if (failed.phase.status === "ready") {
      expect(failed.phase.adopting).toBe(false);
      expect(failed.phase.adoptError).toBe("上传失败");
    }

    // 采用途中切题 -> 完成后 applied 必须为 false
    const adopt2 = startAdopting(failed);
    expect(adopt2).not.toBeNull();
    if (adopt2 === null) return;
    const switched = syncFigureContext(adopt2.state, "q2", "题干2");
    const lateAdopt = finishAdoptingSuccess(switched, adopt2.requestId);
    expect(lateAdopt.applied).toBe(false);

    // 正常采用成功
    const adopt3 = startAdopting(failed);
    expect(adopt3).not.toBeNull();
    if (adopt3 === null) return;
    const okAdopt = finishAdoptingSuccess(adopt3.state, adopt3.requestId);
    expect(okAdopt.applied).toBe(true);
    expect(okAdopt.state.phase).toEqual({ status: "idle", staleNotice: null });

    // 放弃
    const discarded = discardFigure(failed);
    expect(discarded.phase).toEqual({ status: "idle", staleNotice: null });
  });

  it("支持 CUSTOM 长尾模型、图内中文标注 draftAnnotations 更新与跨会话配方恢复 restoreFigureRecipe", () => {
    expect(figureTemplateMetaOf(CUSTOM_SPEC).id).toBe("CUSTOM");
    expect(figureTemplateMetaOf(CUSTOM_SPEC).subject).toBe("chemistry");
    expect(validateFigureSpec(CUSTOM_SPEC).ok).toBe(true);

    const customReady: Extract<FigureGenerateResponse, { readonly status: "ready" }> = {
      ...READY_RESPONSE,
      templateId: "CUSTOM",
      spec: CUSTOM_SPEC,
      alt: "制气洗气串联装置",
      annotations: [{ x: 0.25, y: 0.2, text: "发生瓶", anchor: "middle", boxed: true }],
      engineVersion: "svg-engine.v2",
      source: "deterministic",
      promptVersion: "manual",
    };

    const s0 = createInitialFigureState("q-custom", "制取气体并洗气");
    const loaded = loadFigureCandidate(s0, customReady);
    expect(loaded.phase.status).toBe("ready");
    if (loaded.phase.status !== "ready") return;
    expect(loaded.phase.draftAnnotations).toEqual([
      { x: 0.25, y: 0.2, text: "发生瓶", anchor: "middle", boxed: true },
    ]);

    const withNewAnn = updateDraftAnnotations(loaded, [
      ...loaded.phase.draftAnnotations,
      { x: 0.6, y: 0.3, text: "浓硫酸洗气", anchor: "start", boxed: true },
    ]);
    expect(withNewAnn.phase.status).toBe("ready");
    if (withNewAnn.phase.status === "ready") {
      expect(withNewAnn.phase.draftAnnotations).toHaveLength(2);
    }

    // 重绘响应未带 annotations 时保留本地正在编辑的 draftAnnotations
    const rerenderedReq = startFigureRequest(withNewAnn, "", "rerender");
    const { annotations: _omitted, ...customWithoutAnnotations } = customReady;
    const rerendered = receiveFigureOutcome(rerenderedReq.state, rerenderedReq.requestId, {
      ok: true,
      data: customWithoutAnnotations,
    });
    expect(rerendered.phase.status).toBe("ready");
    if (rerendered.phase.status === "ready") {
      expect(rerendered.phase.draftAnnotations).toHaveLength(2);
    }

    // 配方恢复：同题恢复成功，异题恢复被拦截
    const recipe: FigureRecipeRecord = {
      itemId: "q-custom",
      assetId: "asset-1",
      templateId: "CUSTOM",
      templateVersion: "svg-engine.v2",
      spec: CUSTOM_SPEC,
      alt: "保存的配方图",
      legend: [{ symbol: "A", text: "分液漏斗" }],
      annotations: [{ x: 0.3, y: 0.25, text: "已保存标注", anchor: "middle", boxed: true }],
      updatedAt: "2026-11-28T00:00:00.000Z",
    };
    const restored = restoreFigureRecipe(createInitialFigureState("q-custom", "题干"), recipe, customReady);
    expect(restored.phase.status).toBe("ready");
    if (restored.phase.status === "ready") {
      expect(restored.phase.draftSpec).toEqual(CUSTOM_SPEC);
      expect(restored.phase.draftAlt).toBe("保存的配方图");
      expect(restored.phase.draftLegend).toEqual([{ symbol: "A", text: "分液漏斗" }]);
      expect(restored.phase.draftAnnotations).toEqual(recipe.annotations);
    }

    const otherItem = createInitialFigureState("q-other", "其他题");
    const crossRestore = restoreFigureRecipe(otherItem, recipe, customReady);
    expect(crossRestore).toBe(otherItem);
  });

  it("覆盖物理 P01/P06/P09 与化学 C02/C03/C06/C07 新模板的轻量调参、校验与重绘流转", () => {
    const cases: readonly {
      readonly name: string;
      readonly initial: FigureSpec;
      readonly tweaked: FigureSpec;
      readonly invalidTweaked: FigureSpec;
      readonly expectedSubject: "physics" | "chemistry";
    }[] = [
      {
        name: "P01 串并联电路",
        initial: {
          templateId: "P01",
          topology: "series",
          components: [
            { kind: "resistor", label: "R1" },
            { kind: "bulb", label: "L1" },
          ],
          switchClosed: true,
          showCurrentArrow: false,
        },
        tweaked: {
          templateId: "P01",
          topology: "parallel",
          components: [
            { kind: "resistor", label: "R1" },
            { kind: "bulb", label: "L1" },
          ],
          switchClosed: false,
          showCurrentArrow: true,
        },
        invalidTweaked: {
          templateId: "P01",
          topology: "parallel",
          components: [{ kind: "resistor", label: "R1" }],
        },
        expectedSubject: "physics",
      },
      {
        name: "P06 反射与折射",
        initial: {
          templateId: "P06",
          phenomenon: "both",
          incidentAngleDeg: 30,
          n1: 1,
          n2: 1.5,
        },
        tweaked: {
          templateId: "P06",
          phenomenon: "refraction",
          incidentAngleDeg: 45,
          n1: 1,
          n2: 1.33,
        },
        invalidTweaked: {
          templateId: "P06",
          phenomenon: "refraction",
          incidentAngleDeg: 60,
          n1: 1.5,
          n2: 1,
        },
        expectedSubject: "physics",
      },
      {
        name: "C02 蒸馏装置",
        initial: {
          templateId: "C02",
          condenserFlow: "bottom_in_top_out",
          thermometerPosition: "branch",
          heatSource: "alcohol_lamp",
        },
        tweaked: {
          templateId: "C02",
          condenserFlow: "bottom_in_top_out",
          thermometerPosition: "branch",
          heatSource: "water_bath",
        },
        invalidTweaked: {
          templateId: "C02",
          condenserFlow: "top_in_bottom_out",
          thermometerPosition: "liquid",
        },
        expectedSubject: "chemistry",
      },
      {
        name: "C03 滴定装置",
        initial: {
          templateId: "C03",
          buretteType: "acid",
          readingMl: 22.4,
          showZoomScale: true,
        },
        tweaked: {
          templateId: "C03",
          buretteType: "alkali",
          readingMl: 18.6,
          showZoomScale: false,
        },
        invalidTweaked: {
          templateId: "C03",
          buretteType: "acid",
          showZoomScale: true,
        },
        expectedSubject: "chemistry",
      },
      {
        name: "C06 简单有机结构式",
        initial: {
          templateId: "C06",
          molecule: "ethanol",
          showHydrogens: true,
        },
        tweaked: {
          templateId: "C06",
          molecule: "acetic_acid",
          showHydrogens: false,
        },
        invalidTweaked: {
          templateId: "C06",
          molecule: "custom_chain",
        },
        expectedSubject: "chemistry",
      },
      {
        name: "C07 离子与粒子示意",
        initial: {
          templateId: "C07",
          mode: "solution",
          species: [
            { symbol: "Na+", count: 3, style: "circle_filled" },
            { symbol: "Cl-", count: 3, style: "circle_open" },
          ],
          containerLabel: "NaCl 溶液",
        },
        tweaked: {
          templateId: "C07",
          mode: "reaction",
          species: [{ symbol: "H+", count: 2, style: "circle_filled" }],
          afterSpecies: [{ symbol: "H2", count: 1, style: "circle_open" }],
          containerLabel: "反应前后",
        },
        invalidTweaked: {
          templateId: "C07",
          mode: "reaction",
          species: [{ symbol: "H+", count: 2, style: "circle_filled" }],
        },
        expectedSubject: "chemistry",
      },
    ];

    for (const item of cases) {
      expect(figureTemplateMetaOf(item.initial).subject, item.name).toBe(
        item.expectedSubject,
      );
      expect(validateFigureSpec(item.initial).ok, `${item.name} initial`).toBe(true);
      expect(validateFigureSpec(item.tweaked).ok, `${item.name} tweaked`).toBe(true);
      expect(validateFigureSpec(item.invalidTweaked).ok, `${item.name} invalid`).toBe(false);

      const s0 = createInitialFigureState(`item-${item.initial.templateId}`, `${item.name} 题干`);
      const genReq = startFigureRequest(s0, item.name, "generate");
      const genResp: Extract<FigureGenerateResponse, { readonly status: "ready" }> = {
        ...READY_RESPONSE,
        templateId: item.initial.templateId,
        spec: item.initial,
        alt: `${item.name} 预览`,
      };
      const ready = receiveFigureOutcome(genReq.state, genReq.requestId, {
        ok: true,
        data: genResp,
      });
      expect(ready.phase.status).toBe("ready");

      const updated = updateDraftSpec(ready, item.tweaked);
      expect(updated.phase.status).toBe("ready");
      if (updated.phase.status === "ready") {
        expect(updated.phase.draftSpec).toEqual(item.tweaked);
      }

      const rerenderReq = startFigureRequest(updated, "", "rerender");
      expect(rerenderReq.state.phase.status).toBe("ready");
      if (rerenderReq.state.phase.status === "ready") {
        expect(rerenderReq.state.phase.rerendering).toBe(true);
      }

      const rerenderResp: Extract<FigureGenerateResponse, { readonly status: "ready" }> = {
        ...genResp,
        spec: item.tweaked,
        alt: `${item.name} 重绘后`,
      };
      const rerendered = receiveFigureOutcome(rerenderReq.state, rerenderReq.requestId, {
        ok: true,
        data: rerenderResp,
      });
      expect(rerendered.phase.status).toBe("ready");
      if (rerendered.phase.status === "ready") {
        expect(rerendered.phase.rerendering).toBe(false);
        expect(rerendered.phase.draftSpec).toEqual(item.tweaked);
        expect(rerendered.phase.candidate.alt).toBe(`${item.name} 重绘后`);
      }

      const adoptReq = startAdopting(rerendered);
      expect(adoptReq).not.toBeNull();
      if (adoptReq !== null) {
        const adopted = finishAdoptingSuccess(adoptReq.state, adoptReq.requestId);
        expect(adopted.applied).toBe(true);
        expect(adopted.state.phase).toEqual({ status: "idle", staleNotice: null });
      }
    }

    // 确认全量 24 类均具备有效的学科元信息
    expect(FIGURE_TEMPLATE_IDS).toHaveLength(24);
    for (const id of FIGURE_TEMPLATE_IDS) {
      expect(["math", "physics", "chemistry"]).toContain(FIGURE_TEMPLATE_META[id].subject);
    }
  });
});

it("选项或版本发生变化，旧候选和在途上传不得覆盖现有题目", () => {
  const state = createInitialFigureState("q01","画图","v1-A");
  const ready = loadFigureCandidate(state,READY_RESPONSE);
  expect(syncFigureContext(ready,"q01","画图","v1-A")).toBe(ready);
  const adopting = startAdopting(ready)!;
  for (const context of ["v1-B","v2-A"]) {
    const fresh = syncFigureContext(adopting.state,"q01","画图",context);
    expect(fresh.phase.status).toBe("idle");
    expect(finishAdoptingSuccess(fresh,adopting.requestId).applied).toBe(false);
  }
});

it("旧候选带有受保护的顶点，必须先重新渲染再采用", () => {
  const state = createInitialFigureState("q01","求二次函数顶点坐标");
  const ready = loadFigureCandidate(state,READY_RESPONSE);
  expect(startAdopting(ready)).toBeNull();
});
