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
  LLM_COST_MODES,
  LLM_COST_MODE_LABELS,
  LLM_GENERATION_CALL_LIMIT_MAX,
  LLM_GENERATION_CALL_LIMIT_MIN,
  LLM_MODES,
  LLM_MODE_LABELS,
  LLM_REASONING_EFFORTS,
  LLM_REASONING_EFFORT_LABELS,
  type LlmCostMode,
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

const DEFAULT_COST_MODE: LlmCostMode = "standard";

const GENERATION_CALL_LIMIT_ERROR = "出题请求上限需为 1–100 的整数，留空表示不限。";

export type GenerationCallLimitInput =
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false; readonly message: string };

export function formatGenerationCallLimit(limit?: number): string {
  return limit === undefined ? "" : String(limit);
}

export function parseGenerationCallLimitInput(raw: string): GenerationCallLimitInput {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: GENERATION_CALL_LIMIT_ERROR };
  const value = Number.parseInt(trimmed, 10);
  if (value < LLM_GENERATION_CALL_LIMIT_MIN || value > LLM_GENERATION_CALL_LIMIT_MAX) {
    return { ok: false, message: GENERATION_CALL_LIMIT_ERROR };
  }
  return { ok: true, value };
}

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
  const [costMode, setCostMode] = useState<LlmCostMode>(DEFAULT_COST_MODE);
  const [generationCallLimit, setGenerationCallLimit] = useState("");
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
              describeFailure(outcome.failure, { notFound: "暂时无法获取模型列表，请手动输入模型名称" }),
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
            setModelsError("未找到可用模型，请手动输入模型名称。");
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
      setCostMode(settings.costMode ?? DEFAULT_COST_MODE);
      setGenerationCallLimit(formatGenerationCallLimit(settings.generationCallLimit));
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
        setLoad({ status: "error", message: describeFailure(outcome.failure, { notFound: "暂时无法读取或保存设置，请稍后重试" }) });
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
    const parsedLimit = parseGenerationCallLimitInput(generationCallLimit);
    if (!parsedLimit.ok) {
      setNotice({ tone: "error", text: parsedLimit.message });
      return;
    }
    setBusy(true);
    setNotice(null);
    void saveLlmSettings({
      mode,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      reasoningEffort,
      costMode,
      generationCallLimit: parsedLimit.value,
      ...(apiKey.trim() === "" ? {} : { apiKey: apiKey.trim() }),
      searchBaseUrl: searchBaseUrl.trim(),
      ...(searchApiKey.trim() === "" ? {} : { searchApiKey: searchApiKey.trim() }),
    }).then((outcome) => {
      // 跨路由运行模式同步已由 `saveLlmSettings`（`RouteView` 或 `standaloneSaver`）无条件提交；
      // 本页卸载后只跳过局部 UI 状态更新。
      if (!aliveRef.current) return;
      setBusy(false);
      if (!outcome.ok) {
        setNotice({ tone: "error", text: describeFailure(outcome.failure, { notFound: "暂时无法读取或保存设置，请稍后重试" }) });
        return;
      }
      setLoad({ status: "ready", settings: outcome.data });
      invalidateModels();
      setMode(outcome.data.mode);
      setBaseUrl(outcome.data.baseUrl);
      setModel(outcome.data.model);
      setReasoningEffort(outcome.data.reasoningEffort);
      setCostMode(outcome.data.costMode ?? DEFAULT_COST_MODE);
      setGenerationCallLimit(formatGenerationCallLimit(outcome.data.generationCallLimit));
      setSearchBaseUrl(outcome.data.searchBaseUrl);
      setApiKey("");
      setSearchApiKey("");
      setNotice({ tone: "success", text: "新设置已应用。" });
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
        保存后立即生效，服务重启后恢复原设置。
      </p>

      <section className="mt-3 flex flex-col gap-3 rounded-md border border-line bg-surface p-3" data-testid="llm-settings">
        <label className="flex flex-col gap-1 text-sm text-ink">
          生成方式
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
          模型服务地址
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
              {modelsLoading ? "正在获取…" : "获取列表"}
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
          出题成本档位
          <select
            data-testid="llm-cost-mode"
            className={INPUT}
            value={costMode}
            disabled={!canEdit || busy}
            onChange={(event) => {
              setCostMode(event.target.value as LlmCostMode);
              setNotice(null);
            }}
          >
            {LLM_COST_MODES.map((value) => (
              <option key={value} value={value}>
                {LLM_COST_MODE_LABELS[value]}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted">
            标准档和快速档在中、低推理下合并普通客观题，单独生成的简答题使用低推理。标准档分批上限为客观题 8192、单道简答 12288，快速档分别为 6144、8192。仅官方 DeepSeek Flash 的适用客观题首轮关闭思考。预算耗尽且没有完整题目时需手动补题。完整档和上游默认推理保留原设置。
          </span>
        </label>

        <label className="flex flex-col gap-1 text-sm text-ink">
          单次生成的出题请求上限
          <input
            data-testid="llm-generation-call-limit"
            className={INPUT}
            type="text"
            inputMode="numeric"
            value={generationCallLimit}
            disabled={!canEdit || busy}
            placeholder="不限"
            onChange={(event) => {
              setGenerationCallLimit(event.target.value);
              setNotice(null);
            }}
          />
          <span className="text-xs text-muted">
            1–100 次，留空不限。整卷和分批都计入自动补题与结构修复。规划、审题、参数兼容重发和手动再发起的任务另计。
          </span>
        </label>

        <label className="flex flex-col gap-1 text-sm text-ink">
          模型密钥（API Key）
          <input
            data-testid="llm-api-key"
            className={INPUT}
            type="password"
            autoComplete="off"
            value={apiKey}
            disabled={!canEdit || busy}
            placeholder={load.settings.hasApiKey ? "已设置，留空保留原密钥" : "使用在线生成时需要填写"}
            onChange={(event) => {
              setApiKey(event.target.value);
              invalidateModels();
              setNotice(null);
            }}
          />
          <span className="text-xs text-muted">
            {load.settings.hasApiKey ? "已设置模型密钥，页面不会显示原文。" : "尚未设置模型密钥。"}
          </span>
        </label>

        <div className="mt-1 border-t border-line pt-3">
          <h2 className="m-0 text-sm font-semibold text-ink">联网搜索（可选）</h2>
        </div>

        <label className="flex flex-col gap-1 text-sm text-ink">
          搜索服务地址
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
          搜索密钥（API Key）
          <input
            data-testid="search-api-key"
            className={INPUT}
            type="password"
            autoComplete="off"
            value={searchApiKey}
            disabled={!canEdit || busy}
            placeholder={load.settings.hasSearchKey ? "已设置，留空保留原密钥" : "启用联网搜索时需要填写"}
            onChange={(event) => {
              setSearchApiKey(event.target.value);
              setNotice(null);
            }}
          />
          <span className="text-xs text-muted">
            {load.settings.hasSearchKey ? "已设置搜索密钥，页面不会显示原文。" : "尚未设置搜索密钥。"}
          </span>
        </label>

        {canEdit ? null : (
          <p className="m-0 text-sm text-danger" role="alert">
            仅管理员可修改设置。请联系管理员申请权限。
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
        <h2 className="m-0 text-sm font-semibold text-ink">如何选择生成方式</h2>
        <ul className="m-0 mt-1 list-disc pl-5">
          <li><strong>在线生成</strong>会将出题要求发给模型服务商，可能产生费用。</li>
          <li><strong>在线生成并保存记录</strong>同样可能产生费用，生成结果会保存在本机供回放。</li>
          <li><strong>回放已有记录</strong>不联网。只有与记录匹配的要求才能查看结果。</li>
          <li><strong>离线演示</strong>使用固定示例，适合熟悉操作，不按要求出新题。</li>
        </ul>
      </section>
    </main>
  );
}
