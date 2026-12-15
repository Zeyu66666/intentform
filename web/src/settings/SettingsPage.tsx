/**
 * 模型设置 `/settings`（2026-11-03）。
 *
 * 四个模式与端点、模型名都在这里改；API Key 只提交给服务端、只存进程内存、
 * 永不回显。留空表示保持原 Key，避免改端点时被迫重输。
 *
 * 这条页面不写 `.env`：重启服务后回到环境变量里的启动配置。界面把这句话写出来，
 * 免得有人以为网页改完就永久生效。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  LLM_MODES,
  LLM_MODE_LABELS,
  LLM_REASONING_EFFORTS,
  LLM_REASONING_EFFORT_LABELS,
  type LlmModeName,
  type LlmModelsRequest,
  type LlmModelsResponse,
  type LlmReasoningEffort,
  type LlmSettingsResponse,
} from "@intentform/schema";

import { describeFailure } from "../api/failures";
import { createHttpClient, type ApiResult } from "../api/http";
import { createTeacherApi } from "../api/teacher";
import {
  createRuntimeModeCoordinator,
  type LoadLlmSettingsResult,
  type UpdateLlmSettingsFn,
} from "./runtime-sync";

const PAGE = "mx-auto w-full max-w-3xl px-2 py-3" as const;
const INPUT =
  "mt-1 min-h-[44px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink focus:outline-none focus:ring-1 focus:ring-accent";

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly settings: LlmSettingsResponse };

export interface SettingsPageProps {
  readonly onRuntimeModeChange?: (mode: LlmModeName) => void;
  /** 由常驻路由外壳注入的跨路由读取函数：与保存共享单调版本守卫，防止晚到 GET 覆盖已提交 POST。 */
  readonly onLoadLlmSettings?: () => Promise<LoadLlmSettingsResult>;
  /** 由常驻路由外壳注入的跨路由保存函数：即使本页在请求途中卸载仍会同步顶栏与生成页运行模式。 */
  readonly onSaveLlmSettings?: UpdateLlmSettingsFn;
  /** 可选注入的模型拉取函数（测试用），缺省调用 `/api/settings/llm/models`。 */
  readonly onListLlmModels?: (request?: LlmModelsRequest) => Promise<ApiResult<LlmModelsResponse>>;
}

/** 根据当前输入过滤下拉候选；点击展开或刚拉取完成时展示全量列表，避免像原生 datalist 那样藏掉其它模型。 */
export function filterModelOptions(
  models: readonly string[],
  query: string,
  filterActive: boolean,
): readonly string[] {
  if (!filterActive) return models;
  const keyword = query.trim().toLowerCase();
  if (keyword === "") return models;
  return models.filter((entry) => entry.toLowerCase().includes(keyword));
}

export function SettingsPage({
  onRuntimeModeChange,
  onLoadLlmSettings,
  onSaveLlmSettings,
  onListLlmModels,
}: SettingsPageProps = {}): JSX.Element {
  const api = useMemo(() => createTeacherApi(createHttpClient()), []);
  const onRuntimeModeChangeRef = useRef(onRuntimeModeChange);
  onRuntimeModeChangeRef.current = onRuntimeModeChange;
  const standaloneCoordinator = useMemo(
    () =>
      createRuntimeModeCoordinator({
        getLlmSettings: api.getLlmSettings,
        updateLlmSettings: api.updateLlmSettings,
        onModeCommitted: (nextMode) => {
          onRuntimeModeChangeRef.current?.(nextMode as LlmModeName);
        },
      }),
    [api],
  );
  const loadLlmSettings = onLoadLlmSettings ?? standaloneCoordinator.loadSettings;
  const saveLlmSettings: UpdateLlmSettingsFn =
    onSaveLlmSettings ?? standaloneCoordinator.saveSettings;
  const listLlmModels = onListLlmModels ?? api.listLlmModels;
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [mode, setMode] = useState<LlmModeName>("mock");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [reasoningEffort, setReasoningEffort] = useState<LlmReasoningEffort>("medium");
  const [apiKey, setApiKey] = useState("");
  const [searchBaseUrl, setSearchBaseUrl] = useState("");
  const [searchApiKey, setSearchApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ readonly tone: "success" | "error"; readonly text: string } | null>(
    null,
  );
  const [availableModels, setAvailableModels] = useState<readonly string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [filterActive, setFilterActive] = useState(false);
  const [activeOptionIndex, setActiveOptionIndex] = useState(-1);
  const modelFetchSeqRef = useRef(0);
  const comboboxRef = useRef<HTMLDivElement | null>(null);

  const invalidateModels = useCallback((): void => {
    // 切换模式、端点或凭据时，旧请求即使最后完成也不能写回当前列表。
    modelFetchSeqRef.current += 1;
    setModelsLoading(false);
    setAvailableModels([]);
    setDropdownOpen(false);
    setFilterActive(false);
    setActiveOptionIndex(-1);
    setModelsError(null);
  }, []);

  const fetchModels = useCallback(
    (
      request: LlmModelsRequest,
      options: { readonly openOnSuccess: boolean; readonly silentError: boolean },
    ): void => {
      const seq = modelFetchSeqRef.current + 1;
      modelFetchSeqRef.current = seq;
      setModelsLoading(true);
      if (!options.silentError) setModelsError(null);
      void listLlmModels(request).then((outcome) => {
        if (!aliveRef.current || modelFetchSeqRef.current !== seq) return;
        setModelsLoading(false);
        if (!outcome.ok) {
          if (!options.silentError) {
            setModelsError(
              describeFailure(outcome.failure, { notFound: "拉取模型接口不存在" }),
            );
          }
          return;
        }
        setModelsError(null);
        setAvailableModels(outcome.data.models);
        if (options.openOnSuccess) {
          setFilterActive(false);
          setActiveOptionIndex(-1);
          setDropdownOpen(outcome.data.models.length > 0);
          if (outcome.data.models.length === 0) {
            setModelsError("端点返回了空模型列表，请手动输入模型名。");
          }
        }
      });
    },
    [listLlmModels],
  );

  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (comboboxRef.current !== null && !comboboxRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [dropdownOpen]);

  useEffect(() => {
    let cancelled = false;
    const applySettings = (settings: LlmSettingsResponse): void => {
      setLoad({ status: "ready", settings });
      invalidateModels();
      setMode(settings.mode);
      setBaseUrl(settings.baseUrl);
      setModel(settings.model);
      setReasoningEffort(settings.reasoningEffort);
      setSearchBaseUrl(settings.searchBaseUrl);
      if (
        settings.canEdit &&
        (settings.mode === "mock" ||
          settings.mode === "replay" ||
          settings.hasApiKey)
      ) {
        fetchModels(
          { mode: settings.mode, baseUrl: settings.baseUrl },
          { openOnSuccess: false, silentError: true },
        );
      }
    };
    void loadLlmSettings().then((loaded) => {
      if (cancelled) return;
      if (loaded.stale) {
        if (loaded.committedSettings !== null) {
          applySettings(loaded.committedSettings);
        }
        return;
      }
      const outcome = loaded.outcome;
      if (!outcome.ok) {
        setLoad({ status: "error", message: describeFailure(outcome.failure, { notFound: "设置接口不存在" }) });
        return;
      }
      applySettings(outcome.data);
    });
    return () => {
      cancelled = true;
    };
  }, [loadLlmSettings, fetchModels, invalidateModels]);

  if (load.status === "loading") {
    return <main className={PAGE}><p className="text-sm text-muted">正在读取模型设置…</p></main>;
  }
  if (load.status === "error") {
    return (
      <main className={PAGE}>
        <p className="text-sm text-danger" role="alert">{load.message}</p>
      </main>
    );
  }

  const canEdit = load.settings.canEdit;

  const save = (): void => {
    if (busy || !canEdit) return;
    setBusy(true);
    setNotice(null);
    void saveLlmSettings({
      mode,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      reasoningEffort,
      ...(apiKey.trim() === "" ? {} : { apiKey: apiKey.trim() }),
      searchBaseUrl: searchBaseUrl.trim(),
      ...(searchApiKey.trim() === "" ? {} : { searchApiKey: searchApiKey.trim() }),
    }).then((outcome) => {
      // 跨路由运行模式同步已由 `saveLlmSettings`（`RouteView` 或 `standaloneSaver`）无条件提交；
      // 本页卸载后只跳过局部 UI 状态更新。
      if (!aliveRef.current) return;
      setBusy(false);
      if (!outcome.ok) {
        setNotice({ tone: "error", text: describeFailure(outcome.failure, { notFound: "设置接口不存在" }) });
        return;
      }
      setLoad({ status: "ready", settings: outcome.data });
      invalidateModels();
      setMode(outcome.data.mode);
      setBaseUrl(outcome.data.baseUrl);
      setModel(outcome.data.model);
      setReasoningEffort(outcome.data.reasoningEffort);
      setSearchBaseUrl(outcome.data.searchBaseUrl);
      setApiKey("");
      setSearchApiKey("");
      setNotice({ tone: "success", text: "已应用；下一条模型请求立即使用新配置。" });
      if (
        outcome.data.mode === "mock" ||
        outcome.data.mode === "replay" ||
        outcome.data.hasApiKey
      ) {
        fetchModels(
          { mode: outcome.data.mode, baseUrl: outcome.data.baseUrl },
          { openOnSuccess: false, silentError: true },
        );
      }
    });
  };

  const visibleModels = filterModelOptions(availableModels, model, filterActive);

  const handleManualFetchModels = (): void => {
    if (!canEdit || busy || modelsLoading) return;
    const trimmedBaseUrl = baseUrl.trim();
    const trimmedKey = apiKey.trim();
    fetchModels(
      {
        mode,
        ...(trimmedBaseUrl === "" ? {} : { baseUrl: trimmedBaseUrl }),
        ...(trimmedKey === "" ? {} : { apiKey: trimmedKey }),
      },
      { openOnSuccess: true, silentError: false },
    );
  };

  const selectModel = (chosen: string): void => {
    setModel(chosen);
    setFilterActive(false);
    setDropdownOpen(false);
    setActiveOptionIndex(-1);
    setNotice(null);
  };

  return (
    <main className={PAGE}>
      <h1 className="m-0 text-lg font-semibold text-ink">模型设置</h1>
      <p className="m-0 mt-1 text-sm text-muted">
        只影响当前服务进程，不写 <code>.env</code>；重启后回到启动配置。
      </p>

      <section className="mt-3 flex flex-col gap-3 rounded-md border border-line bg-surface p-3" data-testid="llm-settings">
        <label className="flex flex-col gap-1 text-sm text-ink">
          运行模式
          <select
            data-testid="llm-mode"
            className={INPUT}
            value={mode}
            disabled={!canEdit || busy}
            onChange={(event) => {
              invalidateModels();
              setMode(event.target.value as LlmModeName);
              setNotice(null);
            }}
          >
            {LLM_MODES.map((value) => (
              <option key={value} value={value}>{LLM_MODE_LABELS[value]}</option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm text-ink">
          API 端点
          <input
            data-testid="llm-base-url"
            className={INPUT}
            value={baseUrl}
            disabled={!canEdit || busy}
            placeholder="https://api.deepseek.com/v1"
            onChange={(event) => {
              setBaseUrl(event.target.value);
              invalidateModels();
              setNotice(null);
            }}
          />
        </label>

        <div className="flex flex-col gap-1 text-sm text-ink" ref={comboboxRef}>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="llm-model-input">模型名</label>
            <button
              type="button"
              data-testid="llm-fetch-models"
              className="rounded-sm border border-line bg-bg px-2 py-0.5 text-xs text-ink hover:border-accent hover:text-accent disabled:opacity-50"
              disabled={!canEdit || busy || modelsLoading}
              onClick={handleManualFetchModels}
            >
              {modelsLoading ? "拉取中…" : "拉取模型"}
            </button>
          </div>
          <div className="relative">
            <input
              id="llm-model-input"
              data-testid="llm-model"
              className={`${INPUT} pr-10`}
              role="combobox"
              aria-expanded={dropdownOpen && visibleModels.length > 0}
              aria-controls="llm-model-listbox"
              aria-autocomplete="list"
              value={model}
              disabled={!canEdit || busy}
              placeholder="deepseek-chat"
              onFocus={() => {
                if (availableModels.length > 0) {
                  setFilterActive(false);
                  setDropdownOpen(true);
                }
              }}
              onChange={(event) => {
                setModel(event.target.value);
                setFilterActive(true);
                setActiveOptionIndex(-1);
                if (availableModels.length > 0) setDropdownOpen(true);
                setNotice(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setDropdownOpen(false);
                  return;
                }
                if (event.key === "ArrowDown") {
                  if (!dropdownOpen && availableModels.length > 0) {
                    event.preventDefault();
                    setFilterActive(false);
                    setDropdownOpen(true);
                    setActiveOptionIndex(0);
                    return;
                  }
                  if (dropdownOpen && visibleModels.length > 0) {
                    event.preventDefault();
                    setActiveOptionIndex((idx) => (idx + 1) % visibleModels.length);
                  }
                  return;
                }
                if (event.key === "ArrowUp" && dropdownOpen && visibleModels.length > 0) {
                  event.preventDefault();
                  setActiveOptionIndex((idx) =>
                    idx <= 0 ? visibleModels.length - 1 : idx - 1,
                  );
                  return;
                }
                if (event.key === "Enter" && dropdownOpen && activeOptionIndex >= 0) {
                  const chosen = visibleModels[activeOptionIndex];
                  if (chosen !== undefined) {
                    event.preventDefault();
                    selectModel(chosen);
                  }
                }
              }}
            />
            <button
              type="button"
              data-testid="llm-model-dropdown-toggle"
              aria-label="展开可用模型列表"
              disabled={!canEdit || busy || modelsLoading}
              className="absolute right-1 top-1 flex h-[44px] w-8 items-center justify-center text-muted hover:text-ink disabled:opacity-40"
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                if (dropdownOpen) {
                  setDropdownOpen(false);
                  return;
                }
                if (availableModels.length > 0) {
                  setFilterActive(false);
                  setActiveOptionIndex(-1);
                  setDropdownOpen(true);
                  return;
                }
                handleManualFetchModels();
              }}
            >
              ▾
            </button>
            {dropdownOpen && visibleModels.length > 0 ? (
              <ul
                id="llm-model-listbox"
                role="listbox"
                data-testid="llm-model-options"
                className="absolute left-0 right-0 z-20 mt-1 max-h-60 overflow-y-auto rounded-sm border border-line bg-surface p-1 shadow-md"
              >
                {visibleModels.map((option, index) => {
                  const selected = option === model.trim();
                  const highlighted = index === activeOptionIndex;
                  return (
                    <li key={option} role="option" aria-selected={selected}>
                      <button
                        type="button"
                        className={`flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm ${
                          highlighted || selected
                            ? "bg-accent/10 font-medium text-accent"
                            : "text-ink hover:bg-bg"
                        }`}
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        onClick={() => {
                          selectModel(option);
                        }}
                      >
                        <span className="truncate">{option}</span>
                        {selected ? <span className="ml-2 shrink-0 text-xs">当前</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
          {modelsError === null ? null : (
            <span className="text-xs text-danger" role="alert" data-testid="llm-models-error">
              {modelsError}
            </span>
          )}
        </div>

        <label className="flex flex-col gap-1 text-sm text-ink">
          推理强度
          <select
            data-testid="llm-reasoning-effort"
            className={INPUT}
            value={reasoningEffort}
            disabled={!canEdit || busy}
            onChange={(event) => {
              setReasoningEffort(event.target.value as LlmReasoningEffort);
              setNotice(null);
            }}
          >
            {LLM_REASONING_EFFORTS.map((value) => (
              <option key={value} value={value}>
                {LLM_REASONING_EFFORT_LABELS[value]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm text-ink">
          API Key
          <input
            data-testid="llm-api-key"
            className={INPUT}
            type="password"
            autoComplete="off"
            value={apiKey}
            disabled={!canEdit || busy}
            placeholder={load.settings.hasApiKey ? "已配置；留空保持不变" : "未配置；live/record 需要"}
            onChange={(event) => {
              setApiKey(event.target.value);
              invalidateModels();
              setNotice(null);
            }}
          />
          <span className="text-xs text-muted">
            {load.settings.hasApiKey ? "服务端已保存 Key（不会回显）。" : "服务端当前没有 Key。"}
          </span>
        </label>

        <div className="mt-1 border-t border-line pt-3">
          <h2 className="m-0 text-sm font-semibold text-ink">联网参考搜索（可选）</h2>
        </div>

        <label className="flex flex-col gap-1 text-sm text-ink">
          搜索端点
          <input
            data-testid="search-base-url"
            className={INPUT}
            value={searchBaseUrl}
            disabled={!canEdit || busy}
            placeholder="https://api.deepseek.com/v1/tools/search"
            onChange={(event) => {
              setSearchBaseUrl(event.target.value);
              setNotice(null);
            }}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm text-ink">
          搜索 Key
          <input
            data-testid="search-api-key"
            className={INPUT}
            type="password"
            autoComplete="off"
            value={searchApiKey}
            disabled={!canEdit || busy}
            placeholder={load.settings.hasSearchKey ? "已配置；留空保持不变" : "未配置；调用搜索端点需要"}
            onChange={(event) => {
              setSearchApiKey(event.target.value);
              setNotice(null);
            }}
          />
          <span className="text-xs text-muted">
            {load.settings.hasSearchKey ? "服务端已保存搜索 Key（不会回显）。" : "服务端当前没有搜索 Key。"}
          </span>
        </label>

        {canEdit ? null : (
          <p className="m-0 text-sm text-danger" role="alert">
            当前账号没有修改权限；请让服务端管理员在 <code>ADMIN_EMAIL</code> 里加入你的邮箱。
          </p>
        )}

        {notice === null ? null : (
          <p
            className={`m-0 text-sm ${notice.tone === "success" ? "text-success" : "text-danger"}`}
            role="status"
            data-testid="llm-settings-notice"
          >
            {notice.text}
          </p>
        )}

        <div>
          <button
            type="button"
            data-testid="llm-save"
            className="min-h-[44px] rounded-sm bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50"
            disabled={!canEdit || busy}
            onClick={save}
          >
            {busy ? "应用中…" : "保存并立即生效"}
          </button>
        </div>
      </section>

      <section className="mt-3 rounded-md border border-line bg-bg p-3 text-sm text-muted">
        <h2 className="m-0 text-sm font-semibold text-ink">四种模式是什么</h2>
        <ul className="m-0 mt-1 list-disc pl-5">
          <li><strong>live</strong>：真实调用上游，花钱、需要 Key。</li>
          <li><strong>record</strong>：真实调用并把结果录成回放文件。</li>
          <li><strong>replay</strong>：只读已有录像，不联网；没录到的需求会明确报错。</li>
          <li><strong>mock</strong>：内置演示数据，不联网，只用于演示链路。</li>
        </ul>
      </section>
    </main>
  );
}
