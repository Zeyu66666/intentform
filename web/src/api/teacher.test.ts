/**
 * `teacher.ts` 的请求形状测试：只验"发出去的到底是不是那一个请求"。
 *
 * 这一层最容易悄悄坏掉的地方不是逻辑，而是路径/方法/CSRF 三件套之一写错——
 * 逻辑测试全绿、真机上却 404 或 403。所以这里断的是字面量路径，而不是
 * `API_PATHS.patchForm("form-1")` 自己（用常量断言常量，两边一起错也发现不了）。
 */

import { describe, expect, it } from "vitest";

import { CSRF_HEADER, CSRF_HEADER_VALUE, createHttpClient } from "./http";
import { createTeacherApi } from "./teacher";

interface Captured {
  readonly url: string;
  readonly init: RequestInit;
}

function recordingFetch(response: Response, captured: Captured[]): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    captured.push({ url: String(input), init: init ?? {} });
    return Promise.resolve(response);
  }) as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function apiFor(response: Response, captured: Captured[]) {
  return createTeacherApi(createHttpClient({ fetchImpl: recordingFetch(response, captured) }));
}

it("独立审题只发这次选择的题目，携带防伪头和可取消信号",async()=>{
  const captured: Captured[]=[];
  const api=apiFor(jsonResponse({rows:[],mode:"model",calls:0,promptVersion:"test"}),captured);
  const controller=new AbortController();
  const body={mode:"model",kind:"quiz",tasks:[{number:5,item:{
    id:"q_5",type:"short",title:"给出反例",required:true,maxLength:200}}]} as const;
  const result=await api.independentReview(body,controller.signal);
  expect(result.ok).toBe(true);
  expect(captured).toHaveLength(1);
  expect(captured[0]).toMatchObject({url:"/api/items/review",init:{
    method:"POST",credentials:"include",headers:{[CSRF_HEADER]:CSRF_HEADER_VALUE}}});
  expect(captured[0]?.init.body).toBe(JSON.stringify(body));
  expect(captured[0]?.init.signal).toBe(controller.signal);
});

const PATCH_OK = {
  ok: true,
  form: {
    id: "form-1",
    title: "第一单元小测",
    kind: "quiz",
    status: "draft",
    draftVersionId: "ver-2",
    updatedAt: "2024-05-01T00:00:00.000Z",
  },
  version: {
    id: "ver-2",
    n: 2,
    source: "patch",
    promptVersion: "manual",
    createdAt: "2024-05-01T00:00:00.000Z",
  },
  schema: { meta: { version: 1, kind: "quiz", title: "第一单元小测" }, items: [] },
  changes: [{ op: "setScore", itemId: "q-single", where: "第 1 题", before: "5 分", after: "8 分" }],
};

describe("teacherApi.deleteForm", () => {
  it("DELETE /api/forms/:id，带 CSRF 头且不发送请求体", async () => {
    const captured: Captured[] = [];
    const api = apiFor(jsonResponse({ ok: true, formId: "form-1" }), captured);

    const result = await api.deleteForm("form-1");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.formId).toBe("form-1");
    const [sent] = captured;
    expect(sent?.url).toBe("/api/forms/form-1");
    expect(sent?.init.method).toBe("DELETE");
    expect(sent?.init.credentials).toBe("include");
    expect(sent?.init.body).toBeUndefined();
    const headers = sent?.init.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
    expect(headers["Content-Type"]).toBeUndefined();
  });
});

describe("teacherApi.patchForm", () => {
  it("PATCH /api/forms/:id，带 CSRF 头与请求体", async () => {
    const captured: Captured[] = [];
    const api = apiFor(jsonResponse(PATCH_OK), captured);

    const request = {
      baseVersionId: "ver-1",
      ops: [{ op: "setScore", itemId: "q-single", score: 8 } as const],
    };
    const result = await api.patchForm("form-1", request);

    expect(result.ok).toBe(true);
    const [sent] = captured;
    expect(sent?.url).toBe("/api/forms/form-1");
    expect(sent?.init.method).toBe("PATCH");
    expect(sent?.init.credentials).toBe("include");
    const headers = sent?.init.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(sent?.init.body))).toEqual(request);
  });

  it("409 版本冲突：状态码与契约错误码原样透给上层，让界面自己决定不自动重试", async () => {
    const captured: Captured[] = [];
    const api = apiFor(
      jsonResponse({ ok: false, error: "version_conflict", message: "版本已更新" }, 409),
      captured,
    );

    const result = await api.patchForm("form-1", {
      baseVersionId: "ver-stale",
      ops: [{ op: "setScore", itemId: "q-single", score: 8 }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.status).toBe(409);
    expect(result.failure.code).toBe("version_conflict");
  });
});

describe("teacherApi.undoDraft", () => {
  it("POST /api/forms/:id/undo，带 CSRF 头与 fromVersionId", async () => {
    const captured: Captured[] = [];
    const api = apiFor(
      jsonResponse({
        ...PATCH_OK,
        version: { ...PATCH_OK.version, id: "ver-1", n: 1 },
        undone: true,
      }),
      captured,
    );

    const result = await api.undoDraft("form-1", { fromVersionId: "ver-2" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.undone).toBe(true);
    const [sent] = captured;
    expect(sent?.url).toBe("/api/forms/form-1/undo");
    expect(sent?.init.method).toBe("POST");
    const headers = sent?.init.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
    expect(JSON.parse(String(sent?.init.body))).toEqual({ fromVersionId: "ver-2" });
  });

  it("已经是第一个版本：undone === false 是正常返回，不是失败", async () => {
    const captured: Captured[] = [];
    const api = apiFor(jsonResponse({ ...PATCH_OK, undone: false }), captured);

    const result = await api.undoDraft("form-1", { fromVersionId: "ver-1" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.undone).toBe(false);
  });
});

describe("teacherApi.rewriteExplanation", () => {
  it("POST /api/items/rewrite-explanation，带 CSRF 头与题干/新答案载荷", async () => {
    const captured: Captured[] = [];
    const api = apiFor(
      jsonResponse({
        ok: true,
        explanation: "由题意选 a。",
        source: "mock",
        promptVersion: "explain.v1",
      }),
      captured,
    );

    const request = {
      item: {
        id: "q_rewrite_1",
        type: "single" as const,
        title: "1+1=?",
        required: true,
        options: [
          { id: "a", text: "2" },
          { id: "b", text: "3" },
        ],
        answer: "a",
        score: 5,
      },
      verifyReason: "1+1=2 对应选项 a",
    };
    const result = await api.rewriteExplanation(request);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.explanation).toBe("由题意选 a。");
    const [sent] = captured;
    expect(sent?.url).toBe("/api/items/rewrite-explanation");
    expect(sent?.init.method).toBe("POST");
    expect(sent?.init.credentials).toBe("include");
    const headers = sent?.init.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
    expect(JSON.parse(String(sent?.init.body))).toEqual(request);
  });
});

describe("teacherApi.previewFigure", () => {
  it("POST /api/figure/preview，带 CSRF 头且仅传题干/选项（零答案字段）", async () => {
    const captured: Captured[] = [];
    const api = apiFor(
      jsonResponse({
        ok: true,
        status: "unsupported",
        reason: "演示",
        suggestion: "手工上传",
        source: "mock",
        promptVersion: "figure.v3",
      }),
      captured,
    );

    const request = {
      itemId: "q_fig_1",
      stem: "已知抛物线 y = x^2 - 2x",
      options: ["(1, -1)", "(0, 0)"],
    };
    const result = await api.previewFigure(request);

    expect(result.ok).toBe(true);
    const [sent] = captured;
    expect(sent?.url).toBe("/api/figure/preview");
    expect(sent?.init.method).toBe("POST");
    expect(sent?.init.credentials).toBe("include");
    const headers = sent?.init.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe(CSRF_HEADER_VALUE);
    expect(JSON.parse(String(sent?.init.body))).toEqual(request);
  });
});

describe("配图取消", () => {
  it("批量和单题生成、上传均把取消信号传给请求", async () => {
    const calls: Captured[] = [];
    const controller = new AbortController();
    const { signal } = controller;
    await apiFor(jsonResponse({}), calls).generateFigure("form", { itemId: "q_1", baseVersionId: "v_1" }, signal);
    await apiFor(jsonResponse({}), calls).uploadAsset("form", new File(["abc"], "img.png"), signal);
    await apiFor(jsonResponse({}), calls).previewFigure({ itemId: "q_1", stem: "绘制图像" }, signal);
    expect(calls).toHaveLength(3);
    controller.abort();
    for (const call of calls) {
      expect(call.init.signal).toBe(signal);
      expect(call.init.signal?.aborted).toBe(true);
    }
  });

  it("切题时仍在读取的文件不再发出上传请求", async () => {
    const calls: Captured[] = [];
    const controller = new AbortController();
    const file = { size: 1, name: "img.png", arrayBuffer: async () => {
      controller.abort();
      return new ArrayBuffer(1);
    } };
    const result = await apiFor(jsonResponse({}), calls).uploadAsset("form", file, controller.signal);
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

it("同题绘图设置按操作顺序写入，首笔失败不阻塞后续，其他题独立", async () => {
  const calls: string[] = [];
  let finish = (): void => { throw new Error("尚未发送"); };
  const api = createTeacherApi(createHttpClient({ fetchImpl: async (url, init) => {
    calls.push(`${init?.method} ${String(url).split("/").at(-1)}`);
    if (calls.length === 1) return new Promise<Response>(resolve => {
      finish = () => resolve(jsonResponse({}, 500));
    });
    return jsonResponse({ ok: true });
  } }));
  const first = api.saveFigureRecipe("form", "one", {
    assetId: "image", alt: "", legend: [], spec: { templateId: "M01", a: 1, b: 0, c: 0, xMin: -2, xMax: 2,
      showAxisOfSymmetry: false, showRoots: false, showVertex: false, showYIntercept: false },
  });
  const second = api.deleteFigureRecipe("form", "one");
  await api.deleteFigureRecipe("form", "two");
  expect(calls).toEqual(["PUT one", "DELETE two"]);
  finish();
  expect((await first).ok).toBe(false);
  expect((await second).ok).toBe(true);
  expect(calls).toEqual(["PUT one", "DELETE two", "DELETE one"]);
});
