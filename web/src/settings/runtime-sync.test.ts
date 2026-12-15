import { describe, expect, it } from "vitest";

import type { LlmModeName, LlmSettingsResponse } from "@intentform/schema";

import type { ApiResult } from "../api/http";
import { createRuntimeModeCoordinator, createRuntimeModeSaver } from "./runtime-sync";

function makeSettingsResponse(mode: LlmModeName): LlmSettingsResponse {
  return {
    ok: true,
    mode,
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    reasoningEffort: "medium",
    hasApiKey: true,
    searchBaseUrl: "",
    hasSearchKey: false,
    canEdit: true,
  };
}

describe("createRuntimeModeSaver（#1 离页延迟响应与并发乱序竞态回归）", () => {
  it("保存 live → replay 期间子页面卸载，延迟响应返回后仍同步更新常驻外壳 runtimeMode", async () => {
    let settingsPageAlive = true;
    const localUiUpdates: string[] = [];
    const committedModes: LlmModeName[] = [];

    let resolveSave: ((value: ApiResult<LlmSettingsResponse>) => void) | undefined;
    const saver = createRuntimeModeSaver({
      updateLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolveSave = resolve;
        }),
      onModeCommitted: (mode) => {
        committedModes.push(mode);
      },
      isHostAlive: () => true,
    });

    const pending = saver({
      mode: "replay",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      searchBaseUrl: "",
    }).then((outcome) => {
      // 模拟 SettingsPage 在响应返回前已切回 `/` 卸载：仅跳过局部 UI 更新。
      if (!settingsPageAlive) return outcome;
      if (outcome.ok) localUiUpdates.push(outcome.data.mode);
      return outcome;
    });

    // 请求未返回前离页卸载 SettingsPage
    settingsPageAlive = false;
    expect(committedModes).toEqual([]);

    resolveSave?.({ ok: true, data: makeSettingsResponse("replay") });
    const outcome = await pending;

    expect(outcome.ok).toBe(true);
    expect(committedModes).toEqual(["replay"]);
    expect(localUiUpdates).toEqual([]);
  });

  it("两次重叠保存乱序返回：晚到的旧请求不会覆盖新请求的运行模式", async () => {
    const committedModes: LlmModeName[] = [];
    const resolvers: Array<(value: ApiResult<LlmSettingsResponse>) => void> = [];

    const saver = createRuntimeModeSaver({
      updateLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolvers.push(resolve);
        }),
      onModeCommitted: (mode) => {
        committedModes.push(mode);
      },
    });

    const req1 = saver({ mode: "replay", baseUrl: "", model: "", searchBaseUrl: "" });
    const req2 = saver({ mode: "live", baseUrl: "", model: "", searchBaseUrl: "" });

    // 第二次保存先返回 live，第一次保存晚到返回 replay
    resolvers[1]?.({ ok: true, data: makeSettingsResponse("live") });
    await req2;
    expect(committedModes).toEqual(["live"]);

    resolvers[0]?.({ ok: true, data: makeSettingsResponse("replay") });
    await req1;
    expect(committedModes).toEqual(["live"]);
  });

  it("保存失败时不触发 runtimeMode 提交", async () => {
    const committedModes: LlmModeName[] = [];
    const saver = createRuntimeModeSaver({
      updateLlmSettings: async () => ({
        ok: false,
        failure: { status: 403, code: "forbidden", message: "无权修改" },
      }),
      onModeCommitted: (mode) => {
        committedModes.push(mode);
      },
    });

    const result = await saver({ mode: "live", baseUrl: "", model: "", searchBaseUrl: "" });
    expect(result.ok).toBe(false);
    expect(committedModes).toEqual([]);
  });
});

describe("createRuntimeModeCoordinator（Round 3：离页重进晚到 GET 不覆盖 POST）", () => {
  it("POST(live→replay) 发起后重进触发 GET 拿到旧 live，POST 先返回 replay、GET 晚到返回 live：runtimeMode 保持 replay 不倒退", async () => {
    const committedModes: string[] = [];
    let resolvePost: ((v: ApiResult<LlmSettingsResponse>) => void) | undefined;
    let resolveGet: ((v: ApiResult<LlmSettingsResponse>) => void) | undefined;

    const coordinator = createRuntimeModeCoordinator({
      getLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolveGet = resolve;
        }),
      updateLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolvePost = resolve;
        }),
      onModeCommitted: (mode) => {
        committedModes.push(mode);
      },
    });

    // 1) 发起保存 live -> replay
    const postPromise = coordinator.saveSettings({
      mode: "replay",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      searchBaseUrl: "",
    });
    // 2) 离页后立刻重进设置页，触发 GET（服务端尚未落完 POST，拿到旧 live）
    const getPromise = coordinator.loadSettings();

    // 3) POST 先 resolve -> replay
    resolvePost?.({ ok: true, data: makeSettingsResponse("replay") });
    const postOutcome = await postPromise;
    expect(postOutcome.ok).toBe(true);
    expect(committedModes).toEqual(["replay"]);

    // 4) 过期 GET 晚到 resolve -> live，必须被丢弃且绝不把 runtimeMode 倒退回 live
    resolveGet?.({ ok: true, data: makeSettingsResponse("live") });
    const getResult = await getPromise;
    expect(getResult.stale).toBe(true);
    if (getResult.stale) {
      expect(getResult.committedSettings?.mode).toBe("replay");
    }
    expect(committedModes).toEqual(["replay"]);
  });

  it("GET 先于 POST 发起且晚于 POST 返回：过期 GET 快照同样被丢弃不倒退", async () => {
    const committedModes: string[] = [];
    let resolvePost: ((v: ApiResult<LlmSettingsResponse>) => void) | undefined;
    let resolveGet: ((v: ApiResult<LlmSettingsResponse>) => void) | undefined;

    const coordinator = createRuntimeModeCoordinator({
      getLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolveGet = resolve;
        }),
      updateLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolvePost = resolve;
        }),
      onModeCommitted: (mode) => {
        committedModes.push(mode);
      },
    });

    const getPromise = coordinator.loadSettings();
    const postPromise = coordinator.saveSettings({
      mode: "replay",
      baseUrl: "",
      model: "",
      searchBaseUrl: "",
    });

    resolvePost?.({ ok: true, data: makeSettingsResponse("replay") });
    await postPromise;
    expect(committedModes).toEqual(["replay"]);

    resolveGet?.({ ok: true, data: makeSettingsResponse("live") });
    const getResult = await getPromise;
    expect(getResult.stale).toBe(true);
    expect(committedModes).toEqual(["replay"]);
  });

  it("POST 在途时重进触发的 GET 即使比 POST 先返回旧 live，也等待 POST 收口并采用最新 replay", async () => {
    const committedModes: string[] = [];
    let resolvePost: ((v: ApiResult<LlmSettingsResponse>) => void) | undefined;
    let resolveGet: ((v: ApiResult<LlmSettingsResponse>) => void) | undefined;

    const coordinator = createRuntimeModeCoordinator({
      getLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolveGet = resolve;
        }),
      updateLlmSettings: () =>
        new Promise<ApiResult<LlmSettingsResponse>>((resolve) => {
          resolvePost = resolve;
        }),
      onModeCommitted: (mode) => {
        committedModes.push(mode);
      },
    });

    const postPromise = coordinator.saveSettings({
      mode: "replay",
      baseUrl: "",
      model: "",
      searchBaseUrl: "",
    });
    const getPromise = coordinator.loadSettings();

    // GET 先返回旧 live
    resolveGet?.({ ok: true, data: makeSettingsResponse("live") });
    await Promise.resolve();
    expect(committedModes).toEqual([]);

    // 随后 POST 返回 replay
    resolvePost?.({ ok: true, data: makeSettingsResponse("replay") });
    await postPromise;
    const getResult = await getPromise;

    expect(getResult.stale).toBe(true);
    if (getResult.stale) {
      expect(getResult.committedSettings?.mode).toBe("replay");
    }
    expect(committedModes).toEqual(["replay"]);
  });
});
