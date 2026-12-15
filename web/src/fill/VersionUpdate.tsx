import { useState } from "react";
import { COLLECTION_CLOSED_MESSAGE, type FillViewResponse } from "@intentform/schema";
import type { FillApi } from "../api/fill";
import type { AnswerState } from "./answers";
import { mapFillLoad, type FillLoad } from "./errors";
import { compareVersions, type VersionChange } from "./version-change";

interface VersionUpdateProps {
  readonly api: FillApi;
  readonly view: FillViewResponse;
  readonly answers: AnswerState;
  readonly onSwitch: (next: FillViewResponse, change: VersionChange) => void;
}

export function VersionUpdate({ api, view, answers, onSwitch }: VersionUpdateProps): JSX.Element {
  const [latest, setLatest] = useState<FillLoad | "loading" | null>(null);
  const check = (): void => {
    if (latest === "loading") return;
    setLatest("loading");
    void api.load(view.slug).then(result => setLatest(mapFillLoad(result)));
  };
  const result = latest === "loading" ? null : latest;
  const next = result?.kind === "ready" ? result.view : null;
  const change = next && compareVersions(view, next, answers);
  const error = result?.kind === "error" ? result.message
    : next?.collectionStatus?.closed ? COLLECTION_CLOSED_MESSAGE
    : next && !change ? "链接对应的内容已更换，请联系老师确认。" : null;
  const button = "min-h-[44px] rounded-sm border border-accent px-2 py-1 text-sm text-accent disabled:opacity-50";
  return (
    <section className="rounded-md border border-danger bg-surface p-2" role="alert" data-testid="fill-conflict">
      <p className="m-0 text-sm text-danger">老师已更新题目，本次还没有提交。</p>
      {error && <p className="m-0 mt-1 text-sm text-danger">{error}</p>}
      {next && change && !error ? (
        <>
          <p className="m-0 mt-1 text-sm text-ink">
            {change.discarded.length > 0 &&
              `原第 ${change.discarded.join("、")} 题有变化，作答不会带到新版。`}
            {Object.keys(change.kept).length > 0 && `可保留 ${Object.keys(change.kept).length} 道题的作答。`}
            请检查新版后再提交。
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={button} data-testid="fill-switch" onClick={() => onSwitch(next, change)}>
              切换到新版
            </button>
            <button type="button" className="min-h-[44px] px-2 text-sm text-ink" data-testid="fill-stay"
              onClick={() => setLatest(null)}>先查看原作答</button>
          </div>
        </>
      ) : (
        <button type="button" className={button + " mt-2"} data-testid="fill-check-update"
          disabled={latest === "loading"} onClick={check}>
          {latest === "loading" ? "正在查看…" : error ? "重新查看" : "查看新版"}
        </button>
      )}
    </section>
  );
}
