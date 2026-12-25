import { afterEach, describe, expect, it, vi } from "vitest";
import { waitForDraftTasks, withoutEntry } from "./useGenerationWorkspace";

afterEach(() => { vi.useRealTimers(); });

describe("保存前等待配图和解析", () => {
  it("部分任务失败时仍等待其他任务，全部完成后清除超时计时器", async () => {
    vi.useFakeTimers();
    let finish: () => void = () => { throw new Error("尚未注册任务"); };
    const other = new Promise<void>(resolve => { finish = resolve; });
    const finished = vi.fn();
    const waiting = waitForDraftTasks([Promise.reject(new Error("取消")), other], 100).then(finished);
    await vi.advanceTimersByTimeAsync(50);
    expect(finished).not.toHaveBeenCalled();
    finish();
    await waiting;
    expect(finished).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("到时只解除等待，原任务稍后仍可完成", async () => {
    vi.useFakeTimers();
    let finish: () => void = () => { throw new Error("尚未注册任务"); };
    const applied = vi.fn();
    const slow = new Promise<void>(resolve => { finish = resolve; }).then(applied);
    const waiting = waitForDraftTasks([slow], 100);
    await vi.advanceTimersByTimeAsync(100);
    await waiting;
    expect(applied).not.toHaveBeenCalled();
    finish();
    await slow;
    expect(applied).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("按题取消只移除目标题，重复取消保留其余状态的引用", () => {
  const original = Object.freeze({ one: 0, two: 2 });
  const next = withoutEntry(original, "one");
  expect(original.one).toBe(0);
  expect(next).toEqual({ two: 2 });
  expect(withoutEntry(next, "one")).toBe(next);
});
